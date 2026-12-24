import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeDataQuality } from '../src/engine/dataQuality.js';
import { computeMarketSignals, signalsForSeries } from '../src/engine/marketSignals.js';
import { computeMovers } from '../src/engine/movers.js';
import { isEligibleIntelligenceSource } from '../src/engine/sourcePolicy.js';
import { addBar, addCompany, freshDb, rng, sessions } from './helpers/market-fixture.js';

/** Sources that must be excluded, mixed at random with those that must be kept. */
const SOURCES = ['provider:a', 'provider:a', 'provider:a', 'provider:b', 'seed:demo', 'unverified:legacy', ' '];
const DAYS = sessions(420, '2026-12-22');

/** Stocks with holes, late listings, interrupted series and excluded sources inside the series. */
function messyDb(seed) {
  const db = freshDb(); const rand = rng(seed); const bars = [];
  for (let i = 0; i < 12; i += 1) {
    const ticker = `T${i}.PA`; addCompany(db, ticker);
    if (i % 3 === 0) db.prepare("UPDATE companies SET country = 'DE' WHERE ticker = ?").run(ticker);
    if (i === 11) continue; // followed, without any price
    const days = DAYS.slice(i % 4 === 1 ? 260 : 0, i % 5 === 2 ? -3 : undefined);
    let close = 20 + i;
    for (const date of days) {
      if (rand() < 0.04) continue;
      close = Math.max(1, close * (1 + (rand() - 0.5) * 0.06));
      const bar = { ticker, date, open: close * (1 + (rand() - 0.5) * 0.02), close, volume: Math.floor(rand() * 1e6), source: SOURCES[Math.floor(rand() * (rand() < 0.3 ? SOURCES.length : 4))] };
      addBar(db, ticker, date, bar); bars.push(bar);
    }
  }
  return { db, bars, countryOf: (ticker) => (Number(ticker.slice(1, -3)) % 3 === 0 ? 'DE' : 'FR') };
}
const newestFirst = (a, b) => b.date.localeCompare(a.date);

