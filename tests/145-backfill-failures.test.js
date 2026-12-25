import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { IngestionService } from '../src/ingestion/connectors.js';
import { runLiveBackfill } from '../src/ingestion/backfill.js';
import { bulkUpsertQuotes } from '../src/ingestion/batchPool.js';
import { Logger } from '../src/logger.js';

const config = { enableLiveFetch: true, backfillConcurrency: 2 };
const down = async () => { throw new Error('503 Service Unavailable'); };
const day = (i) => new Date(Date.UTC(2023, 0, 2) + i * 86_400_000).toISOString().slice(0, 10);
const series = (ticker, from, to, source = 'check') => Array.from({ length: to - from }, (_, i) => ({ ticker, date: day(from + i), open: 10, high: 15, low: 9, close: 10 + ((from + i) % 5), volume: 100, source }));

function setup(t, adapters = {}, configuredSources = null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-backfill-')); const db = openDatabase(path.join(dir, 'db.sqlite')); migrateUp(db);
  for (const ticker of ['AIR.PA', 'MC.PA', 'AAPL', 'MSFT']) db.prepare("INSERT INTO companies (id, ticker, name, sector, currency, country, source, created, updated) VALUES (?, ?, ?, 'Check', 'EUR', 'FR', 'check', 'x', 'x')").run(ticker, ticker, ticker);
  t.after(() => { closeDatabase(db); fs.rmSync(dir, { recursive: true, force: true }); });
  const ingestion = new IngestionService({ db, logger: new Logger({ silent: true }), enableLiveFetch: true, liveAdapters: adapters, configuredSources });
  const run = (options) => runLiveBackfill({ db, ingestion, config, sections: ['quotes'], logger: ingestion.logger, ...options });
  const dates = (ticker) => db.prepare('SELECT date FROM quotes_daily WHERE ticker=? ORDER BY date').all(ticker).map((r) => r.date);
  return { db, dir, ingestion, run, dates };
}

