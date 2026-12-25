import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalize,
  stableId,
  seededRandom,
  sha256,
} from '../src/engine/discovery/canonical.js';
import {
  normalizeBars,
  forwardLabels,
  coverageReport,
  availableAt,
  panelSummary,
} from '../src/engine/discovery/data.js';
import {
  createStandardFeatureRegistry,
  buildFeatureDataset,
  computeSymbolFeatures,
  profileFeature,
} from '../src/engine/discovery/features.js';
import { makeBars } from './helpers/discovery-fixtures.js';

test('canonical : clés triées, nombres non finis refusés, graines reproductibles', () => {
  assert.equal(canonicalize({ b: 1, a: [2, 3] }), '{"a":[2,3],"b":1}');
  assert.equal(canonicalize({ a: -0 }), '{"a":0}');
  assert.throws(() => canonicalize({ x: NaN }), /non-finite/);
  assert.throws(() => canonicalize({ x: undefined }), /undefined/);
  const left = Array.from({ length: 5 }, () => seededRandom('same')());
  const right = Array.from({ length: 5 }, () => seededRandom('same')());
  assert.deepEqual(left, right);
  assert.equal(stableId('x', { a: 1 }), stableId('x', { a: 1 }));
  assert.notEqual(stableId('x', { a: 1 }), stableId('x', { a: 2 }));
  assert.equal(sha256('abc').length, 64);
});

test('normalisation : doublons déterministes, dates civiles et qualité rapportée', () => {
  const bars = [
    { symbol: 'AAA', date: '2024-02-29', close: 10, volume: 100 },
    { symbol: 'AAA', date: '2024-02-29', close: 11, volume: 100 },
    { symbol: 'AAA', date: '2023-02-29', close: 12 },
    { symbol: 'BBB', date: '2024-02-28', close: -1 },
    { symbol: 'BBB', date: '2024-02-27', close: 9, high: 8, low: 10 },
  ];
  const result = normalizeBars(bars, { source: 'test', duplicatePolicy: 'last' });
  assert.equal(result.bars.length, 1);
  assert.equal(result.bars[0].close, 11);
  assert.equal(result.quality.duplicate_rows, 1);
  assert.equal(result.quality.rejected_rows, 3);
  assert.equal(result.quality.status, 'warnings');
  assert.equal(result.datasetId, normalizeBars(bars, { source: 'test', duplicatePolicy: 'last' }).datasetId);
  assert.throws(() => normalizeBars(bars, { duplicatePolicy: 'error' }), /[Dd]uplicate/);
});

test('étiquettes forward alignées sur la barre d’émission, sans valeur terminale inventée', () => {
  const bars = [
    { symbol: 'AAA', date: '2024-01-01', close: 100 },
    { symbol: 'AAA', date: '2024-01-02', close: 110 },
    { symbol: 'AAA', date: '2024-01-03', close: 99 },
    { symbol: 'AAA', date: '2024-01-04', close: 121 },
  ];
  const labels = forwardLabels(bars, [1, 2]);
  assert.equal(labels.get(0).h1.end_index, 1);
  assert.ok(Math.abs(labels.get(0).h2.value - Math.log(99 / 100)) < 1e-12);
  assert.equal(labels.get(2).h2, null);
  assert.equal(labels.get(3).h1, null);
  assert.equal(labels.get(2).h1.direction, 1);
});

test('étiquettes forward avec délai d’exécution : la cible exclut le mouvement non captable', () => {
  const bars = [
    { symbol: 'AAA', date: '2024-01-01', close: 100 },
    { symbol: 'AAA', date: '2024-01-02', close: 110 },
    { symbol: 'AAA', date: '2024-01-03', close: 99 },
    { symbol: 'AAA', date: '2024-01-04', close: 121 },
  ];
  const labels = forwardLabels(bars, [1, 2], { executionLag: 1 });
  assert.equal(labels.get(0).h1.entry_index, 1);
  assert.equal(labels.get(0).h1.end_index, 2);
  assert.equal(labels.get(0).h1.execution_lag, 1);
  assert.ok(Math.abs(labels.get(0).h1.value - Math.log(99 / 110)) < 1e-12);
  assert.ok(Math.abs(labels.get(0).h2.value - Math.log(121 / 110)) < 1e-12);
  assert.equal(labels.get(2).h1, null, 'la barre terminale ne doit pas inventer une entrée/sortie');
  assert.throws(() => forwardLabels(bars, [1], { executionLag: -1 }), /executionLag/);
  assert.throws(() => forwardLabels(bars, [1], { executionLag: 0.5 }), /executionLag/);
});

