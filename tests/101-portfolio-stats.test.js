// Tests des statistiques de portefeuille (benchmark, ratios, transactions, glissantes).
// Les vecteurs V1 à V7 ont été vérifiés indépendamment avec numpy (hors dépôt) ;
// tolérance : 1e-8 relatif, plus 1e-9 absolu (les références sont arrondies à 10 décimales).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { benchmarkStats, ratioStats, rollingStats, tradeStats } from '../src/engine/quant/portfolioStats.js';

function near(actual, expected, label = '') {
  assert.ok(typeof actual === 'number' && Number.isFinite(actual), `${label} : valeur non finie (${actual})`);
  const tolerance = 1e-8 * Math.abs(expected) + 1e-9;
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label} : ${actual} != ${expected}`);
}

function allNull(object, except = []) {
  for (const [key, value] of Object.entries(object)) {
    if (except.includes(key)) continue;
    assert.equal(value, null, `${key} devrait être null`);
  }
}

const R1 = [0.01, -0.02, 0.03, 0, 0.02];
const B1 = [0.005, -0.01, 0.02, 0.01, 0.01];

test('V1 benchmarkStats : bêta, corrélation, R² (indépendants de A)', () => {
  const stats = benchmarkStats(R1, B1, { A: 1 });
  near(stats.beta, 1.6041666667, 'beta');
  near(stats.correlation, 0.9135645709, 'correlation');
  near(stats.rSquared, 0.8346002252, 'rSquared');
  assert.equal(stats.n, 5);
});

test('V1 benchmarkStats A=1 : TE, Treynor, alpha forme LEAN', () => {
  const stats = benchmarkStats(R1, B1, { A: 1, rf: 0 });
  near(stats.trackingError, 0.0102469508, 'TE');
  near(stats.treynor, 0.004987013, 'Treynor');
  near(stats.alpha, -0.0032291667, 'alpha');
  // Avec A = 1, annPerf = moyenne : IR LEAN = (0,008 − 0,007) / TE.
  near(stats.informationRatio, 0.001 / 0.0102469508, 'IR');
});

test('V1 benchmarkStats A=252 : forme LEAN annualisée', () => {
  const stats = benchmarkStats(R1, B1, { A: 252 });
  near((1 + 0.008) ** 252 - 1, 6.448247364, 'annPerf(r)');
  near((1 + 0.007) ** 252 - 1, 4.799981115, 'annPerf(b)');
  near(stats.alpha, -1.2517223417, 'alpha');
  near(stats.trackingError, 0.1626653005, 'TE');
  near(stats.informationRatio, 10.1328694157, 'IR');
  near(stats.treynor, 4.0196866686, 'Treynor');
  near(stats.m2, 1.1481015117, 'M2');
  // IR par période = moyenne(r − b) / écart-type1(r − b) = 0,001 / 0,0102469508 (écart-type par période).
  near(stats.informationRatioPerPeriod, 0.001 / 0.0102469508, 'IR/période');
});

test('V2 captures avec A=1 : up, down, ratio global', () => {
  const stats = benchmarkStats(R1, B1, { A: 1 });
  near(stats.upCapture, 1.3295902819, 'up');
  near(stats.downCapture, 2.0, 'down');
  near(stats.captureRatio, 1.1295033446, 'capture');
});

test('benchmarkStats : taux sans risque non nul (rf par période)', () => {
  const rf = 0.0005;
  const stats = benchmarkStats(R1, B1, { A: 12, rf });
  const rfAnn = (1 + rf) ** 12 - 1;
  const annR = (1.008) ** 12 - 1;
  const annB = (1.007) ** 12 - 1;
  near(stats.treynor, (annR - rfAnn) / stats.beta, 'treynor rf');
  near(stats.alpha, annR - (rfAnn + stats.beta * (annB - rfAnn)), 'alpha rf');
});

test('benchmarkStats : cas limites renvoient null, jamais 0 ni Infinity', () => {
  allNull(benchmarkStats([0.01], [0.01]));
  allNull(benchmarkStats([], []));
  allNull(benchmarkStats(R1, B1.slice(1)));
  allNull(benchmarkStats([0.01, NaN, 0.02], [0.01, 0.02, 0.03]));
  allNull(benchmarkStats([0.01, 0.02, 0.03], [0.01, Infinity, 0.03]));
  allNull(benchmarkStats(null, B1));
  allNull(benchmarkStats(R1, B1, { A: 0 }));
  // Benchmark constant : variance nulle, donc bêta, corrélation, Treynor, alpha, M² nuls.
  const flatBenchmark = benchmarkStats(R1, [0.01, 0.01, 0.01, 0.01, 0.01], { A: 12 });
  for (const key of ['beta', 'correlation', 'rSquared', 'alpha', 'treynor']) assert.equal(flatBenchmark[key], null, key);
  assert.equal(flatBenchmark.captureRatio === null || Number.isFinite(flatBenchmark.captureRatio), true);
  // Portefeuille identique au benchmark : tracking error nulle, IR indéfini.
  const same = benchmarkStats(B1, B1, { A: 12 });
  assert.equal(same.trackingError, 0);
  assert.equal(same.informationRatio, null);
  assert.equal(same.informationRatioPerPeriod, null);
  near(same.beta, 1, 'beta identique');
  // Aucune période baissière : downCapture null.
  const upOnly = benchmarkStats([0.01, 0.02, 0.03], [0.01, 0.02, 0.01], { A: 1 });
  assert.equal(upOnly.downCapture, null);
  assert.ok(upOnly.upCapture > 0);
  assert.equal(upOnly.captureRatio !== null, true);
});

test('V4 ratioStats : tail ratio et Common Sense Ratio', () => {
  const x = [-0.04, -0.02, -0.01, -0.01, -0.005, -0.005, 0, 0, 0, 0.005, 0.005, 0.01, 0.01, 0.01, 0.015, 0.015, 0.02, 0.02, 0.03, 0.04, 0.06];
  const stats = ratioStats(x, { A: 252 });
  near(stats.tailRatio, 2.0, 'tail');
  near(stats.annualReturn, 4.7046307532, 'annRet');
  near(stats.commonSenseRatio, 11.4092615065, 'CSR');
});

test('V5 ratioStats : Ulcer, Pain, Martin, Pain ratio (equity démarrant à 1)', () => {
  const stats = ratioStats([0.10, -0.10, 0.05, 0.05], { A: 4 });
  near(stats.ulcerIndex, 0.0511567444, 'ulcer');
  near(stats.painIndex, 0.03255, 'pain');
  near(stats.martinRatio, 1.788131771, 'martin');
  near(stats.painRatio, 2.8102918587, 'pain ratio');
});

test('V6 ratioStats : Sharpe et Sortino annualisés', () => {
  const stats = ratioStats([0.02, -0.01, 0.03, -0.02, 0.01], { A: 252 });
  near(stats.sortino, 9.5247047, 'sortino');
  near(stats.sharpe, 4.5932204844, 'sharpe');
  near(stats.annualVolatility, 0.0207364414 * Math.sqrt(252), 'vol');
});

test('V7 ratioStats : asymétrie et excès de kurtosis (moments de population)', () => {
  const stats = ratioStats([0.02, -0.01, 0.03, -0.02, 0.01], { A: 252 });
  near(stats.skewness, -0.1579875514, 'skew');
  near(stats.excessKurtosis, -1.4908058409, 'kurtosis');
});

test('ratioStats : rf et mar pris en compte', () => {
  const r = [0.02, -0.01, 0.03, -0.02, 0.01];
  const withRf = ratioStats(r, { A: 252, rf: 0.001 });
  near(withRf.sharpe, ((0.006 - 0.001) / 0.0207364414) * Math.sqrt(252), 'sharpe rf');
  const withMar = ratioStats(r, { A: 1, mar: 0.005 });
  const dd = Math.sqrt(((0.005 + 0.01) ** 2 + (0.005 + 0.02) ** 2) / 5);
  near(withMar.sortino, (0.006 - 0.005) / dd, 'sortino mar');
});

test('ratioStats : cas limites', () => {
  allNull(ratioStats([0.01]), ['n']);
  allNull(ratioStats([]), ['n']);
  allNull(ratioStats([0.01, NaN, 0.02]), ['n']);
  const constant = ratioStats([0.01, 0.01, 0.01, 0.01]);
  assert.equal(constant.sharpe, null);
  assert.equal(constant.skewness, null);
  assert.equal(constant.excessKurtosis, null);
  assert.equal(constant.sortino, null, 'aucune perte sous mar : pas de risque baissier');
  assert.equal(constant.ulcerIndex, 0);
  assert.equal(constant.martinRatio, null);
  // Rendement <= -100 % : l'equity n'est plus strictement positive.
  const wipeout = ratioStats([0.1, -1, 0.1]);
  assert.equal(wipeout.ulcerIndex, null);
  assert.equal(wipeout.annualReturn, null);
  assert.equal(JSON.stringify(constant).includes('Infinity'), false);
});

const PNL = [100, -50, 200, -100, 50, -25, -25, 300];

test('V3 tradeStats : statistiques de transactions de référence', () => {
  const stats = tradeStats(PNL.map((pnl) => ({ pnl })));
  assert.equal(stats.count, 8);
  near(stats.winRate, 0.5, 'winRate');
  near(stats.lossRate, 0.5, 'lossRate');
  near(stats.profitFactor, 3.25, 'profitFactor');
  near(stats.avgWin, 162.5, 'avgWin');
  near(stats.avgLoss, -50, 'avgLoss');
  near(stats.payoff, 3.25, 'payoff');
  near(stats.expectancyR, 1.125, 'expectancyR');
  near(stats.expectancy, 56.25, 'expectancy');
  near(stats.sqn, 1.1632806871, 'sqn');
  near(stats.kelly, 0.3461538462, 'kelly');
  assert.equal(stats.maxConsecutiveWins, 1);
  assert.equal(stats.maxConsecutiveLosses, 2);
  assert.equal(stats.maxClosedTradeDrawdown, -100);
  near(stats.profitToMaxDrawdown, 4.5, 'profit/maxDD');
  near(stats.tradeSharpe, 0.4112818311, 'tradeSharpe');
  near(stats.tradeSortino, 1.5909902577, 'tradeSortino');
  assert.equal(stats.largestWin, 300);
  assert.equal(stats.largestLoss, -100);
  assert.equal(stats.netProfit, 450);
  assert.equal(stats.avgDurationDays, null);
  assert.equal(stats.avgMae, null);
});

test('tradeStats : durées, tri par sortie, MAE/MFE', () => {
  const day = 86_400_000;
  const t0 = Date.UTC(2026, 0, 1);
  const trades = [
    { pnl: -30, entryTime: t0 + 5 * day, exitTime: t0 + 8 * day, mae: -40, mfe: 5 },
    { pnl: 60, entryTime: new Date(t0), exitTime: new Date(t0 + 2 * day), mae: -10, mfe: 90 },
    { pnl: 20, entryTime: '2026-01-03T00:00:00Z', exitTime: '2026-01-07T00:00:00Z', mae: -5, mfe: 25 },
  ];
  const stats = tradeStats(trades);
  near(stats.avgDurationDays, 3, 'durée moyenne');
  near(stats.medianDurationDays, 3, 'durée médiane');
  near(stats.avgMae, -55 / 3, 'avgMae');
  assert.equal(stats.largestMae, -40);
  assert.equal(stats.largestMfe, 90);
  near(stats.avgMfe, 120 / 3, 'avgMfe');
  // Ordre de sortie : +60, +20, -30 → drawdown clos = -30 depuis le pic 80.
  assert.equal(stats.maxClosedTradeDrawdown, -30);
  assert.equal(stats.maxConsecutiveWins, 2);
  assert.equal(stats.maxConsecutiveLosses, 1);
});

test('tradeStats : cas limites (vide, sans perte, sans gain, invalide)', () => {
  const empty = tradeStats([]);
  assert.equal(empty.count, 0);
  allNull(empty, ['count']);

  const noLoss = tradeStats([{ pnl: 10 }, { pnl: 20 }, { pnl: 30 }]);
  assert.equal(noLoss.profitFactor, null, 'pas de plafond à 10 comme LEAN');
  assert.equal(noLoss.avgLoss, null);
  assert.equal(noLoss.payoff, null);
  assert.equal(noLoss.kelly, null);
  assert.equal(noLoss.tradeSortino, null);
  assert.equal(noLoss.winRate, 1);
  assert.equal(noLoss.maxClosedTradeDrawdown, 0);
  assert.equal(noLoss.profitToMaxDrawdown, null);

  const noWin = tradeStats([{ pnl: -10 }, { pnl: -20 }]);
  assert.equal(noWin.profitFactor, null);
  assert.equal(noWin.avgWin, null);
  assert.equal(noWin.winRate, 0);
  near(noWin.profitToMaxDrawdown, -1, 'perte nette / drawdown');

  const single = tradeStats([{ pnl: 5 }]);
  assert.equal(single.sqn, null);
  assert.equal(single.tradeSharpe, null);
  assert.equal(single.expectancy, 5);

  const flat = tradeStats([{ pnl: 5 }, { pnl: 5 }]);
  assert.equal(flat.sqn, null, 'écart-type nul');

  allNull(tradeStats([{ pnl: 5 }, { pnl: NaN }]));
  allNull(tradeStats([{ pnl: 5 }, {}]));
  allNull(tradeStats(null));
  // Un pnl nul n'est ni gain ni perte et rompt les séries consécutives.
  const withZero = tradeStats([{ pnl: 1 }, { pnl: 0 }, { pnl: 1 }, { pnl: -1 }]);
  assert.equal(withZero.maxConsecutiveWins, 1);
  near(withZero.winRate, 0.5, 'winRate avec zéro');
  near(withZero.lossRate, 0.25, 'lossRate avec zéro');
});

test('rollingStats : null tant que la fenêtre est incomplète, cohérent avec ratioStats/benchmarkStats', () => {
  const window = 3;
  const rolling = rollingStats(R1, B1, window, { A: 252 });
  assert.equal(rolling.sharpe.length, 5);
  for (let i = 0; i < window - 1; i += 1) {
    for (const key of ['sharpe', 'volatility', 'beta', 'maxDrawdown']) assert.equal(rolling[key][i], null, `${key}[${i}]`);
  }
  const tail = R1.slice(2);
  const ref = ratioStats(tail, { A: 252 });
  near(rolling.sharpe[4], ref.sharpe, 'sharpe fenêtre');
  near(rolling.volatility[4], ref.annualVolatility, 'vol fenêtre');
  near(rolling.beta[4], benchmarkStats(tail, B1.slice(2)).beta, 'beta fenêtre');
  // Fenêtre [-0,02 ; 0,03 ; 0] : equity 1, 0,98, 1,0094, 1,0094 : drawdown max = -0,02.
  near(rolling.maxDrawdown[2], -0.02, 'maxDD');
  assert.ok(rolling.maxDrawdown.slice(2).every((v) => Number.isFinite(v) && v <= 0));
});

test('rollingStats : entrées invalides', () => {
  assert.deepEqual(rollingStats(R1, B1, 10).sharpe, [null, null, null, null, null]);
  assert.deepEqual(rollingStats(R1, B1, 1).volatility, [null, null, null, null, null]);
  assert.deepEqual(rollingStats([], null, 3).beta, []);
  const noBench = rollingStats(R1, null, 3);
  assert.ok(noBench.beta.every((v) => v === null));
  assert.ok(noBench.sharpe[2] !== null);
  const constant = rollingStats([0.01, 0.01, 0.01, 0.01], [0.01, 0.02, 0.01, 0.02], 3);
  assert.equal(constant.sharpe[3], null);
  assert.equal(constant.volatility[3], 0);
});
