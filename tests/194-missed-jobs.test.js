import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { nextRunAt, previousRunAt } from '../src/scheduler/calendar.js';
import { missedJobs } from '../src/scheduler/catchUp.js';
import { JOB_SPECS } from '../src/scheduler/scheduler.js';
import { startBackgroundWork } from '../src/db/realWorkspace.js';
import { addSeries, freshDb, sessions } from './helpers/market-fixture.js';

const TZ = 'Europe/Paris'; const FIXED = JOB_SPECS.filter((spec) => spec.schedule.dailyAt || spec.schedule.weeklyAt); const DAY = 86_400_000;
const recorder = (db) => { let n = 0; return (job, date, status = 'ok') => { n += 1; db.prepare("INSERT INTO job_runs (id, job, started_at, status, attempt, rows) VALUES (?, ?, ?, ?, 1, 0)").run(`r${n}`, job, date.toISOString(), status); }; };
const scheduler = (db, specs = JOB_SPECS) => ({ db, specs, timezone: TZ, handlers: Object.fromEntries(JOB_SPECS.map((spec) => [spec.name, true])) });

test('The last time of a job: days of the week, change of hour, exact minute', () => {
  const last = (schedule, from) => previousRunAt(schedule, new Date(from), TZ).toISOString();
  assert.equal(last({ dailyAt: '19:05', days: [1, 2, 3, 4, 5] }, '2026-12-21T07:00:00Z'), '2026-12-18T18:05:00.000Z', 'on Monday morning: Friday'); assert.equal(last({ dailyAt: '18:45' }, '2026-12-21T17:45:00Z'), '2026-12-21T17:45:00.000Z');
  assert.equal(last({ dailyAt: '18:45' }, '2026-12-21T17:44:59Z'), '2026-12-20T17:45:00.000Z'); assert.equal(last({ weeklyAt: { weekday: 0, at: '19:40' } }, '2026-10-25T12:00:00Z'), '2026-10-18T17:40:00.000Z', 'summer time, seen from the day of the change');
  assert.equal(last({ weeklyAt: { weekday: 0, at: '19:40' } }, '2026-10-25T18:40:00Z'), '2026-10-25T18:40:00.000Z'); assert.throws(() => last({ everyMs: 1000 }, '2026-12-21T07:00:00Z'), /dailyAt/);
  // The two directions agree, minute after minute, across both changes of hour.
  for (const start of ['2026-03-27T00:00:00Z', '2026-10-23T00:00:00Z']) for (let i = 0; i < 6 * 96; i += 1) { const from = new Date(Date.parse(start) + i * 15 * 60_000); for (const { schedule } of FIXED) { const before = previousRunAt(schedule, from, TZ); assert.ok(before <= from); assert.ok(nextRunAt(schedule, before, TZ) > from, `${JSON.stringify(schedule)} at ${from.toISOString()}`); } }
});

test('Whatever the hours of use, every job runs once for each of its days or weeks when AEGIS is opened every day', () => {
  for (const [label, from, to] of [['mornings', 8, 9.5], ['evenings', 21, 23], ['office hours', 9, 18], ['a few minutes at 18:00', 18, 18.25]]) {
    const db = freshDb(); const record = recorder(db); const runs = {}; const run = (job, date) => { record(job, date); (runs[job] ||= []).push(date); }; const at = (i, hour) => new Date(Date.parse('2026-11-30T00:00:00Z') + i * DAY + (hour - 1) * 3_600_000);
    for (let i = 0; i < 21; i += 1) { const [open, close] = [at(i, from), at(i, to)]; const caught = missedJobs(scheduler(db), open); caught.forEach((job, k) => run(job, new Date(open.getTime() + 30_000 + k))); assert.equal(new Set(caught).size, caught.length); for (const spec of FIXED) { const next = nextRunAt(spec.schedule, open, TZ); if (next < close) run(spec.name, next); } }
    const count = (name) => runs[name]?.length ?? 0;
    for (const { name, schedule } of FIXED) { if (['forecast_daily', 'forecast_run'].includes(name)) continue; const expected = schedule.weeklyAt ? 3 : schedule.days ? 15 : 21; assert.ok(count(name) >= expected && count(name) <= expected + 1, `${label}: ${name} ran ${count(name)} times for ${expected}`); }
    assert.ok(count('forecast_daily') + count('forecast_run') >= 15, `${label}: forecasts of every trading day`); assert.deepEqual(missedJobs(scheduler(db), new Date(at(20, to).getTime() - 60_000)), [], `${label}: nothing left`);
  }
});

