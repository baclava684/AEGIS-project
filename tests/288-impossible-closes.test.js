import test from 'node:test';
import assert from 'node:assert/strict';
import { contradictsItsSession, hasVerifiedClose, sortOutImpossible } from '../src/engine/marketQuotes.js';
import { importMarketData } from '../src/db/importMarketData.js';
import { runLiveBackfill } from '../src/ingestion/backfill.js';
import { IngestionService } from '../src/ingestion/connectors.js';
import { freshDb, sessions } from './helpers/market-fixture.js';

/**
 * Yahoo, 23 November 2026, Agripower: traded between 4.60 and 5.10, close given at 0.0402. AEGIS stored it as a verified close. Seven sessions of 1.2 million real ones are like this one;
 * a single one takes the volatility of a stock from 27 % to 1,352 % a year.
 */
const T = 'AIR.PA'; const REAL = { open: 4.9505, high: 5.0999, low: 4.5999, close: 0.0402 };
// Recent sessions: after ten days without a price, the whole history is read again whatever happens.
const LAST = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10); const days = sessions(260, LAST); const WRONG = days.at(-5);
const price = (i) => 100 + 10 * Math.sin(i / 9); const good = (date) => { const close = price(days.indexOf(date)); return { ticker: T, date, open: close, high: close * 1.01, low: close * 0.99, close, volume: 1e6, adj_close: close, source: 'quotes_history:yahoo-chart' }; };
const wrong = (date) => ({ ...good(date), close: good(date).close / 100, adj_close: good(date).close / 100 });

function setup(t, { stored = [], answer }) {
  const db = freshDb(); t.after(() => db.close()); const warnings = [];
  db.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES ('c', ?, 'Airbus', 'Aerospace', 'FR', 'EUR', 1, 'test', 'x', 'x')").run(T);
  const add = db.prepare("INSERT INTO quotes_daily (id, ticker, date, open, high, low, close, volume, source, created, updated, close_verified_at, close_verification) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'x', 'x', ?, 'Daily bar')"); const seen = new Date().toISOString();
  for (const b of stored) add.run(`q_${b.date}`, T, b.date, b.open, b.high, b.low, b.close, b.volume, b.source, seen);
  const service = new IngestionService({ db, enableLiveFetch: true, adapters: { quotes_history: async (_t, { range }) => ({ provider: 'yahoo', bars: answer(range) }) }, logger: { info() {}, warn: (message, more) => warnings.push([message, more.context.closes]), error() {} } });
  const close = (date) => db.prepare('SELECT close FROM quotes_daily WHERE ticker = ? AND date = ?').get(T, date)?.close; const count = () => db.prepare('SELECT COUNT(*) AS n FROM quotes_daily').get().n;
  return { db, service, warnings, close, count };
}

test('What is impossible, and what is only unusual', () => {
  assert.equal(contradictsItsSession(REAL), true); assert.equal(contradictsItsSession({ high: 22.9, low: 22.8, close: 35.58 }), true); assert.equal(contradictsItsSession({ high: 16000, low: 14800, close: 20 }), true);
  for (const bar of [{ high: 10.1, low: 10, close: 10.3 }, { high: 65, low: 65, close: 64 }, { high: 5.1, low: 4.6, close: 4.6 }, { high: null, low: null, close: 0.04 }, { high: 0, low: 0, close: 4 }, { close: 4 }]) assert.equal(contradictsItsSession(bar), false, JSON.stringify(bar));
  const attested = { ticker: T, date: '2026-11-30', source: 'quotes_history:yahoo-chart', close_verified_at: '2026-12-01T06:00:00.000Z', close_verification: 'Daily bar' }; const now = new Date('2026-12-02T09:00:00Z');
  assert.equal(hasVerifiedClose({ ...attested, high: 5.1, low: 4.6, close: 4.9 }, { now }), true); assert.equal(hasVerifiedClose({ ...attested, ...REAL }, { now }), false);
});

test('It is not recorded, the sessions around it are, and the journal says so', async (t) => {
  const s = setup(t, { answer: () => days.map((d) => (d === WRONG ? wrong(d) : good(d))) }); const r = await s.service.fetchQuoteHistory({ tickers: [T] });
  assert.deepEqual([r.failed, r.written, s.count(), s.close(WRONG)], [[], 259, 259, undefined]); assert.equal(s.close(days.at(-4)), good(days.at(-4)).close);
  assert.equal(s.warnings.length, 1); const [[message, closes]] = s.warnings; assert.match(message, /Close far outside the prices of its own session \(AIR\.PA\): not recorded/); assert.deepEqual(closes.map((c) => [c.date, c.close]), [[WRONG, wrong(WRONG).close]]);
});

test('Already recorded: taken out, then written again when the source corrects it', async (t) => {
  const stored = days.map((d) => (d === WRONG ? wrong(d) : good(d))); let corrected = false; const month = () => days.slice(-22).map((d) => (d === WRONG && !corrected ? wrong(d) : good(d)));
  const s = setup(t, { stored, answer: month }); await s.service.fetchQuoteHistory({ tickers: [T] }); assert.equal(s.close(WRONG), undefined); assert.equal(s.count(), 259); assert.deepEqual(s.warnings.map(([m]) => m.split(': ')[1]), ['taken out of the history', 'not recorded']);
  corrected = true; await s.service.fetchQuoteHistory({ tickers: [T] }); assert.equal(s.close(WRONG), good(WRONG).close); assert.equal(s.count(), 260);
});

