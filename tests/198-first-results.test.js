import test from 'node:test';
import assert from 'node:assert/strict';
import { IngestionService } from '../src/ingestion/connectors.js';
import { fetchEcbMacroSeries, ECB_SERIES } from '../src/ingestion/macroEcb.js';
import { startBackgroundWork, INITIAL_LOAD_JOBS } from '../src/db/realWorkspace.js';
import { JobScheduler, JOB_SPECS } from '../src/scheduler/scheduler.js';
import { addCompany, freshDb, sessions } from './helpers/market-fixture.js';

const logger = { info() {}, warn() {}, error() {} }; const LAST = sessions(1, new Date(Date.now() - 86_400_000).toISOString().slice(0, 10))[0];
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

test('First collection: prices, forecasts and decisions of the followed stocks before the slow sources, then everything', async () => {
  const db = freshDb(); addCompany(db, 'A.PA'); const ran = []; const scheduler = { handlers: Object.fromEntries(INITIAL_LOAD_JOBS.map((job) => [job, true])), runJob: async (job) => { ran.push(job); return { status: 'ok' }; } };
  await startBackgroundWork({ db, scheduler, logger, config: { enableLiveFetch: true, catchUpMissedJobs: true } });
  const quick = ['ingest_macro', 'ingest_regulatory', 'ingest_news'];
  assert.deepEqual(ran.slice(0, 10), ['ingest_quote_history', 'model_validation', 'ingest_dividends', 'forecast_run', 'intelligence_refresh', ...quick, 'forecast_run', 'intelligence_refresh']);
  assert.deepEqual(ran.slice(10), INITIAL_LOAD_JOBS.filter((job) => !quick.includes(job)), 'nothing else is left out, and nothing is asked twice');
  const slow = ['ingest_fundamentals', 'ingest_macro_series', 'ingest_news_gdelt', 'ingest_universe']; assert.ok(slow.every((job) => ran.indexOf(job) > ran.indexOf('forecast_run'))); assert.ok(ran.lastIndexOf('forecast_run') > ran.lastIndexOf('ingest_news_gdelt'), 'made again with everything');
});

test('The macro sources are asked at the same time, and one that fails does not lose the others', async () => {
  let together = 0; let most = 0; const source = (name, answer) => async () => { together += 1; most = Math.max(most, together); await pause(30); together -= 1; return answer ?? { written: 2, degraded: false, sourcesDown: [], items: [] }; };
  const ingestion = { enableLiveFetch: true, fetchMacro: source('fx', { items: [1, 2, 3], degraded: false, sourcesDown: [] }), fetchEcbMacro: source('ecb'), fetchUsTreasuryMacro: source('treasury', { written: 0, degraded: true, sourcesDown: ['macro_us_treasury'] }), fetchFredMacro: source('fred'), fetchEurostatMacro: source('eurostat') };
  const jobs = new JobScheduler({ db: freshDb(), vault: {}, ingestion, pipeline: {}, logger }); const run = await jobs.runJob('ingest_macro');
  assert.equal(most, 5); assert.deepEqual([run.status, run.rows, run.details.fetched, run.details.extra_written, run.details.sources_down], ['degraded', 9, 3, 6, ['macro_us_treasury']]); assert.ok(JOB_SPECS.find((spec) => spec.name === 'ingest_macro').timeoutMs >= 60_000);
});

test('ECB series: all together, in their order, and the ones that fail are named', async () => {
  let together = 0; let most = 0; const broken = ECB_SERIES[1]; const fetchImpl = async (url) => { together += 1; most = Math.max(most, together); await pause(url.includes(ECB_SERIES[0].sdmxCode) ? 40 : 10); together -= 1; if (url.includes(broken.sdmxCode)) return new Response('', { status: 404 }); return new Response('KEY,TIME_PERIOD,OBS_VALUE\nX,2026-11,1.5\nX,2026-12,2.5', { status: 200 }); };
  const items = await fetchEcbMacroSeries({ fetchImpl }); assert.equal(most, ECB_SERIES.length); assert.deepEqual(items.failed_series, [broken.id]); assert.equal(items.length, ECB_SERIES.length - 1);
  const alone = await Promise.all(ECB_SERIES.filter((meta) => meta !== broken).map((meta) => fetchEcbMacroSeries({ series: [meta], fetchImpl: async () => new Response('KEY,TIME_PERIOD,OBS_VALUE\nX,2026-11,1.5\nX,2026-12,2.5', { status: 200 }) }).then(([item]) => item.indicator))); assert.deepEqual(items.map((item) => item.indicator), alone);
});

test('A stock that the provider refused is asked once more; a provider that refuses everything is left alone', async () => {
  const setup = (refuse) => { const db = freshDb(); const tickers = Array.from({ length: 12 }, (_, i) => `S${String(i).padStart(2, '0')}.PA`); for (const ticker of tickers) addCompany(db, ticker); const asked = {}; const quotes_history = async (ticker) => { asked[ticker] = (asked[ticker] || 0) + 1; if (refuse(ticker, asked[ticker])) throw new Error('429'); return { provider: 'fake', splits: [], bars: [{ ticker, date: LAST, open: 1, high: 1, low: 1, close: 1, volume: 1, adj_close: 1, source: 'quotes_history:yahoo-chart' }] }; };
    return { tickers, asked, service: new IngestionService({ db, enableLiveFetch: true, adapters: { quotes_history }, logger, historyRetryMs: 0 }) }; };
  const busy = setup((ticker, times) => times === 1 && ['S03.PA', 'S07.PA'].includes(ticker)); const first = await busy.service.fetchQuoteHistory({ tickers: busy.tickers }); assert.deepEqual([first.failed, first.degraded, first.written], [[], false, 12]); assert.deepEqual([busy.asked['S03.PA'], busy.asked['S07.PA'], busy.asked['S00.PA']], [2, 2, 1]);
  const gone = setup((ticker) => ticker === 'S05.PA'); assert.deepEqual((await gone.service.fetchQuoteHistory({ tickers: gone.tickers })).failed, ['S05.PA']); assert.equal(gone.asked['S05.PA'], 2);
  const down = setup(() => true); assert.equal((await down.service.fetchQuoteHistory({ tickers: down.tickers })).failed.length, 12); assert.ok(Object.values(down.asked).every((n) => n === 1), 'not insisted upon');
  const closing = setup((ticker) => ticker > 'S01.PA'); const last = await closing.service.fetchQuoteHistory({ tickers: closing.tickers }); assert.equal(last.failed.length, 10); assert.equal(Object.values(closing.asked).filter((n) => n === 2).length, 3, 'three failures in a row: stops');
});
