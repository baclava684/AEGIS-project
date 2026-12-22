import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KEYED_QUOTE_PROVIDERS, eodhdSymbol, twelveDataSymbol, alphaVantageSymbol, finnhubSymbol,
  parseEodhd, parseTwelveData, parseAlphaVantage, parseFinnhubQuote,
  fetchEodhd, fetchTwelveData, fetchAlphaVantage, fetchFinnhubQuote,
} from '../src/ingestion/keyedQuotes.js';

const NOW = new Date('2026-12-16T12:00:00Z');
const KEY = 'FAKEKEY-123456';
const opt = { now: NOW };

// Fixtures « forme documentée » (docs officielles des fournisseurs), pas des réponses réelles.
const EODHD = [
  { date: '2026-12-15', open: 700, high: 710.5, low: 698, close: 705.2, adjusted_close: 705.2, volume: 123456 },
  { date: '2026-12-14', open: '690', high: '701', low: '688', close: '695.1', volume: null },
  { date: '2026-12-13', open: 1, high: 1, low: 1, close: 0, volume: 1 },
  { date: '2027-01-02', open: 1, high: 1, low: 1, close: 5, volume: 1 },
];
const TWELVE = { meta: { symbol: 'MC', currency: 'EUR', exchange: 'Euronext' }, status: 'ok', values: [
  { datetime: '2026-12-15', open: '700.0', high: '710.5', low: '698.0', close: '705.2', volume: '123456' },
  { datetime: '2026-12-14', open: '690.0', high: '701.0', low: '688.0', close: '695.1', volume: '' },
] };
const AV = { 'Meta Data': { '2. Symbol': 'MC.PAR' }, 'Time Series (Daily)': {
  '2026-12-15': { '1. open': '700.0', '2. high': '710.5', '3. low': '698.0', '4. close': '705.2', '5. volume': '123456' },
  '2026-12-14': { '1. open': '690.0', '2. high': '701.0', '3. low': '688.0', '4. close': '695.1', '5. volume': '1000' },
} };

test('EODHD (forme documentée) : tri, conversion, lignes invalides écartées', () => {
  const rows = parseEodhd(EODHD, 'MC.PA', opt);
  assert.deepEqual(rows.map((r) => r.date), ['2026-12-14', '2026-12-15']);
  assert.equal(rows[0].open, 690);
  assert.equal(rows[0].volume, null);
  assert.equal(rows[1].source, 'quotes_primary:eodhd-eod');
  assert.throws(() => parseEodhd({ code: 1 }, 'MC.PA', opt));
});

test('Twelve Data (forme documentée) : valeurs et erreur status=error', () => {
  const rows = parseTwelveData(TWELVE, 'MC.PA', opt);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].volume, null);
  assert.equal(rows[1].close, 705.2);
  assert.equal(rows[1].source, 'quotes_primary:twelve-data-eod');
  assert.throws(() => parseTwelveData({ status: 'error', code: 429, message: 'limit' }, 'MC.PA', opt), /code 429/);
});

test('Alpha Vantage (forme documentée) : série quotidienne et réponses 200 de quota refusées', () => {
  const rows = parseAlphaVantage(AV, 'MC.PA', opt);
  assert.deepEqual(rows.map((r) => r.close), [695.1, 705.2]);
  for (const bad of [{ Note: 'Thank you ... 25 requests per day' }, { Information: 'rate limit' }, { 'Error Message': 'Invalid API call' }]) {
    assert.throws(() => parseAlphaVantage(bad, 'MC.PA', opt), /rejected/);
  }
  assert.throws(() => parseAlphaVantage({}, 'MC.PA', opt), /missing/);
});

test('Finnhub (forme documentée) : /quote US, date issue de t', () => {
  const rows = parseFinnhubQuote({ c: 261.74, d: 1, dp: 0.4, h: 263.31, l: 260.68, o: 261.07, pc: 259.45, t: 1765756800 }, 'AAPL', opt);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].date, '2025-12-15');
  assert.equal(rows[0].volume, null);
  assert.deepEqual(parseFinnhubQuote({ c: 0, t: 0 }, 'AAPL', opt), []);
});

