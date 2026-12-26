import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { JobScheduler } from '../src/scheduler/scheduler.js';

/**
 * AEGIS is cut in the middle of a job (power, forced stop, update of Windows) and starts again at once. The lease of the cut job, up to 45 minutes, still holds: the job is not run again at the
 * start. It must be once the lease has ended, as RUNBOOK.md says: before, the forecasts of an evening were lost until the next day. Found by stopping AEGIS 67 times at random.
 */
const at = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();
function cut(t, { until, job = 'evening', queue = async () => ({ replayed: 0 }) }) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: Date.parse('2026-12-23T18:06:00Z') });
  const db = openDatabase(':memory:'); migrateUp(db);
  const run = (id, job, expires = null) => {
    db.prepare("INSERT INTO job_runs (id, job, started_at, status) VALUES (?, ?, ?, 'running')").run(id, job, at(-1));
    if (expires) db.prepare('INSERT INTO job_locks (job, owner, acquired_at, expires_at) VALUES (?, ?, ?, ?)').run(job, 'worker of before', at(-1), expires);
  };
  const scheduler = new JobScheduler({ db, vault: { replayQueue: () => queue() }, specs: ['evening', 'forecast_run', 'forecast_daily'].map((name) => ({ name, schedule: { dailyAt: '03:00' }, timeoutMs: 60_000, retries: 1 })) });
  const ran = []; scheduler.handlers = Object.fromEntries(['evening', 'other', 'forecast_run', 'forecast_daily'].map((name) => [name, async () => { ran.push(name); return { rows: 1 }; }]));
  t.after(async () => { scheduler.stop(); await scheduler.drain(); db.close(); });
  run('cut', job, until());
  const pass = async (minutes) => { for (let i = 0; i < minutes; i += 1) { t.mock.timers.tick(60_000); await new Promise((resolve) => { setImmediate(resolve); }); await scheduler.drain(); } };
  const status = (id = 'cut') => db.prepare('SELECT status FROM job_runs WHERE id = ?').get(id).status;
  return { db, scheduler, ran, run, pass, status };
}

test('A job cut in the middle runs again once its lease has ended, once', async (t) => {
  const { scheduler, ran, pass, status } = cut(t, { until: () => at(15) });
  assert.equal((await scheduler.recoverInterruptedJobs({ background: true })).deferred_count, 1); scheduler.start();
  await pass(14); assert.deepEqual([ran, status()], [[], 'running'], 'the lease is respected until its end');
  await pass(3); assert.deepEqual([ran, status()], [['evening'], 'recovered']);
  await pass(10); assert.deepEqual(ran, ['evening']);
});

test('A lease renewed by an AEGIS at work elsewhere is never taken', async (t) => {
  const { db, scheduler, ran, pass, status } = cut(t, { until: () => at(2) });
  await scheduler.recoverInterruptedJobs({ background: true }); scheduler.start();
  for (let i = 0; i < 10; i += 1) { db.prepare("UPDATE job_locks SET expires_at = ? WHERE job = 'evening'").run(at(2)); await pass(1); }
  assert.deepEqual([ran, status()], [[], 'running']);
  db.exec("UPDATE job_runs SET status = 'ok' WHERE id = 'cut'; DELETE FROM job_locks"); await pass(5);
  assert.deepEqual([ran, status()], [[], 'ok'], 'it ended well over there: nothing to do again');
});

test('Only the jobs found cut at the start are looked at again', async (t) => {
  const { scheduler, ran, run, pass, status } = cut(t, { until: () => at(3) });
  await scheduler.recoverInterruptedJobs({ background: true }); scheduler.start(); run('later', 'other');
  await pass(5); assert.deepEqual([ran, status(), status('later')], [['evening'], 'recovered', 'running'], 'a job of this very session is left alone');
});

test('AEGIS stopped before the end of the lease: nothing runs', async (t) => {
  const { scheduler, ran, pass } = cut(t, { until: () => at(3) });
  await scheduler.recoverInterruptedJobs({ background: true }); scheduler.start(); await pass(1); scheduler.stop(); await pass(5);
  assert.deepEqual(ran, []);
});

test('The job already ran since, by hand or at its hour, or the other job that does the same work: not a second time', async (t) => {
  for (const [job, since] of [['evening', 'evening'], ['forecast_daily', 'forecast_run']]) await t.test(`${job}, ${since}`, async (s) => {
    const { db, scheduler, ran, pass, status } = cut(s, { until: () => at(2), job });
    await scheduler.recoverInterruptedJobs({ background: true }); scheduler.start(); db.prepare("INSERT INTO job_runs (id, job, started_at, ended_at, status) VALUES ('since', ?, ?, ?, 'degraded')").run(since, at(1), at(1));
    await pass(6); assert.deepEqual([ran, status()], [[], 'recovered']);
  });
  await t.test('a later run that failed does not count', async (s) => {
    const { db, scheduler, ran, pass } = cut(s, { until: () => at(2) });
    await scheduler.recoverInterruptedJobs({ background: true }); scheduler.start(); db.prepare("INSERT INTO job_runs (id, job, started_at, ended_at, status) VALUES ('since', 'evening', ?, ?, 'failed')").run(at(1), at(1));
    await pass(6); assert.deepEqual(ran, ['evening']);
  });
});

test('After a sleep, or while the missed jobs are caught up in their order, the cut job waits: forecasts never come before the prices', async (t) => {
  const { scheduler, ran, pass } = cut(t, { until: () => at(15) }); scheduler.specs = scheduler.specs.map((spec) => ({ ...spec, schedule: { everyMs: 10 * 24 * 60 * 60_000 } })); scheduler.nextRunAt = () => null;
  await scheduler.recoverInterruptedJobs({ background: true }); scheduler.start(); await pass(2);
  t.mock.timers.setTime(Date.now() + 5 * 60 * 60_000); scheduler.onMissed = () => { scheduler.sequence = { job: 'ingest_quote_history' }; };
  await pass(3); assert.deepEqual(ran, [], 'the prices are being caught up'); scheduler.sequence = null; await pass(2); assert.deepEqual(ran, ['evening']);
});

test('Notes out of reach at the end of the lease: the job is run all the same', async (t) => {
  let reachable = true; const { scheduler, ran, pass, status } = cut(t, { until: () => at(2), queue: async () => { if (!reachable) throw new Error('notes out of reach'); return { replayed: 0 }; } });
  await scheduler.recoverInterruptedJobs({ background: true }); scheduler.start(); reachable = false; await pass(6); assert.deepEqual([ran, status()], [['evening'], 'recovered']);
});