test('A price that the person imported is not taken out', async (t) => {
  const s = setup(t, { stored: days.map((d) => (d === days[3] ? { ...wrong(d), source: 'my file' } : good(d))), answer: () => days.slice(-22).map(good) }); await s.service.fetchQuoteHistory({ tickers: [T] }); assert.equal(s.close(days[3]), wrong(days[3]).close); assert.equal(s.warnings.length, 0);
});

test('The sessions without a trade that repeat a wrong close go with it', async (t) => {
  // Yahoo, November 2026, ALALO.PA: 0.0002 between 2 and 2 on the 10th, then the same without a trade until the 13th.
  const flat = (date, close, volume = 0) => ({ date, open: close, high: close, low: close, close, volume }); const real = [flat('2026-11-09', 2, 5), { ...flat('2026-11-10', 2, 28), close: 0.0002 }, flat('2026-11-11', 0.0002), flat('2026-11-12', 0.0002), flat('2026-11-13', 0.0002), flat('2026-11-16', 1.999, 31)];
  assert.deepEqual(sortOutImpossible(real).kept.map((b) => b.date), ['2026-11-09', '2026-11-16']); assert.deepEqual(sortOutImpossible(real.slice(3), 2).kept.map((b) => b.date), ['2026-11-16'], 'the month asked for starts among the copies');
  assert.equal(sortOutImpossible([flat('2026-11-09', 2, 5), flat('2026-11-10', 1.2), flat('2026-11-11', 0.3, 900)]).refused.length, 0, 'a quote without a trade may move, and a trade settles any price');
  assert.equal(sortOutImpossible([flat('2025-06-30', 0.0024, 9), ...[1, 2, 3].map((d) => flat(`2025-07-0${d}`, 2.4))]).refused.length, 0, 'ALSAF.PA after a consolidation: the new price stays');
  const copies = days.slice(-4, -2); const like = (date) => ({ ...wrong(WRONG), date, open: wrong(WRONG).close, high: wrong(WRONG).close, low: wrong(WRONG).close, volume: 0 });
  const s = setup(t, { stored: days.map((d) => (d === WRONG ? wrong(d) : copies.includes(d) ? like(d) : good(d))), answer: () => days.slice(-22).map((d) => (d === WRONG ? wrong(d) : copies.includes(d) ? like(d) : good(d))) });
  await s.service.fetchQuoteHistory({ tickers: [T] }); assert.deepEqual([WRONG, ...copies].map(s.close), [undefined, undefined, undefined]); assert.equal(s.count(), 257); assert.equal(s.close(days.at(-2)), good(days.at(-2)).close);
});

test('Whatever the source of AEGIS that gave it, a wrong close is taken out', async (t) => {
  const sources = ['yahoo:history-5y', 'tiingo:daily', 'polygon_io:prev-agg', 'consensus:stooq+yahoo', 'quotes_fallback:chart-json', 'twelve_data:time_series', 'alpha_vantage:daily', 'eodhd:eod'];
  const s = setup(t, { stored: days.map((d, i) => (i < sources.length ? { ...wrong(d), source: sources[i] } : good(d))), answer: () => days.slice(-22).map(good) }); await s.service.fetchQuoteHistory({ tickers: [T] }); assert.equal(s.count(), 260 - sources.length);
});

test('A split is still recognised the month of such a close', async (t) => {
  const half = (b) => ({ ...b, open: b.open / 2, high: b.high / 2, low: b.low / 2, close: b.close / 2 }); const first = days.at(-22);
  const s = setup(t, { stored: days.map(good), answer: (range) => (range === '10y' ? days : days.slice(-22)).map((d) => half(d === first ? wrong(d) : good(d))) }); await s.service.fetchQuoteHistory({ tickers: [T] });
  assert.equal(s.close(days[0]), good(days[0]).close / 2, 'the whole history was read again'); assert.equal(s.close(days.at(-1)), good(days.at(-1)).close / 2);
  assert.equal(s.close(first), undefined, 'not left at its price from before the split'); assert.equal(s.count(), 259);
});

test('The latest price: the next source is asked', async (t) => {
  const s = setup(t, { answer: () => [] }); const last = (b) => async () => ({ ...b, currency: 'EUR', source: 'quotes_primary:x' });
  s.service.adapters.quotes_primary = last(wrong(days.at(-2))); s.service.adapters.quotes_fallback = async () => ({ ...good(days.at(-2)), currency: 'EUR', source: 'quotes_fallback:chart-json' });
  const { data } = await s.service.fetchQuote(T, { forceRefresh: true }); assert.equal(data.close, good(days.at(-2)).close); assert.equal(s.close(days.at(-2)), good(days.at(-2)).close);
});

test('Backfill and import', async (t) => {
  const s = setup(t, { answer: () => [] }); s.service.adapters.history_yahoo = async () => days.slice(-10).map((d) => (d === WRONG ? wrong(d) : good(d)));
  await runLiveBackfill({ db: s.db, ingestion: s.service, config: { enableLiveFetch: true }, tickers: [T], sections: ['quotes'], logger: { info() {}, warn() {}, error() {} } }).catch((e) => assert.fail(e.message)); assert.equal(s.close(WRONG), undefined); assert.equal(s.count(), 9);
  const company = { ticker: 'X.PA', name: 'X', sector: 'x', country: 'FR', currency: 'EUR', source: 'file' }; assert.throws(() => importMarketData(s.db, { companies: [company], quotes: [{ ticker: 'X.PA', date: '2026-11-23', source: 'file', ...REAL }] }), /close of X\.PA on 2026-11-23 is far outside/);
});