test('npm run backfill starts, and every local import of the scripts exists', () => {
  const root = path.resolve(import.meta.dirname, '..'); const missing = [];
  for (const file of fs.readdirSync(path.join(root, 'scripts')).filter((f) => /\.m?js$/.test(f))) {
    for (const [, target] of fs.readFileSync(path.join(root, 'scripts', file), 'utf8').matchAll(/(?:from|import)\s*\(?\s*'(\.\.?\/[^']+)'/g)) if (!fs.existsSync(path.join(root, 'scripts', target))) missing.push(`${file}: ${target}`);
  }
  assert.deepEqual(missing, []);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-backfill-cli-'));
  try {
    const out = spawnSync(process.execPath, ['--no-warnings', path.join(root, 'scripts/backfill-live.js'), '--dry-run', '--tickers=air.pa'], { encoding: 'utf8', cwd: dir, env: { ...process.env, AEGIS_IGNORE_DOTENV: '1', DB_PATH: path.join(dir, 'db.sqlite'), ENABLE_LIVE_FETCH: 'false' } });
    assert.equal(out.status, 0, out.stderr); const report = JSON.parse(out.stdout); assert.equal(report.status, 'dry_run'); assert.deepEqual(report.tickers, ['AIR.PA']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('One security out of two without prices: the report says partial, never ok', async (t) => {
  const { run, dates } = setup(t, { history_yahoo: async (ticker) => (ticker === 'AIR.PA' ? series(ticker, 0, 5) : down()) });
  const report = await run({ tickers: ['air.pa', ' MC.PA '] });
  assert.equal(report.sources.quotes.status, 'partial'); assert.equal(report.sources.quotes.failed_tickers, 1); assert.equal(report.status, 'partial');
  assert.deepEqual(report.sources.quotes.tickers['MC.PA'], { ticker: 'MC.PA', ok: false, provider: null, range: '5y', written: 0, error: 'unavailable' });
  assert.equal(dates('AIR.PA').length, 5); assert.equal(dates('MC.PA').length, 0);
});

test('Every security without prices is an error; no network allowed is said as such', async (t) => {
  const { run } = setup(t, { history_yahoo: down, history_tiingo: async () => [] });
  const report = await run({ tickers: ['AIR.PA'] }); assert.equal(report.status, 'error'); assert.deepEqual(report.totals, { written: 0, errors: 1 });
  const closed = await run({ config: { enableLiveFetch: false } }); assert.equal(closed.status, 'live_disabled'); assert.equal(closed.totals.written, 0);
});

test('Partial response: a provider that sends only unusable rows gives way to the next one', async (t) => {
  const { run, dates } = setup(t, {
    history_tiingo: async (ticker) => [{ ticker, date: '2026-01-02', close: null }, { ticker, date: null, close: 10 }],
    history_yahoo: async (ticker) => [...series(ticker, 0, 3), { ticker, date: day(3), close: 0 }],
  });
  const quotes = (await run({ tickers: ['AIR.PA'] })).sources.quotes.tickers['AIR.PA'];
  assert.equal(quotes.provider, 'history_yahoo'); assert.equal(quotes.written, 3); assert.deepEqual([quotes.from, quotes.to], [day(0), day(2)], 'the period really stored'); assert.deepEqual(dates('AIR.PA'), [day(0), day(1), day(2)]);
});

test('A security missing from the database is named as such, without a single network call', async (t) => {
  let calls = 0; const { run } = setup(t, { history_yahoo: async (ticker) => { calls += 1; return series(ticker, 0, 1); } });
  const report = await run({ tickers: ['NVDA', 'AIR.PA'] }); assert.equal(report.sources.quotes.tickers.NVDA.error, 'unknown_ticker'); assert.equal(calls, 1); assert.equal(report.status, 'partial');
});

test('A source switched off is never called', async (t) => {
  const calls = []; const { run } = setup(t, { history_tiingo: async () => { calls.push('tiingo'); return []; }, history_yahoo: async (ticker) => { calls.push('yahoo'); return series(ticker, 0, 1); } }, { history_tiingo: false });
  await run({ tickers: ['AIR.PA'] }); assert.deepEqual(calls, ['yahoo']);
});

test('Duplicate days are counted once; a second run changes nothing', async (t) => {
  const { db, run } = setup(t, { history_yahoo: async (ticker) => [...series(ticker, 0, 4), { ...series(ticker, 3, 4)[0], high: 99, close: 99, volume: null }] });
  const content = () => JSON.stringify(db.prepare('SELECT id, date, open, close, volume, source, created FROM quotes_daily ORDER BY id').all());
  const first = await run({ tickers: ['AIR.PA'] }); assert.equal(first.totals.written, 4); const before = content();
  assert.deepEqual({ ...db.prepare('SELECT close, volume FROM quotes_daily WHERE date=?').get(day(3)) }, { close: 99, volume: 100 }, 'last value, known volume kept');
  assert.equal((await run({ tickers: ['AIR.PA'] })).totals.written, 4); assert.equal(content(), before);
});

test('Interrupted in the second batch: the first one is kept, the resumed run leaves no gap', async (t) => {
  const asked = []; const { db, run, dates } = setup(t, { history_tiingo: async (ticker, from) => { asked.push(from); return series(ticker, 0, 1200).filter((row) => row.date >= from); } });
  db.exec(`CREATE TRIGGER disk_full BEFORE INSERT ON quotes_daily WHEN NEW.date='${day(700)}' BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`);
  const cut = await run({ tickers: ['AIR.PA'] }); assert.equal(cut.status, 'error'); assert.equal(dates('AIR.PA').length, 500, 'whole batches only'); assert.equal(db.isTransaction, false);
  db.exec('DROP TRIGGER disk_full');
  const resumed = await run({ tickers: ['AIR.PA'], incremental: true }); assert.equal(resumed.status, 'ok');
  assert.deepEqual(asked, ['2016-01-01', day(499)]); assert.deepEqual(dates('AIR.PA'), series('AIR.PA', 0, 1200).map((row) => row.date));
});

test('Demonstration prices never shorten an incremental run', async (t) => {
  const asked = []; const { db, run } = setup(t, { history_yahoo: async (ticker, range) => { asked.push(range); return series(ticker, 0, 2); } });
  bulkUpsertQuotes(db, [{ ticker: 'AIR.PA', date: new Date().toISOString().slice(0, 10), close: 1, source: 'seed:demo' }]);
  await run({ tickers: ['AIR.PA'], incremental: true }); assert.deepEqual(asked, ['5y']);
});

test('Each section reports its own outcome: one source down never hides nor stops the others', async (t) => {
  const { ingestion, run } = setup(t, { sec_companyfacts: async (ticker) => (ticker === 'AAPL' ? [] : down()) });
  const ok = { items: [], sourcesDown: [], degraded: false };
  Object.assign(ingestion, {
    fetchDividends: async () => ({ ...ok, degraded: true, sourcesDown: ['dividends_feed'] }), fetchEarnings: down, fetchNews: async () => ok, fetchMacro: async () => ({ ...ok, items: [{}, {}] }),
    fetchEcbMacro: async () => ({ ...ok, written: 7 }), fetchUsTreasuryMacro: async () => ({ disabled: true }), fetchFredMacro: async () => ({ degraded: true, written: 2, sourcesDown: ['macro_fred'] }), fetchEurostatMacro: down, fetchGlobalMacro: async () => ({ written: 1 }), fetchEnergyMacro: async () => ({ disabled: true }),
    fetchAmfBdif: async () => ({ degraded: true, written: 0 }), fetchPolitical: async () => ok, fetchHouseClerk: down,
  });
  const live = { ...config, secContactEmail: 'contact@example.org', enablePoliticalFetch: true };
  const report = await run({ config: live, tickers: ['AAPL', 'MSFT', 'AIR.PA'], sections: ['dividends', 'earnings', 'macro', 'news', 'amf', 'political', 'unknown'] });
  assert.deepEqual(Object.fromEntries(Object.entries(report.sources).map(([name, s]) => [name, s.status])), {
    dividends: 'partial', sec_companyfacts: 'error', earnings_feed: 'error', macro_frankfurter: 'ok', macro_ecb: 'ok', macro_us_treasury: 'disabled', macro_fred: 'partial', macro_eurostat: 'error', macro_global: 'ok', macro_eia: 'disabled',
    news: 'ok', amf_bdif: 'error', political_hatvp: 'ok', political_house_clerk: 'error',
  });
  assert.deepEqual(report.sources.sec_companyfacts.failed_tickers, ['MSFT']); assert.equal(report.status, 'partial'); assert.deepEqual(report.totals, { written: 12, errors: 5 });
  assert.ok(!report.sections.includes('unknown'));
  const off = await run({ sections: ['earnings', 'political', 'news'], tickers: ['AAPL'] });
  assert.deepEqual([off.sources.sec_companyfacts.status, off.sources.political.status], ['skipped', 'skipped']);
});
