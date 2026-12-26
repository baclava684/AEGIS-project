import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { constrainedScoreTiltedHrp, covarianceFromReturns, diversificationRatio, effectiveNumberOfBets, equalRiskContributionWeights, groupExposures, herfindahl, hierarchicalRiskParity, portfolioVariance, portfolioVolatilityPct,
  projectWithCaps, returnsFromCommonCloses, riskContributions, roundWeights } from '../src/engine/portfolio.js';
import { mulberry32 } from '../src/engine/statistics.js';

/** Worked out apart in Python: the tree of scipy (single linkage) for the risk parity, and a general minimizer for the equal shares of risk. 150 random portfolios gave the same weights. */
const REFERENCE = JSON.parse(fs.readFileSync(new URL('./fixtures/allocation-reference.json', import.meta.url), 'utf8'));
const close = (seen, expected, gap, label) => { assert.equal(seen.length, expected.length); seen.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) <= gap, `${label} ${i}: ${value}, expected ${expected[i]}`)); };
const named = (returns) => { const tickers = returns.map((_, i) => `T${i}`); return { tickers, returnsByTicker: new Map(tickers.map((ticker, i) => [ticker, returns[i]])) }; };

test('Risk parity, tilt by the score and equal shares of risk: the weights of the reference', () => {
  for (const { returns, scores, risk, shrinkage, hrp, weights, equal_risk: equalRisk } of REFERENCE) {
    const { tickers, returnsByTicker } = named(returns);
    const covariance = covarianceFromReturns(returnsByTicker, tickers);
    const label = `${returns.length} stocks`;
    assert.ok(Math.abs(covariance.shrinkage - shrinkage) < 1e-6, label);
    const parity = hierarchicalRiskParity(returnsByTicker, tickers);
    assert.equal(parity.method, 'hierarchical_risk_parity'); close(parity.weights, hrp, 1e-7, `${label}, parity`);
    const out = constrainedScoreTiltedHrp({ returnsByTicker, tickers, scores: Object.fromEntries(tickers.map((ticker, i) => [ticker, scores[i]])), sectors: {}, positionCap: 1, sectorCap: 1, riskLevel: risk });
    close(out.weights, weights, 0.00101, `${label}, tilted`);
    const equal = equalRiskContributionWeights(covariance);
    assert.equal(equal.converged, true, label); close(equal.weights, equalRisk, 1e-6, `${label}, equal risk`);
    for (const row of riskContributions(equal.weights, covariance, tickers)) assert.ok(Math.abs(row.contribution_pct - 100 / tickers.length) <= 0.0051, label);
  }
});

test('Equal shares of risk: always reached, also when stocks have nothing in common or move against each other', () => {
  const matrix = (vols, correlation) => ({ tickers: vols.map((_, i) => `T${i}`), matrix: vols.map((a, i) => vols.map((b, j) => a * b * (i === j ? 1 : correlation))) });
  // Without correlation the weights are the inverse volatilities: 3, 1.5 and 1 of 5.5.
  close(equalRiskContributionWeights(matrix([0.01, 0.02, 0.03], 0)).weights, [6 / 11, 3 / 11, 2 / 11], 1e-9, 'no correlation');
  for (const correlation of [-0.45, -0.1, 0.05, 0.5, 0.95]) assert.equal(equalRiskContributionWeights(matrix([0.01, 0.02, 0.03], correlation)).method, 'equal_risk_contribution', `correlation of ${correlation}`);
  const next = mulberry32(5);
  for (let k = 0; k < 40; k += 1) {
    const { tickers, returnsByTicker } = named(Array.from({ length: 3 + (k % 12) }, () => { const level = 0.002 + next() * 0.03; return Array.from({ length: 20 }, () => (next() - 0.5) * level); }));
    assert.equal(equalRiskContributionWeights(covarianceFromReturns(returnsByTicker, tickers)).converged, true, `portfolio ${k}`);
  }
  assert.equal(equalRiskContributionWeights(matrix([0.01, 0], 0)).method, 'inverse_volatility_fallback');
  assert.equal(equalRiskContributionWeights({ tickers: [], matrix: [] }).method, 'empty');
});

/** The smallest cap by sector, not below `asked`, that leaves room for everything: looked for by halves, with no formula. */
function roomiest(counts, positionCap, asked) {
  const room = (cap) => counts.reduce((sum, count) => sum + Math.min(cap, count * positionCap), 0); if (room(asked) >= 1 - 1e-12) return asked;
  let [low, high] = [asked, 1]; for (let i = 0; i < 60; i += 1) { const middle = (low + high) / 2; if (room(middle) >= 1 - 1e-12) high = middle; else low = middle; } return high;
}

