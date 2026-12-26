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
function cut(t, { until }) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: Date.parse('2026-12-23T18:06:00Z') });
  const db = openDatabase(':memory:'); migrateUp(db);
  const run = (id, job, expires = null) => {
    db.prepare("INSERT INTO job_runs (id, job, started_at, status) VALUES (?, ?, ?, 'running')").run(id, job, at(-1));
    if (expires) db.prepare('INSERT INTO job_locks (job, owner, acquired_at, expires_at) VALUES (?, ?, ?, ?)').run(job, 'worker of before', at(-1), expires);
  };
  const scheduler = new JobScheduler({ db, vault: { replayQueue: async () => ({ replayed: 0 }) }, specs: [{ name: 'evening', schedule: { dailyAt: '19:05' }, timeoutMs: 60_000, retries: 1 }] });
  const ran = []; scheduler.handlers = { evening: async () => { ran.push('evening'); return { rows: 1 }; }, other: async () => { ran.push('other'); return { rows: 1 }; } };
  t.after(async () => { scheduler.stop(); await scheduler.drain(); db.close(); });
  run('cut', 'evening', until());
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