test('Order, single run after a long absence, and what is not caught up', () => {
  const db = freshDb(); const record = recorder(db); const monday = new Date('2026-12-21T08:00:00Z'); for (const { name } of FIXED) record(name, new Date('2026-09-01T08:00:00Z'));
  const jobs = missedJobs(scheduler(db), monday); const before = (a, b) => assert.ok(jobs.indexOf(a) >= 0 && jobs.indexOf(a) < jobs.indexOf(b), `${a} before ${b}: ${jobs.join()}`);
  before('ingest_quote_history', 'resolve_forecasts'); before('resolve_forecasts', 'score_and_learn'); before('score_and_learn', 'forecast_daily'); before('forecast_daily', 'paper_process'); before('paper_process', 'intelligence_refresh'); before('intelligence_refresh', 'weekly_report'); before('weekly_report', 'model_validation');
  assert.equal(jobs.includes('forecast_run'), false, 'the same work as forecast_daily'); assert.equal(new Set(jobs).size, jobs.length); assert.equal(jobs.some((job) => ['ingest_quotes', 'healthcheck', 'vault_sync'].includes(job)), false, 'jobs repeated every few minutes');
  record('ingest_quote_history', new Date('2026-12-20T18:00:00Z'), 'failed'); assert.equal(missedJobs(scheduler(db), monday).includes('ingest_quote_history'), false, 'it had its turn: a failure is not a missed job');
  assert.equal(missedJobs(scheduler(db), new Date('2026-12-21T17:40:00Z')).includes('ingest_quote_history'), false); assert.equal(missedJobs(scheduler(db, JOB_SPECS.map((spec) => ({ ...spec, paused: true }))), monday).length, 0, 'suspended by the user');
});

const context = (dir, extra = {}) => createAppContext({ startScheduler: false, silentLogs: true, skipRecovery: true, configOverrides: { dbPath: path.join(dir, 'a.db'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'backups'), enableLiveFetch: false, enableLlm: false, enableScheduler: false, seedDemoData: false, ...extra } });

test('At start-up, AEGIS makes the forecasts it missed, says so, and does nothing when it is asked not to', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-missed-')); const ctx = await context(dir); const alive = setInterval(() => {}, 1000); // as the server does
  try {
    const today = new Date().toISOString().slice(0, 10); for (const [i, ticker] of ['MC.PA', 'AIR.PA'].entries()) addSeries(ctx.db, ticker, sessions(300, today), { seed: i + 1 }); ctx.db.exec("UPDATE companies SET watchlist = 0 WHERE ticker NOT IN ('MC.PA', 'AIR.PA')");
    const forecasts = () => ctx.db.prepare('SELECT COUNT(*) AS n FROM forecasts').get().n; const seen = []; const original = ctx.scheduler.runJob.bind(ctx.scheduler); ctx.scheduler.runJob = (name) => { seen.push({ ...ctx.scheduler.sequence }); return original(name); }; assert.equal(forecasts(), 0);
    ctx.config.catchUpMissedJobs = false; ctx.scheduler.running = true; await startBackgroundWork(ctx, { delayMs: 0 }); assert.equal(seen.length, 0);
    ctx.config.catchUpMissedJobs = true; ctx.scheduler.running = false; await startBackgroundWork(ctx, { delayMs: 0 }); assert.equal(seen.length, 0, 'AEGIS is already stopping');
    ctx.scheduler.running = true; await startBackgroundWork(ctx, { delayMs: 0 });
    assert.ok(forecasts() >= 2, `${forecasts()}`); assert.ok(seen.length > 5 && seen.every((s) => s.missed === true && s.first === false && s.total === seen.length)); assert.equal(ctx.scheduler.sequence, null);
    const again = seen.length; await startBackgroundWork(ctx, { delayMs: 0 }); assert.equal(seen.length, again, 'nothing is missed any more');
    ctx.db.exec('DELETE FROM job_runs'); ctx.scheduler.runJob = async () => { ctx.scheduler.stopped = true; return { status: 'ok' }; }; let steps = 0; const inner = ctx.scheduler.runJob; ctx.scheduler.runJob = (name) => { steps += 1; return inner(name); }; await startBackgroundWork(ctx, { delayMs: 0 }); assert.equal(steps, 1, 'stops with AEGIS');
  } finally { clearInterval(alive); ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