for (const seed of [1, 2, 3]) {
  test(`Movers: same result as reading every bar (data set ${seed})`, () => {
    const { db, bars, countryOf } = messyDb(seed);
    for (const country of [null, 'FR', 'DE', 'IT']) for (const date of ['2026-12-23', DAYS[300], DAYS[5], '2001-01-01']) {
      const known = bars.filter((b) => b.date <= date && (!country || countryOf(b.ticker) === country));
      const last = [...new Set(known.map((b) => b.ticker))].map((ticker) => known.filter((b) => b.ticker === ticker && isEligibleIntelligenceSource(b.source)).sort(newestFirst)[0]?.date).filter(Boolean).sort().reverse();
      const asOf = last.find((day) => last.filter((other) => other >= day).length * 2 >= last.length) ?? null; // reached by half of the stocks
      const expected = new Map(known.filter((b) => b.date === asOf && isEligibleIntelligenceSource(b.source)).map((b) => {
        const previous = known.filter((p) => p.ticker === b.ticker && p.date < asOf).sort(newestFirst)[0];
        return [b.ticker, previous && isEligibleIntelligenceSource(previous.source) ? (b.close / previous.close - 1) * 100 : null];
      }));
      const result = computeMovers(db, { date, country, limit: 100 });
      const label = `${country} ${date}`;
      assert.equal(result.as_of, asOf, label);
      assert.equal(result.coverage.observations, expected.size, label);
      const ranked = new Map([...result.gainers, ...result.losers].map((r) => [r.ticker, r.change_pct]));
      assert.deepEqual([...ranked].sort(), [...expected].filter(([, change]) => change).sort(), label);
    }
    db.close();
  });

  test(`Signals: same result as with the whole series in memory (data set ${seed})`, () => {
    const { db, bars } = messyDb(seed); const date = '2026-12-23';
    const signals = new Map([...new Set(bars.map((b) => b.ticker))].map((ticker) => [ticker,
      signalsForSeries(bars.filter((b) => b.ticker === ticker && isEligibleIntelligenceSource(b.source)).sort(newestFirst).slice(0, 320), date)]));
    const result = computeMarketSignals(db, { date, limit: 100 });
    for (const [list, key, value] of [['new_52w_highs', 'high_52w', 'previous_high'], ['new_52w_lows', 'low_52w', 'previous_low'], ['largest_gaps', 'gap', 'gap_pct'], ['relative_volume', 'relative_volume', 'ratio'], ['volatility_change', 'volatility_change', 'ratio']]) {
      const expected = [...signals].filter(([, s]) => s[key]).map(([ticker, s]) => [ticker, s[key][value], s[key].observations]).sort();
      assert.deepEqual(result[list].map((r) => [r.ticker, r[value], r.observations]).sort(), expected, list);
    }
    assert.ok(result.largest_gaps.length > 0 && result.volatility_change.length > 0, 'the data set exercises the signals');
    db.close();
  });

  test(`Data quality: same counts as reading every bar (data set ${seed})`, () => {
    const { db, bars } = messyDb(seed);
    const quotes = summarizeDataQuality(db).datasets.find((d) => d.id === 'quotes');
    const eligible = bars.filter((b) => isEligibleIntelligenceSource(b.source)); const from = (source) => bars.filter((b) => b.source === source).length;
    assert.deepEqual([quotes.total, quotes.eligible, quotes.latest_eligible_date], [bars.length, eligible.length, eligible.sort(newestFirst)[0].date]);
    assert.deepEqual(quotes.excluded, { demo: from('seed:demo'), unverified: from('unverified:legacy'), blank_or_other: from(' ') });
    assert.deepEqual(quotes.top_sources.map((s) => [s.source, s.rows, s.eligible]).sort(), [...new Set(bars.map((b) => b.source))].map((s) => [s, from(s), isEligibleIntelligenceSource(s)]).sort());
    db.close();
  });
}

test('A yearly high needs 200 sessions, and the 366th day before is outside', () => {
  const at = (days) => new Date(Date.parse('2026-12-22T00:00:00Z') - days * 86_400_000).toISOString().slice(0, 10);
  const series = (length) => Array.from({ length }, (_, i) => ({ date: at(i), open: 10, close: i === 0 ? 11 : 10, volume: 1 }));
  assert.equal(signalsForSeries(series(200), at(0)).high_52w, null);
  assert.equal(signalsForSeries(series(201), at(0)).high_52w.observations, 200);
  const rows = series(201);
  assert.equal(signalsForSeries([...rows, { date: at(365), close: 50 }], at(0)).high_52w, null, 'day 365 counts');
  assert.equal(signalsForSeries([...rows, { date: at(366), close: 50 }], at(0)).high_52w.previous_high, 10, 'day 366 does not');
});

test('Movers and signals never read the whole table of prices', () => {
  const db = freshDb(); const statements = [];
  addCompany(db, 'A.PA'); for (const date of DAYS.slice(-90)) addBar(db, 'A.PA', date, { close: 10 });
  const spy = new Proxy(db, { get: (target, name) => (name === 'prepare' ? (sql) => { statements.push(sql); return target.prepare(sql); } : typeof target[name] === 'function' ? target[name].bind(target) : target[name]) });
  for (const country of [null, 'FR']) { computeMovers(spy, { date: '2026-12-23', country }); computeMarketSignals(spy, { date: '2026-12-23', country }); }
  const plans = statements.filter((sql) => /quotes_daily/.test(sql)).flatMap((sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail));
  assert.ok(plans.some((p) => /^SEARCH .*ticker=\?/.test(p)), plans.join('\n'));
  assert.deepEqual(plans.filter((p) => /^SCAN (?:q|p|p2|quotes_daily)\b/.test(p)), [], 'one look-up per company, whatever the length of the history');
  db.close();
});
