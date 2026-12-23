import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { addCompany, addSeries, sessions } from './helpers/market-fixture.js';

const TICKERS = ['A.PA', 'B.PA', 'C.PA'];
async function withFollowedStocks(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-one-stock-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipBootstrapSync: true, skipRecovery: true, configOverrides: { dbPath: path.join(dir, 'a.db'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'backups'), enableLiveFetch: false, enableLlm: false, enableScheduler: false, seedDemoData: false } });
  try {
    ctx.scheduler.backoffMs = [1, 1, 1];
    ctx.db.prepare('UPDATE companies SET watchlist = 0').run();
    const days = sessions(300, new Date(Date.now() - 86_400_000).toISOString().slice(0, 10));
    TICKERS.forEach((ticker, i) => { addCompany(ctx.db, ticker); addSeries(ctx.db, ticker, days, { seed: i + 1 }); });
    await run(ctx);
  } finally { ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}
const forecasts = (db) => db.prepare('SELECT DISTINCT ticker FROM forecasts ORDER BY ticker').all().map((r) => r.ticker);
/** Pipeline whose analysis of some stocks fails; returns the stocks it was asked for. */
function failing(ctx, tickers, error = () => new Error('internal detail')) {
  const real = ctx.pipeline.runForCompany.bind(ctx.pipeline); const asked = [];
  ctx.pipeline.runForCompany = async (ticker) => { asked.push(ticker); if (tickers.includes(ticker)) throw error(); return real(ticker); };
  return asked;
}

test('Forecasts: a followed stock without any price does not deprive the next ones', () => withFollowedStocks(async (ctx) => {
  ctx.db.prepare("DELETE FROM quotes_daily WHERE ticker = 'B.PA'").run();
  for (const job of ['forecast_daily', 'llm_analyze']) {
    const run = await ctx.scheduler.runJob(job);
    assert.deepEqual([run.status, run.rows, run.details.failed_tickers], ['degraded', 2, ['B.PA']], job);
  }
  assert.deepEqual(forecasts(ctx.db), ['A.PA', 'C.PA']);
}));

test('Forecasts: the reason is logged when it is safe to show, hidden otherwise', () => withFollowedStocks(async (ctx) => {
  const warnings = []; ctx.scheduler.logger = { warn: (message, data) => warnings.push([message, data.context.error]), info() {}, error() {} };
  ctx.db.prepare("DELETE FROM quotes_daily WHERE ticker = 'B.PA'").run();
  failing(ctx, ['C.PA'], () => new Error('secret path /home/x'));
  await ctx.scheduler.runJob('forecast_run');
  assert.deepEqual(warnings.filter(([message]) => /^Analysis failed/.test(message)), [['Analysis failed for B.PA', 'No reference price available for B.PA'], ['Analysis failed for C.PA', 'Details hidden.']]);
}));

test('Forecasts: when every stock fails the job fails, and is tried again', () => withFollowedStocks(async (ctx) => {
  const asked = failing(ctx, TICKERS);
  assert.equal((await ctx.scheduler.runJob('forecast_run')).status, 'failed');
  assert.deepEqual(asked, [...TICKERS, ...TICKERS]);
}));

test('Forecasts: a job that lost its lock stops at once', () => withFollowedStocks(async (ctx) => {
  const asked = failing(ctx, ['A.PA'], () => new Error('JOB_LEASE_LOST: forecast_run'));
  assert.equal((await ctx.scheduler.runJob('forecast_run')).status, 'failed');
  assert.deepEqual(asked, ['A.PA']);
}));

test('Forecasts: the server answers between two stocks', () => withFollowedStocks(async (ctx) => {
  const events = []; const real = ctx.pipeline.runForCompany.bind(ctx.pipeline);
  ctx.pipeline.runForCompany = async (ticker) => { events.push(ticker); setImmediate(() => events.push('request')); return real(ticker); };
  await ctx.scheduler.runJob('forecast_run');
  for (const [i, event] of events.entries()) if (i > 0 && event !== 'request') assert.equal(events[i - 1], 'request', events.join(' '));
}));

test('Resolution: a forecast that cannot be closed does not block the next ones', () => withFollowedStocks(async (ctx) => {
  const day = ctx.db.prepare("SELECT MAX(date) AS d FROM quotes_daily WHERE ticker = 'A.PA'").get().d;
  await ctx.scheduler.runJob('forecast_run');
  // Due today, with an attested close: the three can be resolved.
  ctx.db.prepare("UPDATE quotes_daily SET source = 'provider:x', close_verified_at = ?, close_verification = 'Daily bar retrieved from provider:x' WHERE date = ?").run(new Date(Date.parse(`${day}T19:00:00Z`)).toISOString(), day);
  ctx.db.prepare("UPDATE forecasts SET target_date = ?, issued_at = '2020-01-02T10:00:00.000Z', created = '2020-01-02T10:00:00.000Z'").run(day);
  ctx.db.exec("CREATE TEMP TRIGGER refuse_a BEFORE UPDATE ON forecasts WHEN OLD.ticker = 'A.PA' AND NEW.status <> 'open' BEGIN SELECT RAISE(ABORT, 'refused'); END");
  const run = await ctx.scheduler.runJob('resolve_forecasts');
  assert.equal(run.status, 'degraded', JSON.stringify(run));
  assert.deepEqual([run.rows, run.details.failed.map((f) => f.ticker)], [2, ['A.PA']]);
}));
