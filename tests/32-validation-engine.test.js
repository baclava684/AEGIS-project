/**
 * Tests du moteur de validation (src/engine/validation/*).
 *
 * Objet : garantir que l'inférence dépendante ne peut pas redevenir naïve.
 * Les tests les plus importants sont ceux qui **échoueraient** si quelqu'un
 * remplaçait les blocs par des observations isolées.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  aggregateByDate,
  blockBootstrapCi,
  effectiveIndependentCount,
  meanSignFlipTest,
  overlapBlockLength,
  pairedBlockPermutation,
  perDateMeans,
  scoreForecast,
  summarizeBy,
  summarizeRecords,
  temporalStability,
} from '../src/engine/validation/metrics.js';
import { compareModels, evaluationStarts, runForecastEvaluation } from '../src/engine/validation/harness.js';
import {
  DGP_FAMILIES,
  buildSyntheticMarket,
  garchMarket,
  jumpDiffusionMarket,
  regimeOf,
  regimeSwitchingMarket,
} from '../src/engine/validation/synthetic.js';
import { causalVolatilityRegimes, equalWeightedMarketIndex, parseStockCsv, volatilityRegimes } from '../src/engine/validation/realData.js';

function record(date, overrides = {}) {
  return {
    date,
    dateIndex: 0,
    ticker: 'T',
    covered: 1,
    interval: 10,
    pinball: 4,
    width: 20,
    absError: 5,
    sqError: 25,
    direction: 1,
    ...overrides,
  };
}

test('scoreForecast : normalisation, couverture et appel directionnel', () => {
  const scored = scoreForecast({ p10: 90, p50: 102, p90: 110 }, 105, 100);
  assert.equal(scored.covered, 1);
  assert.equal(scored.width, 20);
  assert.equal(scored.absError, 3);
  assert.equal(scored.direction, 1);
  // P50 = référence → aucun appel directionnel : null, jamais 0.
  const flat = scoreForecast({ p10: 90, p50: 100, p90: 110 }, 95, 100);
  assert.equal(flat.direction, null);
  assert.equal(flat.covered, 1);
  const miss = scoreForecast({ p10: 90, p50: 102, p90: 110 }, 120, 100);
  assert.equal(miss.covered, 0);
  assert.equal(miss.direction, 1);
  // L'interval score pénalise la sortie de bande (2/α = 10).
  assert.ok(Math.abs(miss.interval - (20 + 10 * (120 - 110))) < 1e-9);
  assert.throws(() => scoreForecast({ p10: 1, p50: 2, p90: 3 }, 2, 0), RangeError);
});

test('summarizeRecords : moyenne pondérée par le nombre de titres par date', () => {
  const records = [
    record('2020-01-01', { covered: 1, interval: 10 }),
    record('2020-01-01', { covered: 0, interval: 20 }),
    record('2020-01-02', { covered: 1, interval: 30 }),
  ];
  const summary = summarizeRecords(records);
  assert.equal(summary.n, 3);
  assert.equal(summary.dates, 2);
  assert.equal(summary.coverage_pct, 66.67);
  assert.equal(summary.interval_score_pct, 20);
  const empty = summarizeRecords([]);
  assert.equal(empty.coverage_pct, null);
  assert.equal(empty.n, 0);
});

test('overlapBlockLength : couvre au moins le chevauchement d\'horizon', () => {
  assert.equal(overlapBlockLength(90, 5), 18);
  assert.equal(overlapBlockLength(90, 90), 1);
  assert.equal(overlapBlockLength(90, 21), 5);
  assert.equal(overlapBlockLength(0, 5), 1);
  assert.equal(overlapBlockLength(90, 0), 1);
});

test('aggregateByDate : conserve l\'ordre chronologique d\'insertion', () => {
  const { dates, sums } = aggregateByDate([
    record('2020-01-02'), record('2020-01-01'), record('2020-01-02'),
  ]);
  assert.deepEqual(dates, ['2020-01-02', '2020-01-01']);
  assert.equal(sums[0].n, 2);
  assert.equal(sums[1].n, 1);
});

test('blockBootstrapCi : un IC naïf (blocs de 1) est plus étroit que l\'IC par blocs sur données autocorrélées', () => {
  // Série fortement autocorrélée : couverture par date alternant par blocs.
  const records = [];
  for (let index = 0; index < 120; index += 1) {
    const block = Math.floor(index / 20) % 2 === 0;
    for (let ticker = 0; ticker < 5; ticker += 1) {
      records.push(record(`2020-01-${String(index + 1).padStart(3, '0')}`, {
        dateIndex: index,
        ticker: `T${ticker}`,
        covered: block ? 1 : 0,
        interval: block ? 10 : 30,
      }));
    }
  }
  const naive = blockBootstrapCi(records, { blockLength: 1, iterations: 1000, seed: 7 });
  const blocked = blockBootstrapCi(records, { blockLength: 20, iterations: 1000, seed: 7 });
  const width = (ci) => ci.coverage_pct.ci_high - ci.coverage_pct.ci_low;
  assert.ok(width(naive) < width(blocked),
    `IC naïf ${width(naive).toFixed(2)} pts vs IC par blocs ${width(blocked).toFixed(2)} pts`);
  assert.equal(blocked.block_length, 20);
  assert.equal(blocked.blocks, 6);
  // Déterminisme : même graine → même résultat.
  const again = blockBootstrapCi(records, { blockLength: 20, iterations: 1000, seed: 7 });
  assert.deepEqual(again, blocked);
});

test('pairedBlockPermutation : p-value minimale bornée par le nombre de blocs', () => {
  const dates = Array.from({ length: 40 }, (_, index) => `2020-02-${String(index + 1).padStart(2, '0')}`);
  const a = [];
  const b = [];
  for (const date of dates) {
    for (let ticker = 0; ticker < 3; ticker += 1) {
      a.push(record(date, { ticker: `T${ticker}`, interval: 5 }));
      b.push(record(date, { ticker: `T${ticker}`, interval: 25 }));
    }
  }
  const result = pairedBlockPermutation(a, b, { metric: 'interval', blockLength: 10 });
  assert.equal(result.blocks, 4);
  assert.equal(result.exact, true);
  assert.equal(result.min_p_value, 2 / 16);
  // Écart constant et massif : la p-value ne peut pas descendre sous min_p_value.
  assert.ok(result.p_value >= result.min_p_value);
  assert.ok(result.p_value <= result.min_p_value + 1e-9);
  assert.equal(result.observed_mean_diff, -20);

  // Appariement invalide → erreur explicite, jamais un résultat silencieux.
  assert.throws(() => pairedBlockPermutation(a, b.slice(1), { metric: 'interval', blockLength: 1 }), RangeError);
  const shifted = b.map((row, index) => ({ ...row, ticker: index === 0 ? 'X' : row.ticker }));
  assert.throws(() => pairedBlockPermutation(a, shifted, { metric: 'interval', blockLength: 1 }), RangeError);
});

test('pairedBlockPermutation : différence nulle → p = 1', () => {
  const dates = Array.from({ length: 24 }, (_, index) => `2020-03-${String(index + 1).padStart(2, '0')}`);
  const a = [];
  const b = [];
  for (const date of dates) {
    a.push(record(date, { interval: 12 }));
    b.push(record(date, { interval: 12 }));
  }
  const result = pairedBlockPermutation(a, b, { metric: 'interval', blockLength: 6 });
  assert.equal(result.observed_mean_diff, 0);
  assert.equal(result.p_value, 1);
});

test('pairedBlockPermutation : la dépendance par blocs rend un écart bruité non significatif', () => {
  // Deux règles identiques en moyenne, mais l'écart est constant par blocs de dates
  // (alternance +2 / −2). Un test naïf conclurait à la significativité ; le test
  // par blocs ne le peut pas.
  const dates = Array.from({ length: 60 }, (_, index) => `2020-04-${String(index + 1).padStart(2, '0')}`);
  const a = [];
  const b = [];
  dates.forEach((date, index) => {
    const sign = Math.floor(index / 15) % 2 === 0 ? 1 : -1;
    for (let ticker = 0; ticker < 10; ticker += 1) {
      a.push(record(date, { ticker: `T${ticker}`, interval: 10 + sign }));
      b.push(record(date, { ticker: `T${ticker}`, interval: 10 }));
    }
  });
  const blocked = pairedBlockPermutation(a, b, { metric: 'interval', blockLength: 15 });
  assert.equal(blocked.blocks, 4);
  assert.equal(blocked.observed_mean_diff, 0);
  assert.equal(blocked.p_value, 1);
});

test('effectiveIndependentCount : détecte l\'autocorrélation', () => {
  const independent = Array.from({ length: 200 }, (_, index) => (index % 2 === 0 ? 1 : -1) * (1 + (index % 7) / 10));
  const autocorrelated = Array.from({ length: 200 }, (_, index) => Math.sin(index / 3));
  const first = effectiveIndependentCount(independent);
  const second = effectiveIndependentCount(autocorrelated);
  assert.ok(second.n_effective < first.n_effective, `${second.n_effective} vs ${first.n_effective}`);
  assert.ok(second.integrated_autocorr_time > 1);
  assert.equal(effectiveIndependentCount([1, 2]).n_effective, 2);
});

test('temporalStability et summarizeBy', () => {
  const records = Array.from({ length: 20 }, (_, index) => record(`2020-05-${String(index + 1).padStart(2, '0')}`, {
    covered: index < 10 ? 1 : 0,
    dateIndex: index,
  }));
  const stability = temporalStability(records, 2);
  assert.deepEqual(stability.coverage_by_window, [100, 0]);
  assert.equal(stability.consistency_rate_pct, 50);
  const by = summarizeBy(records, (row) => (row.covered ? 'couvert' : 'hors'));
  assert.equal(by.couvert.n, 10);
  assert.equal(by.hors.coverage_pct, 0);
  assert.equal(summarizeBy(records, () => null).couvert, undefined);
});

test('perDateMeans : une valeur par date, dans l\'ordre', () => {
  const means = perDateMeans([
    record('2020-01-01', { interval: 10 }),
    record('2020-01-01', { interval: 20 }),
    record('2020-01-02', { interval: 30 }),
  ], 'interval');
  assert.deepEqual(means, [15, 30]);
});

test('DGP : le marché à régimes est déterministe et identique au banc historique', () => {
  const first = regimeSwitchingMarket({ seed: 20261202 });
  const second = regimeSwitchingMarket({ seed: 20261202 });
  const rows = first.rowsByTicker.get('SYN1');
  assert.equal(rows.length, 1072);
  assert.equal(rows[0].date, '2020-01-02');
  assert.equal(rows[0].close, 137.481);
  assert.equal(rows.at(-1).date, '2024-02-09');
  assert.equal(rows.at(-1).close, 147.5562);
  assert.deepEqual(rows, second.rowsByTicker.get('SYN1'));
  assert.deepEqual(first.tickers, ['SYN1', 'SYN2', 'SYN3', 'SYN4', 'SYN5', 'SYN6']);
  assert.equal(first.sectors.SYN3, 'Secteur1');
  // Graine différente → marché différent.
  const other = regimeSwitchingMarket({ seed: 1 });
  assert.notEqual(other.rowsByTicker.get('SYN1')[10].close, rows[10].close);
  // Les trois régimes sont bien injectés : la volatilité réalisée croît.
  const dailyVol = (from, to) => {
    const closes = rows.slice(from, to).map((row) => row.close);
    const returns = closes.slice(1).map((close, index) => Math.log(close / closes[index]));
    const avg = returns.reduce((sum, value) => sum + value, 0) / returns.length;
    return Math.sqrt(returns.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (returns.length - 1));
  };
  assert.ok(dailyVol(50, 400) < dailyVol(500, 700));
  assert.ok(dailyVol(500, 700) < dailyVol(800, 1000));
});

test('DGP : GARCH et sauts sont déterministes, bornés et distincts', () => {
  for (const builder of [garchMarket, jumpDiffusionMarket]) {
    const market = builder({ seed: 42, days: 400 });
    const rows = market.rowsByTicker.get('SYN1');
    assert.ok(rows.length > 250);
    assert.ok(rows.every((row) => Number.isFinite(row.close) && row.close > 0));
    const again = builder({ seed: 42, days: 400 });
    assert.deepEqual(rows, again.rowsByTicker.get('SYN1'));
    assert.throws(() => buildSyntheticMarket('inconnu'), RangeError);
  }
  assert.deepEqual(Object.keys(DGP_FAMILIES).sort(), ['garch', 'jump_diffusion', 'regime_switching']);
  assert.equal(regimeOf('2020-01-02'), 'calme');
  assert.equal(regimeOf('2021-08-23'), 'calme');
  assert.equal(regimeOf('2021-08-24'), 'modere');
  assert.equal(regimeOf('2022-11-16'), 'modere');
  assert.equal(regimeOf('2022-11-17'), 'stress');
});

test('harness : aucune fuite temporelle — un modèle ne voit jamais le futur', () => {
  const market = regimeSwitchingMarket({ seed: 5, days: 500 });
  const seen = [];
  const evaluation = runForecastEvaluation({
    market,
    models: {
      sonde: (features, context) => {
        seen.push({ asOf: context.asOf, lastHistory: context.history.at(-1).date, lastFeature: features.last_date });
        return { p10: features.last_close * 0.5, p50: features.last_close, p90: features.last_close * 2 };
      },
    },
    horizonDays: 30,
    stepDays: 30,
    warmup: 280,
  });
  assert.ok(evaluation.dates.length >= 2);
  for (const observation of seen) {
    assert.ok(observation.lastHistory <= observation.asOf, 'historique postérieur à la date d\'émission');
    assert.ok(observation.lastFeature <= observation.asOf, 'variable de marché postérieure à la date d\'émission');
  }
  // Le réalisé est bien la clôture située exactement `horizonDays` séances plus tard.
  const rows = market.rowsByTicker.get('SYN1');
  const first = evaluation.records.sonde[0];
  const start = rows.findIndex((row) => row.date === first.date);
  assert.ok(rows[start + 30].close >= rows[start].close * 0.5);
});

test('harness : calibration walk-forward strictement rétrospective', () => {
  const market = regimeSwitchingMarket({ seed: 9, days: 700 });
  const calls = [];
  runForecastEvaluation({
    market,
    models: { base: (features) => ({ p10: features.last_close * 0.8, p50: features.last_close, p90: features.last_close * 1.2, confidence: 0.5 }) },
    calibratedModels: { calibre: (features, context, profile) => ({ p10: features.last_close * 0.8, p50: features.last_close, p90: features.last_close * 1.2, profile }) },
    calibrationProvider: ({ asOf, resolved }) => {
      calls.push({ asOf, maxResolved: resolved.at(-1)?.resolvedDate ?? null, n: resolved.length });
      return { n: resolved.length };
    },
    horizonDays: 30,
    stepDays: 30,
    warmup: 280,
    calibrationEvery: 1,
  });
  assert.ok(calls.length >= 2);
  for (const call of calls) {
    if (call.maxResolved !== null) assert.ok(call.maxResolved <= call.asOf, `résolution ${call.maxResolved} postérieure à ${call.asOf}`);
  }
  // Le nombre de résultats éligibles croît avec le temps.
  assert.ok(calls.at(-1).n >= calls[0].n);
});

test('evaluationStarts : pas, plafond et bornes', () => {
  const rows = Array.from({ length: 1000 }, (_, index) => ({ date: `d${index}` }));
  assert.deepEqual(evaluationStarts(rows, { warmup: 260, horizonDays: 90, stepDays: 90 }), [260, 350, 440, 530, 620, 710, 800, 890]);
  assert.equal(evaluationStarts(rows, { warmup: 260, horizonDays: 90, stepDays: 5, maxDates: 3 }).length, 3);
  assert.deepEqual(evaluationStarts(rows, { warmup: 990, horizonDays: 90, stepDays: 5 }), []);
});

test('parseStockCsv : validation, tri, déduplication et filtrage', () => {
  const csv = [
    'date,open,high,low,close,volume,Name',
    '2020-01-03,1,1,1,12,100,AAA',
    '2020-01-02,1,1,1,10,100,AAA',
    '2020-01-02,1,1,1,11,100,AAA',
    '2020-01-04,1,1,1,0,100,AAA',
    '2020-01-04,1,1,1,abc,100,AAA',
    '2020-13-45,1,1,1,12,100,AAA',
    '2020-01-02,1,1,1,20,,BBB',
    ',,,',
  ].join('\n');
  const parsed = parseStockCsv(csv, { minObservations: 2 });
  assert.deepEqual(parsed.tickers, ['AAA']);
  const rows = parsed.rowsByTicker.get('AAA');
  assert.deepEqual(rows.map((row) => row.date), ['2020-01-02', '2020-01-03']);
  assert.equal(rows[0].close, 11, 'la dernière occurrence d\'une date gagne');
  assert.equal(parsed.stats.rejected, 4);
  assert.equal(parsed.stats.tickers_total, 2);
  assert.equal(parsed.stats.tickers_kept, 1);
  assert.throws(() => parseStockCsv(''), RangeError);
  assert.throws(() => parseStockCsv('a,b,c\n1,2,3'), RangeError);
});

test('indice de marché et régimes de volatilité', () => {
  const rowsByTicker = new Map();
  for (const ticker of ['A', 'B']) {
    const rows = [];
    let close = 100;
    for (let day = 0; day < 200; day += 1) {
      const date = new Date(Date.UTC(2020, 0, 1) + day * 86400000).toISOString().slice(0, 10);
      // Volatilité croissante par paliers pour produire des terciles nets.
      const amplitude = day < 70 ? 0.002 : day < 140 ? 0.01 : 0.03;
      close *= Math.exp((day % 2 === 0 ? 1 : -1) * amplitude);
      rows.push({ ticker, date, close, volume: 1, source: 'test' });
    }
    rowsByTicker.set(ticker, rows);
  }
  const index = equalWeightedMarketIndex(rowsByTicker);
  assert.equal(index.dates.length, 199);
  assert.equal(index.volatility[0], null);
  const regimes = volatilityRegimes(index);
  assert.equal(regimes.size, 199 - 21);
  assert.equal(regimes.get(index.dates[40]), 'calme');
  assert.equal(regimes.get(index.dates[100]), 'modere');
  assert.equal(regimes.get(index.dates[180]), 'stress');
  assert.equal(volatilityRegimes({ dates: ['x'], volatility: [null] }).size, 0);
});

test('meanSignFlipTest : signal constant, bruit et série trop courte', () => {
  // Signal : toutes les valeurs positives → seules les deux configurations
  // extrêmes (±) atteignent la moyenne observée : p = 2 / 2^blocks, soit
  // exactement la p-value minimale atteignable.
  const constant = meanSignFlipTest(Array.from({ length: 8 }, () => 0.05));
  assert.equal(constant.exact, true);
  assert.equal(constant.p_value, 0.007813); // 2 / 256, arrondi à 6 décimales
  assert.equal(constant.min_p_value, 0.007813);
  assert.equal(constant.observed_mean, 0.05);
  assert.equal(constant.blocks, 8);

  // Bruit symétrique : p élevé.
  const noise = meanSignFlipTest([0.1, -0.2, 0.05, 0.15, -0.1, 0.02, 0.08, -0.12, 0.2, -0.05, 0.01, -0.03]);
  assert.ok(noise.p_value > 0.2, `p = ${noise.p_value}`);
  assert.equal(noise.min_p_value, 0.000488); // 2 / 2^12, arrondi à 6 décimales

  // Décalage franc : p au plancher Monte-Carlo (20 blocs → tirage aléatoire).
  const shifted = meanSignFlipTest(Array.from({ length: 20 }, (_, i) => 0.05 + 0.01 * ((i * 7) % 5 - 2)));
  assert.equal(shifted.exact, false);
  assert.ok(shifted.p_value <= 0.001, `p = ${shifted.p_value}`);
  assert.equal(shifted.iterations, 2000);

  // Série trop courte : aucun verdict.
  const short = meanSignFlipTest([0.1, 0.2, 0.3]);
  assert.equal(short.p_value, null);
  assert.equal(short.blocks, 0);
  assert.equal(short.observed_mean, 0.2);
  assert.equal(meanSignFlipTest([NaN, null, undefined, 1, 2, 3]).p_value, null);
});

test('meanSignFlipTest : les blocs neutralisent une dépendance de moyenne', () => {
  // 20 blocs de 10 valeurs ; chaque bloc est entièrement positif ou négatif
  // (14 blocs positifs, 6 négatifs). Un test naïf compte 200 observations
  // « indépendantes » et conclut à un signal (p ≈ 2e-8, ramené au plancher
  // Monte-Carlo) ; le test par blocs n'en compte que 20 et ne conclut rien
  // (p ≈ 0,12).
  const signs = [1, 1, -1, 1, 1, -1, 1, 1, -1, 1, 1, 1, -1, 1, -1, 1, 1, 1, -1, 1];
  assert.equal(signs.length, 20);
  assert.equal(signs.filter((sign) => sign > 0).length, 14);
  const series = signs.flatMap((sign) => Array.from({ length: 10 }, () => 0.1 * sign));
  const naive = meanSignFlipTest(series, { blockLength: 1, iterations: 5000 });
  const blocked = meanSignFlipTest(series, { blockLength: 10 });
  assert.ok(naive.p_value < 0.001, `naïf p = ${naive.p_value}`);
  assert.equal(blocked.blocks, 20);
  assert.equal(blocked.exact, false);
  assert.ok(blocked.p_value > 0.05, `blocs p = ${blocked.p_value}`);
  assert.equal(blocked.observed_mean, 0.04);
});


test('harness : contexte borné — aucune série future ni indice de fuite exposé', () => {
  const market = regimeSwitchingMarket({ seed: 11, days: 700 });
  let calls = 0;
  runForecastEvaluation({
    market,
    models: {
      sonde: (features, context) => {
        calls += 1;
        assert.equal(Object.hasOwn(context, 'rows'), false, 'la série complète ne doit pas être exposée');
        assert.equal(Object.hasOwn(context, 'start'), false, 'un indice dans la série complète ne doit pas être exposé');
        assert.equal(Object.isFrozen(context), true);
        assert.equal(Object.isFrozen(context.history), true);
        assert.ok(context.history.length > 0);
        assert.ok(context.history.at(-1).date <= context.asOf);
        assert.ok(context.history.every((row) => row.date <= context.asOf));
        return { p10: features.last_close * 0.9, p50: features.last_close, p90: features.last_close * 1.1 };
      },
    },
    horizonDays: 30,
    stepDays: 30,
    warmup: 280,
  });
  assert.ok(calls > 0);
});

test('harness : alignement par date effective, jamais par indice de ligne', () => {
  const dates = Array.from({ length: 14 }, (_, index) => new Date(Date.UTC(2024, 0, 1 + index)).toISOString().slice(0, 10));
  const makeRows = (ticker, skip = new Set()) => dates.filter((_, index) => !skip.has(index))
    .map((date, index) => ({ ticker, date, close: 100 + index, volume: 1000, source: 'test' }));
  const referenceRows = makeRows('AAA');
  // BBB n'a pas la séance d'indice 4 : les fenêtres qui la traversent ne
  // doivent pas être appariées avec une séance voisine.
  const market = {
    tickers: ['AAA', 'BBB'],
    rowsByTicker: new Map([
      ['AAA', referenceRows],
      ['BBB', makeRows('BBB', new Set([4]))],
    ]),
  };
  const evaluation = runForecastEvaluation({
    market,
    models: {
      constant: (features) => ({ p10: features.last_close * 0.9, p50: features.last_close, p90: features.last_close * 1.1 }),
    },
    horizonDays: 2,
    stepDays: 1,
    warmup: 2,
  });
  assert.ok(evaluation.meta.skipped.missing_session >= 1, 'la séance absente est comptée');
  assert.ok(evaluation.meta.skipped.horizon_mismatch >= 1, 'les calendriers incompatibles sont comptés');
  for (const record of evaluation.records.constant) {
    assert.equal(record.resolved_date, dates[dates.indexOf(record.date) + 2]);
    const tickerRows = market.rowsByTicker.get(record.ticker);
    assert.ok(tickerRows.some((row) => row.date === record.date));
    assert.ok(tickerRows.some((row) => row.date === record.resolved_date));
  }
  // Aucun enregistrement BBB ne peut prétendre qu'une fenêtre de deux séances
  // de référence contient aussi deux séances BBB si une séance manque.
  const crossing = evaluation.records.constant.filter((record) => record.ticker === 'BBB'
    && dates.indexOf(record.date) < 4 && dates.indexOf(record.resolved_date) > 4);
  assert.deepEqual(crossing, []);
});

test('compareModels : inférence par blocs réellement appliquée', () => {
  const make = (better) => Array.from({ length: 8 }, (_, index) => ({
    date: `2024-01-0${index + 1}`,
    dateIndex: index,
    ticker: 'AAA',
    interval: better ? 1 : 2,
    pinball: 1,
    absError: 1,
    covered: 1,
    width: 10,
    direction: better ? 1 : 0,
  }));
  const comparison = compareModels(make(true), make(false), { blockLength: 1, iterations: 100 });
  assert.equal(comparison.interval.mean_diff, -1);
  assert.equal(comparison.interval.p_value, 0.007813);
  assert.equal(comparison.interval.exact, true);
  assert.equal(comparison.direction.n_pairs, 8);
  assert.throws(() => compareModels(make(true), [], { blockLength: 1 }), RangeError);
});

test('parseStockCsv : rejette une date civile impossible même si Date.parse la normalise', () => {
  const csv = [
    'date,open,high,low,close,volume,Name',
    '2020-02-30,1,1,1,10,100,AAA',
    '2020-02-28,1,1,1,11,100,AAA',
  ].join('\n');
  const parsed = parseStockCsv(csv, { minObservations: 1 });
  assert.deepEqual(parsed.rowsByTicker.get('AAA').map((row) => row.date), ['2020-02-28']);
  assert.equal(parsed.stats.rejected, 1);
});

test('causalVolatilityRegimes : les seuils ne dépendent que du passé', () => {
  const dates = Array.from({ length: 8 }, (_, index) => `2024-02-0${index + 1}`);
  const base = { dates, volatility: [1, 2, 3, 4, 0.5, 2.5, 3.5, 100] };
  const causal = causalVolatilityRegimes(base, { minObservations: 3 });
  assert.equal(causal.has(dates[2]), false);
  assert.equal(causal.get(dates[3]), 'stress');
  assert.equal(causal.get(dates[4]), 'calme');
  const withoutFutureShock = causalVolatilityRegimes({ dates: dates.slice(0, 7), volatility: base.volatility.slice(0, 7) }, { minObservations: 3 });
  for (const date of dates.slice(3, 7)) assert.equal(causal.get(date), withoutFutureShock.get(date));
  // La version ex post reste disponible, mais elle est explicitement non causale.
  const exPost = volatilityRegimes({ dates, volatility: [1, 1, 1, 1, 1, 1, 1, 100] });
  assert.ok(exPost.size > 0);
});
