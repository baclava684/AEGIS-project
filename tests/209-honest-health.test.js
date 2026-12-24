import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { generateWeeklyReport } from '../src/engine/weeklyReport.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

const KEYS = { fmpApiKey: '', alphaVantageApiKey: '', finnhubApiKey: '', twelveDataApiKey: '', tiingoApiKey: '', eodhdApiKey: '', polygonApiKey: '', eiaApiKey: '', secContactEmail: '' };

async function installation(t, config = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-health-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipRecovery: true, configOverrides: { ...KEYS, dbPath: path.join(dir, 'a.db'), vaultPath: path.join(dir, 'v'), vaultBackupDir: path.join(dir, 'b'),
    enableLiveFetch: true, enableUniverse: true, seedDemoData: false, enableLlm: false, enableScheduler: false, ...config } });
  t.after(() => { ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const answers = {
    quotes_primary: async (ticker) => ({ ticker, date: '2026-12-22', open: 1, high: 1, low: 1, close: 1, volume: 1, currency: 'EUR', source: 'quotes_primary:x' }), quotes_history: async () => ({ provider: 'x', bars: [], splits: [] }),
    macro_ecb_fx: async () => ({ date: '2026-12-22', base: 'EUR', rates: { USD: 1.1, GBP: 0.9, JPY: 160, CHF: 0.9, CAD: 1.5 } }), macro_series: async () => ({ items: [], failed: [] }), reference_identifiers: async () => ({ updates: [], failed: [] }),
    fundamentals_esef: async () => ({ rows: [], failed: [] }), news_gdelt: async () => ({ items: [], failed_tickers: [] }), regulatory_amf: async () => ({ records: [], total: 0 }), universe_paris: async () => ({ companies: [], rejected: [] }),
  };
  for (const name of Object.keys(ctx.ingestion.adapters)) ctx.ingestion.adapters[name] = answers[name] ?? (async () => []);
  return ctx;
}

test('When every source that is asked answers, AEGIS says that all is well: no source waits for a request that nobody sends', async (t) => {
  const { ingestion, scheduler } = await installation(t);
  assert.equal(ingestion.getSourcesHealth().overall, 'degraded', 'nothing has answered yet');
  for (const { name } of scheduler.specs) if (name.startsWith('ingest_')) await scheduler.runJob(name);
  const health = ingestion.getSourcesHealth();
  assert.deepEqual([health.overall, health.sourcesDown, health.sourcesUnverified], ['ok', [], []]);
  assert.equal(health.sources.macro_frankfurter.status, 'never_run', 'a source in reserve is still shown as never asked');
});

test('A key turns on every use of it, and a source that is asked and fails is still an anomaly', async (t) => {
  const { ingestion, scheduler } = await installation(t, { finnhubApiKey: 'k', secContactEmail: 'someone@example.org' });
  const { sourcesDisabled } = ingestion.getSourcesHealth();
  for (const name of ['news_finnhub', 'earnings_finnhub', 'sec_companyfacts', 'insider_edgar']) assert.equal(sourcesDisabled.includes(name), false, name);
  for (const name of ['dividends_twelve_data', 'earnings_alpha_vantage']) assert.equal(sourcesDisabled.includes(name), true, name);
  ingestion.adapters.regulatory_amf = async () => { throw new Error('down'); };
  await scheduler.runJob('ingest_regulatory');
  assert.ok(ingestion.getSourcesHealth().sourcesDown.includes('regulatory_amf'));
});

test('Weekly report: an optional source without a key is said, and does not make the week incomplete', async () => {
  const db = freshDb();
  addCompany(db, 'MC.PA');
  const report = (sourcesHealth) => generateWeeklyReport(db, null, { now: new Date('2026-12-24T07:00:00Z'), timezone: 'Europe/Paris', sourcesHealth });
  const quiet = await report({ mode: 'live', sourcesDown: [], sourcesUnverified: [], sourcesDisabled: ['quotes_fmp', 'macro_eia'] });
  assert.match(quiet.markdown, /\*\*Scope:\*\* .*Optional sources that are not configured: quotes_fmp, macro_eia\./);
  assert.equal(quiet.issues.some((issue) => /source/i.test(issue)), false, quiet.issues.join());
  const down = await report({ mode: 'live', sourcesDown: ['macro_fred'], sourcesUnverified: [], sourcesDisabled: [] });
  assert.ok(down.issues.includes('Degraded sources: macro_fred'));
  assert.doesNotMatch(down.markdown, /not configured/);
});
