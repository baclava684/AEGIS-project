import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { correlationMatrix, stressPortfolio } from '../src/risk/stress.js';
import { DEFAULT_POLICY } from '../src/risk/policy.js';
import { mulberry32 } from '../src/engine/statistics.js';
import { addBar, addCompany, freshDb, sessions } from './helpers/market-fixture.js';

/**
 * Worked out apart in Python with pandas and scipy, from the definitions: least squares, empirical quantile, Ledoit and Wolf (2004, constant correlation), a general minimizer for the
 * calmest weights. Fourteen random portfolios gave the same figures, to their rounding. The prices are drawn again here, the same ones.
 */
const REFERENCE = JSON.parse(fs.readFileSync(new URL('./fixtures/stress-reference.json', import.meta.url), 'utf8'));
const LAST = '2026-12-04';

function randomPortfolio(db, seed, days = sessions(2_300, LAST)) {
  const next = mulberry32(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  const market = days.map(() => normal() * 0.01);
  // Two stocks known for nine years, one for three, one for one year, one for sixty days.
  const stocks = [0, 0, 1_500, 2_050, 2_240].map((from, i) => {
    const ticker = `S${i}.PA`; addCompany(db, ticker);
    let close = 5 + next() * 100; const slope = 0.3 + next() * 1.4; const noise = 0.004 + next() * 0.02; const bars = [];
    for (let j = from; j < days.length; j += 1) {
      if (next() < 0.01) continue;
      const open = close * (1 + normal() * 0.004); close = Math.max(0.2, close * (1 + slope * market[j] + normal() * noise));
      const bar = { open: Number(open.toFixed(4)), close: Number(close.toFixed(4)), volume: Math.floor(1_000 + next() * 1e5) };
      addBar(db, ticker, days[j], bar); bars.push([days[j], bar.open, bar.close, bar.volume]);
    }
    return { ticker, bars, quantity: 10 + Math.floor(next() * 500) };
  });
  const positions = stocks.map(({ ticker, bars, quantity }) => ({ ticker, quantity, value: quantity * bars.at(-1)[2] }));
  return { stocks, positions, equity: positions.reduce((sum, p) => sum + p.value, 0) * 1.25 };
}

/** The figure shown is the reference rounded to `digits`: half a unit of the last one, at most. */
const shown = (seen, expected, digits, label) => (expected === null ? assert.equal(seen, null, label) : assert.ok(Math.abs(seen - expected) <= 0.5001 * 10 ** -digits, `${label}: ${seen}, expected ${expected}`));

for (const { seed, held, expected } of REFERENCE) {
  test(`Portfolio ${seed}: crises, shocks, risk of a day and shares of the risk are those of the reference`, (t) => {
    const db = freshDb(); t.after(() => db.close());
    db.exec('BEGIN'); const drawn = randomPortfolio(db, seed); db.exec('COMMIT');
    const positions = drawn.positions.filter((_, i) => held.includes(i));
    const seen = stressPortfolio(db, { equity: drawn.equity, positions }, { asOf: LAST, policy: DEFAULT_POLICY });
    for (const [name, digits] of Object.entries({ observations: 0, var_95_1d_pct: 2, cvar_95_1d_pct: 2, cdar_95_pct: 2, volatility_pct: 2, volatility_correlation_one_pct: 2, beta: 2 })) shown(seen[name], expected[name], digits, name);
    assert.deepEqual(seen.uncovered, expected.uncovered);
    assert.deepEqual(seen.scenarios.map((s) => s.id), Object.keys(expected.scenarios));
    for (const { id, impact_pct: impact, coverage_pct: coverage } of seen.scenarios) { shown(impact, expected.scenarios[id][0], 2, id); shown(coverage, expected.scenarios[id][1], 1, `${id}, coverage`); }
    for (const p of seen.positions) { const [beta, volatility, gap, date, sell] = expected.positions[p.ticker]; shown(p.beta, beta, 2, `${p.ticker} beta`); shown(p.volatility_pct, volatility, 1, `${p.ticker} volatility`); shown(p.worst_gap_pct, gap, 2, `${p.ticker} gap`); assert.equal(p.worst_gap_date, date); shown(p.days_to_liquidate, sell, 2, `${p.ticker} days to sell`); }
    if (!expected.risk) { assert.equal(seen.risk_shares, null); return; }
    const { risk_shares: risk } = seen;
    shown(risk.shrinkage, expected.risk.shrinkage, 3, 'shrinkage'); shown(risk.volatility_pct, expected.risk.volatility, 2, 'volatility of the model');
    assert.ok(Math.abs(risk.calmer_volatility_pct - expected.risk.calmest) <= 0.0101, `calmest: ${risk.calmer_volatility_pct}, expected ${expected.risk.calmest}`);
    assert.equal(risk.partial, expected.uncovered.length > 0);
    for (const row of risk.positions) shown(row.risk_share_pct, expected.risk.shares[row.ticker], 1, `${row.ticker} share`);
    assert.ok(Math.abs(risk.positions.reduce((sum, row) => sum + row.risk_share_pct, 0) - 100) < 0.31);
  });
}

test('Nothing held, nothing worth: no figure; a pair without sixty common days has no correlation', (t) => {
  const db = freshDb(); t.after(() => db.close());
  addCompany(db, 'A.PA'); addCompany(db, 'B.PA'); addCompany(db, 'C.PA');
  const days = sessions(130, LAST);
  days.forEach((date, i) => { const close = 100 + (i % 7) + (i % 3); addBar(db, 'A.PA', date, { close }); if (i >= 60) addBar(db, 'B.PA', date, { close: close * 2 }); if (i >= 100) addBar(db, 'C.PA', date, { close }); });
  const options = { asOf: LAST, policy: DEFAULT_POLICY };
  assert.deepEqual([stressPortfolio(db, { equity: 100, positions: [] }, options), stressPortfolio(db, { equity: 0, positions: [{ ticker: 'A.PA', value: 1, quantity: 1 }] }, options), stressPortfolio(db, { equity: 1, positions: [{ ticker: 'A.PA', value: 0, quantity: 0 }] }, options)], [null, null, null]);
  assert.deepEqual(correlationMatrix(db, ['A.PA', 'B.PA', 'C.PA', 'NONE'], { asOf: LAST }).matrix, [[1, 1, null, null], [1, 1, null, null], [null, null, 1, null], [null, null, null, null]]);
});