test('mapping des symboles', () => {
  assert.equal(eodhdSymbol('MC.PA'), 'MC.PA');
  assert.equal(eodhdSymbol('ASML.AS'), 'ASML.AS');
  assert.equal(eodhdSymbol('AAPL'), 'AAPL.US');
  assert.deepEqual(twelveDataSymbol('MC.PA'), { symbol: 'MC', exchange: 'Euronext' });
  assert.equal(alphaVantageSymbol('MC.PA'), 'MC.PAR');
  assert.equal(alphaVantageSymbol('MC.PA', { PA: 'EPA' }), 'MC.EPA');
  assert.throws(() => alphaVantageSymbol('X.ZZ'), /has no Alpha Vantage mapping/);
  assert.equal(finnhubSymbol('AAPL'), 'AAPL');
  assert.throws(() => finnhubSymbol('MC.PA'), /US stocks only/);
});

test('clé absente : erreur française claire, aucun appel réseau', async () => {
  const fetchText = async () => { throw new Error('ne doit pas être appelé'); };
  for (const [fn, name] of [[fetchEodhd, 'EODHD'], [fetchTwelveData, 'Twelve Data'], [fetchAlphaVantage, 'Alpha Vantage'], [fetchFinnhubQuote, 'Finnhub']]) {
    await assert.rejects(fn({ ticker: 'AAPL', apiKey: '', fetchText }), new RegExp(`${name} key missing: enter it in Admin › Providers`));
  }
});

test('requêtes : clé en en-tête quand supporté, sinon paramètre ; jamais dans lignes ni erreurs', async () => {
  const seen = [];
  const mk = (body) => async (url, o) => { seen.push({ url, headers: o.headers }); return JSON.stringify(body); };
  const e = await fetchEodhd({ ticker: 'MC.PA', apiKey: KEY, from: '2026-12-01', fetchText: mk(EODHD), now: NOW });
  const t = await fetchTwelveData({ ticker: 'MC.PA', apiKey: KEY, fetchText: mk(TWELVE), now: NOW });
  const a = await fetchAlphaVantage({ ticker: 'MC.PA', apiKey: KEY, fetchText: mk(AV), now: NOW });
  const f = await fetchFinnhubQuote({ ticker: 'AAPL', apiKey: KEY, fetchText: mk({ c: 10, o: 9, h: 11, l: 8, t: 1765756800 }), now: NOW });
  assert.match(seen[0].url, /eodhd\.com\/api\/eod\/MC\.PA\?.*from=2026-12-01/);
  assert.ok(seen[0].url.includes(`api_token=${KEY}`));
  assert.equal(seen[1].headers.Authorization, `apikey ${KEY}`);
  assert.ok(!seen[1].url.includes(KEY));
  assert.ok(seen[2].url.includes('function=TIME_SERIES_DAILY') && seen[2].url.includes('symbol=MC.PAR'));
  assert.equal(seen[3].headers['X-Finnhub-Token'], KEY);
  assert.ok(!seen[3].url.includes(KEY));
  assert.ok(!JSON.stringify([e, t, a, f]).includes(KEY));

  const leaky = async (url) => { throw new Error(`échec ${url} avec ${KEY}`); };
  const quota = async () => JSON.stringify({ Note: `quota atteint pour ${KEY}` });
  for (const fn of [
    () => fetchEodhd({ ticker: 'MC.PA', apiKey: KEY, fetchText: leaky }),
    () => fetchTwelveData({ ticker: 'MC.PA', apiKey: KEY, fetchText: leaky }),
    () => fetchAlphaVantage({ ticker: 'MC.PA', apiKey: KEY, fetchText: leaky }),
    () => fetchAlphaVantage({ ticker: 'MC.PA', apiKey: KEY, fetchText: quota }),
    () => fetchFinnhubQuote({ ticker: 'AAPL', apiKey: KEY, fetchText: leaky }),
  ]) {
    await assert.rejects(fn(), (err) => !err.message.includes(KEY));
  }
});

test('KEYED_QUOTE_PROVIDERS : ids alignés sur le registre', () => {
  assert.deepEqual(KEYED_QUOTE_PROVIDERS.map((p) => p.id).sort(), ['alpha_vantage', 'eodhd', 'finnhub', 'twelve_data']);
  for (const p of KEYED_QUOTE_PROVIDERS) assert.match(p.docs_url, /^https:\/\//);
});
