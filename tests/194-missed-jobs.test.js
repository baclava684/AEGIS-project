import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { nextRunAt, previousRunAt } from '../src/scheduler/calendar.js';
import { missedJobs } from '../src/scheduler/catchUp.js';
import { JOB_SPECS, JobScheduler } from '../src/scheduler/scheduler.js';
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
    for (let i = 0; i < 21; i += 1) { const [open, close] = [at(i, from), at(i, to)]; const caught = missedJobs(scheduler(db, FIXED), open); caught.forEach((job, k) => run(job, new Date(open.getTime() + 30_000 + k))); assert.equal(new Set(caught).size, caught.length); for (const spec of FIXED) { const next = nextRunAt(spec.schedule, open, TZ); if (next < close) run(spec.name, next); } }
    const count = (name) => runs[name]?.length ?? 0;
    for (const { name, schedule } of FIXED) { if (['forecast_daily', 'forecast_run'].includes(name)) continue; const expected = schedule.weeklyAt ? 3 : schedule.days ? 15 : 21; assert.ok(count(name) >= expected && count(name) <= expected + 1, `${label}: ${name} ran ${count(name)} times for ${expected}`); }
    assert.ok(count('forecast_daily') + count('forecast_run') >= 15, `${label}: forecasts of every trading day`); assert.deepEqual(missedJobs(scheduler(db, FIXED), new Date(at(20, to).getTime() - 60_000)), [], `${label}: nothing left`);
  }
});

test('Order, single run after a long absence, and what is not caught up', () => {
  const db = freshDb(); const record = recorder(db); const monday = new Date('2026-12-21T08:00:00Z'); for (const { name } of FIXED) record(name, new Date('2026-09-01T08:00:00Z'));
  const jobs = missedJobs(scheduler(db), monday); const before = (a, b) => assert.ok(jobs.indexOf(a) >= 0 && jobs.indexOf(a) < jobs.indexOf(b), `${a} before ${b}: ${jobs.join()}`);
  before('ingest_quote_history', 'resolve_forecasts'); before('resolve_forecasts', 'score_and_learn'); before('score_and_learn', 'forecast_daily'); before('forecast_daily', 'paper_process'); before('paper_process', 'intelligence_refresh'); before('intelligence_refresh', 'weekly_report'); before('weekly_report', 'model_validation');
  assert.equal(jobs.includes('forecast_run'), false, 'the same work as forecast_daily'); assert.equal(new Set(jobs).size, jobs.length); assert.equal(jobs.some((job) => ['ingest_quotes', 'healthcheck', 'vault_sync'].includes(job)), false, 'jobs repeated every few minutes');
  // Repeated every hour or more: the count starts again at each start, so that three hours a day never reached the macro series.
  before('ingest_macro_series', 'forecast_daily'); assert.ok(jobs.includes('ingest_regulatory') && jobs.includes('ingest_news_gdelt')); record('ingest_macro_series', new Date('2026-12-21T03:00:00Z')); record('ingest_regulatory', new Date('2026-12-21T06:59:00Z'));
  assert.deepEqual(['ingest_macro_series', 'ingest_regulatory'].map((job) => missedJobs(scheduler(db), monday).includes(job)), [false, true], 'five hours for one of six, more than an hour for one of one');
  record('ingest_quote_history', new Date('2026-12-20T18:00:00Z'), 'failed'); assert.equal(missedJobs(scheduler(db), monday).includes('ingest_quote_history'), false, 'it had its turn: a failure is not a missed job');
  assert.equal(missedJobs(scheduler(db), new Date('2026-12-21T17:40:00Z')).includes('ingest_quote_history'), false); assert.equal(missedJobs(scheduler(db, JOB_SPECS.map((spec) => ({ ...spec, paused: true }))), monday).length, 0, 'suspended by the user');
});

/** A clock of our own. On Linux, timers do not count the sleep; on Windows, they all fire at the wake-up. */
function fakeClock(t, start) {
  const real = { Date: globalThis.Date, setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval, clearTimeout: globalThis.clearTimeout, clearInterval: globalThis.clearInterval }; let now = Date.parse(start); let elapsed = 0; let id = 0; const timers = new Map();
  t.after(() => Object.assign(globalThis, real)); const add = (fn, ms, every) => { id += 1; const me = id; timers.set(me, { fn, at: elapsed + ms, every }); return { me, unref() { return this; } }; }; const clear = (timer) => timers.delete(timer?.me);
  Object.assign(globalThis, { Date: class extends real.Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }, setTimeout: (fn, ms = 0) => add(fn, ms), setInterval: (fn, ms) => add(fn, ms, ms), clearTimeout: clear, clearInterval: clear });
  const settle = async () => { for (let i = 0; i < 40; i += 1) await Promise.resolve(); };
  const pass = async (hours) => { const end = elapsed + hours * 3_600_000; for (;;) { const [me, timer] = [...timers].filter(([, item]) => item.at <= end).sort((a, b) => a[1].at - b[1].at)[0] ?? []; if (!timer) break; const step = Math.max(0, timer.at - elapsed); elapsed += step; now += step; if (timer.every) timer.at += timer.every; else timers.delete(me); timer.fn(); await settle(); } now += end - elapsed; elapsed = end; };
  return { pass, sleep: (hours, system) => { now += hours * 3_600_000; if (system === 'Windows') elapsed += hours * 3_600_000; }, paris: () => new real.Date(now + 3_600_000).toISOString().slice(8, 16).replace('T', ' ') };
}
for (const system of ['Linux', 'Windows']) test(`A computer asleep from 17:00 to 23:00 (${system}): the jobs of the evening run once, in order, after the wake-up`, async (t) => {
  const clock = fakeClock(t, '2026-12-21T08:00:00Z'); const db = freshDb(); const record = recorder(db); for (const { name } of JOB_SPECS) record(name, new Date('2026-12-21T07:59:00Z')); const logger = { info() {}, warn() {}, error() {} };
  const jobs = new JobScheduler({ db, vault: {}, ingestion: {}, pipeline: {}, logger }); const ran = []; jobs.runJob = async (name) => { record(name, new Date()); ran.push([clock.paris(), name]); return { status: 'ok' }; };
  db.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES ('a', 'A.PA', 'A', 'x', 'FR', 'EUR', 1, 'user:watchlist', 'x', 'x')").run(); addSeries(db, 'A.PA', sessions(5, '2026-12-18'));
  jobs.start(); startBackgroundWork({ db, scheduler: jobs, logger, config: { enableLiveFetch: false, catchUpMissedJobs: true } }); await clock.pass(8); ran.length = 0;
  clock.sleep(6, system); await clock.pass(0.25); const evening = ['resolve_forecasts', 'ingest_quote_history', 'forecast_daily', 'paper_process', 'intelligence_refresh']; const seen = ran.filter(([, name]) => evening.includes(name));
  assert.deepEqual(seen.map(([, name]) => name), ['ingest_quote_history', 'resolve_forecasts', 'forecast_daily', 'paper_process', 'intelligence_refresh'], JSON.stringify(ran)); assert.ok(seen.every(([when]) => when >= '21 23:00' && when < '21 23:10'), JSON.stringify(seen));
  ran.length = 0; await clock.pass(20); const after = Object.fromEntries(ran.filter(([, name]) => FIXED.some((spec) => spec.name === name)).map(([when, name]) => [name, when])); assert.equal(after.vault_backup, '22 03:00', 'then every job is on time again'); assert.equal(after.forecast_daily, '22 19:05'); assert.equal(ran.filter(([, name]) => name === 'forecast_daily').length, 1); jobs.stop();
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