test('Limits by stock and by sector: always respected, the one by sector raised as little as possible when both cannot be, and said', () => {
  const next = mulberry32(9);
  let raised = 0;
  for (let k = 0; k < 120; k += 1) {
    const { tickers, returnsByTicker } = named(Array.from({ length: 4 + (k % 11) }, () => Array.from({ length: 30 }, () => (next() - 0.5) * 0.04)));
    const sectors = Object.fromEntries(tickers.map((ticker) => [ticker, `S${Math.floor(next() * 4)}`]));
    const [positionCap, sectorCap] = [[0.15, 0.25, 0.35][k % 3], [0.3, 0.4, 0.55][Math.floor(k / 3) % 3]];
    const { weights, diagnostics: d } = constrainedScoreTiltedHrp({ returnsByTicker, tickers, sectors, scores: Object.fromEntries(tickers.map((ticker) => [ticker, next() * 100])), positionCap, sectorCap });
    assert.equal(Math.round(weights.reduce((sum, weight) => sum + weight, 0) * 1000), 1000);
    const members = groupExposures(tickers.map(() => 1), tickers, sectors);
    const byStock = Math.max(positionCap, 1 / tickers.length); const bySector = roomiest(members.map(({ weight }) => weight), byStock, sectorCap); if (bySector > Math.max(sectorCap, 1 / members.length) + 1e-6) raised += 1;
    close([d.position_cap, d.sector_cap], [byStock, bySector], 1e-4);
    assert.ok(Math.max(...weights) <= d.position_cap + 0.0011 && groupExposures(weights, tickers, sectors)[0].weight <= d.sector_cap + 0.0021, JSON.stringify({ weights, d }));
  }
  assert.ok(raised > 10, `${raised} portfolios whose two limits could not be respected together`);
});

test('Small calculations of the allocation, worked out by hand', () => {
  close(projectWithCaps([6, 3, 1], [0.4, 0.5, 0.5]), [0.4, 0.45, 0.15], 1e-9, 'what passes a limit goes to the others, in proportion');
  close(projectWithCaps([6, 3, 1], [0.4, 0.4, 0.4]), [0.4, 0.4, 0.2], 1e-9, 'a second limit reached in turn');
  close(projectWithCaps([1, 1], [0.1, 0.2]), [0.5, 0.5], 1e-9, 'limits too low are raised');
  close(projectWithCaps([0, 0, 0], [1, 1, 1]), [1 / 3, 1 / 3, 1 / 3], 1e-9, 'nothing asked');
  assert.deepEqual([projectWithCaps([], []), roundWeights([1, 1, 1]), roundWeights([2, 1], 1), roundWeights([0.5, NaN, -1, 0.5])], [[], [0.334, 0.333, 0.333], [0.7, 0.3], [0.5, 0, 0, 0.5]]);
  assert.deepEqual([herfindahl([0.5, 0.5]), effectiveNumberOfBets([1, 1, 1, 1]), herfindahl([1, 0])], [0.5, 4, 1]);
  const covariance = { tickers: ['A', 'B'], matrix: [[0.0004, 0.0001], [0.0001, 0.0001]] };
  // 0.25 × 0.0004 + 0.25 × 0.0001 + 2 × 0.25 × 0.0001 = 0.000175.
  assert.ok(Math.abs(portfolioVariance([0.5, 0.5], covariance) - 0.000175) < 1e-15);
  assert.deepEqual([portfolioVolatilityPct([0.5, 0.5], covariance), diversificationRatio([0.5, 0.5], covariance), riskContributions([0.5, 0.5], covariance, ['A', 'B']).map((row) => row.contribution_pct)], [21, 1.1339, [71.43, 28.57]]);
  assert.deepEqual([portfolioVariance([1], covariance), portfolioVolatilityPct([1], covariance), diversificationRatio([1], covariance), riskContributions([1], covariance, ['A'])], [null, null, null, []]);
  const day = (date, value) => ({ date, close: value });
  const { dates, returns } = returnsFromCommonCloses(new Map([['A', [day('2026-01-02', 10), day('2026-01-05', 11), day('2026-01-06', 0), day('2026-01-07', 22)]], ['B', [day('2026-01-02', 5), day('2026-01-05', 4), day('2026-01-06', 4), day('2026-01-07', 5)]]]), ['A', 'B']);
  assert.deepEqual(dates, ['2026-01-05', '2026-01-07'], 'only the days that both have'); close(returns.get('A'), [0.1, 1], 1e-12, 'A'); close(returns.get('B'), [-0.2, 0.25], 1e-12, 'B');
  assert.deepEqual(groupExposures([0.2, 0.5, 0.3], ['A', 'B', 'C'], { A: 'x', B: 'y' }), [{ group: 'y', weight: 0.5 }, { group: 'Unclassified', weight: 0.3 }, { group: 'x', weight: 0.2 }]);
});