test('couverture et disponibilité temporelle', () => {
  const bars = [
    { symbol: 'AAA', date: '2024-01-01', close: 10, available_at: '2024-01-02T00:00:00Z' },
    { symbol: 'AAA', date: '2024-01-03', close: 11 },
    { symbol: 'BBB', date: '2024-01-02', close: 20 },
  ];
  const coverage = coverageReport(bars);
  assert.equal(coverage.symbols.AAA.missing_dates, 1);
  assert.deepEqual(coverage.symbols.AAA.missing_examples, ['2024-01-02']);
  assert.equal(availableAt(bars, '2024-01-01T12:00:00Z').length, 2);
  assert.deepEqual(panelSummary(bars), { bars: 3, symbols: 2, start_date: '2024-01-01', end_date: '2024-01-03', mean_bars_per_symbol: 1.5 });
});

test('registre standard : définitions versionnées, scellées et sans doublon', () => {
  const registry = createStandardFeatureRegistry();
  assert.ok(registry.list().length >= 90);
  assert.equal(new Set(registry.list().map((item) => item.id)).size, registry.list().length);
  assert.ok(registry.list().every((item) => item.version === '1.0.0' && item.lookback >= 1));
  assert.throws(() => registry.register({}), /sealed/);
  assert.equal(registry.manifest().length, registry.list().length);
});

test('No feature reads the future: cutting it changes no value, for every feature of the registry', () => {
  const registry = createStandardFeatureRegistry(); const known = new Set();
  for (const seed of [11, 12]) {
    // As in real life: sessions without a volume, and a stock that stands still for a while.
    const bars = makeBars({ symbols: ['AAA'], days: 420, seed }).map((bar, i) => (i === 50 || i === 135 ? { ...bar, volume: null } : bar));
    for (let i = 300; i < 312; i += 1) bars[i] = { ...bars[i], open: bars[299].close, high: bars[299].close, low: bars[299].close, close: bars[299].close, volume: 0 };
    const full = computeSymbolFeatures(bars, registry).series;
    for (const t of [140, 280, 306, 380]) {
      const cut = computeSymbolFeatures(bars.slice(0, t + 1), registry).series;
      for (const { id, name } of registry.list()) {
        const [a, b] = [full[id][t], cut[id][t]]; if (a !== null) known.add(id);
        assert.ok(a === null || b === null ? a === b : Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a)), `${name} reads the future at session ${t}: ${a}, ${b} without it`);
      }
    }
  }
  assert.deepEqual(registry.list().filter(({ id }) => !known.has(id)).map(({ name }) => name), [], 'each feature had a value to compare');
});

test('matrice de variables : les cibles portent le délai d’exécution configuré', () => {
  const bars = [
    { symbol: 'AAA', date: '2024-01-01', close: 100 },
    { symbol: 'AAA', date: '2024-01-02', close: 110 },
    { symbol: 'AAA', date: '2024-01-03', close: 99 },
    { symbol: 'AAA', date: '2024-01-04', close: 121 },
  ];
  const dataset = buildFeatureDataset(bars, { horizons: [1], executionLag: 1 });
  const first = dataset.rows.find((row) => row.date === '2024-01-01');
  assert.equal(dataset.executionLag, 1);
  assert.equal(buildFeatureDataset(bars, { horizons: [1] }).executionLag, 1, 'le défaut doit suivre runBacktest');
  assert.equal(first.labels.h1.entry_index, 1);
  assert.ok(Math.abs(first.labels.h1.value - Math.log(99 / 110)) < 1e-12);
  assert.throws(() => buildFeatureDataset(bars, { executionLag: -1 }), /executionLag/);
});

test('matrice de variables : cross-section par date et profil de couverture', () => {
  const bars = makeBars({ symbols: ['AAA', 'BBB', 'CCC', 'DDD'], days: 90, seed: 3 });
  const registry = createStandardFeatureRegistry({ windows: [5], momentumWindows: [5] });
  const sourceId = registry.findByName('momentum_5')[0].id;
  const dataset = buildFeatureDataset(bars, {
    registry,
    horizons: [1],
    crossSectional: [{ source: sourceId, transform: 'rank' }],
  });
  assert.equal(dataset.rows.length, bars.length);
  assert.equal(dataset.dates.length, 90);
  const derived = dataset.derivedFeatures.find((item) => item.transform === 'rank');
  const byDate = new Map();
  for (const row of dataset.rows) {
    if (!Number.isFinite(row.features[derived.id])) continue;
    if (!byDate.has(row.date)) byDate.set(row.date, []);
    byDate.get(row.date).push(row.features[derived.id]);
  }
  for (const values of byDate.values()) {
    if (values.length < 2) continue;
    assert.ok(Math.min(...values) >= 0 && Math.max(...values) <= 1);
  }
  const profile = profileFeature(dataset, sourceId);
  assert.ok(profile.coverage > 0.9);
  assert.equal(profile.constant, false);
});
