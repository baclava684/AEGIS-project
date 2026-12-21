import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';
import { buildCrossSectionalFeatureMatrix, buildMarketFeatureMatrix, validateDailyBars, alignPointInTimeEvents } from '../src/engine/research/featureCatalog.js';
import { describeExpression, evaluateExpression, expressionId, generateExpressionCandidates } from '../src/engine/research/expressions.js';
import { benjaminiHochberg, benjaminiYekutieli, deflatedSharpeRatio, probabilityOfBacktestOverfitting } from '../src/engine/research/statistics.js';
import { deduplicateConfigurations, iterateGrid, searchSpaceSize, successiveHalving } from '../src/engine/research/search.js';
import { tpeInspiredSuggestions } from '../src/engine/research/tpe.js';
import { buildForwardReturnSamples, evaluateFactorWalkForward, evaluateLockedOutOfSample } from '../src/engine/research/validation.js';
import { QuantResearchEngine, runAlphaDiscovery } from '../src/engine/research/engine.js';
import { createAppContext } from '../src/app.js';
import { isTradingDay } from '../src/engine/exchangeCalendar.js';
import { createHttpServer } from '../src/server.js';

function makeBars(count = 900, { start = '2020-01-01', seed = 12345 } = {}) {
  let close = 100;
  let priorReturn = 0.0002;
  let state = seed >>> 0;
  const bars = [];
  for (let i = 0; i < count; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const noise = (state / 4294967296 - 0.5) * 0.0025;
    const dailyReturn = 0.00005 + 0.22 * priorReturn + noise;
    close *= Math.exp(dailyReturn);
    priorReturn = dailyReturn;
    const date = new Date(Date.parse(`${start}T00:00:00Z`) + i * 86400000).toISOString().slice(0, 10);
    const volume = 100000 + (i % 47) * 725 + (state % 5000);
    bars.push({
      ticker: 'TEST.PA', date, open: close * (1 - noise / 2), high: close * 1.006, low: close * 0.994,
      close, volume, source: 'test:synthetic-market',
    });
  }
  return bars;
}

function tempDir(prefix = 'meridien-research-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('research.features : qualité, dates de cutoff, formules OHLCV et NaN avant warm-up', () => {
  const bars = makeBars(300);
  bars.push({ ...bars.at(-1), date: '2030-01-01', close: 1e9 });
  bars.push({ date: 'invalid-date', close: 100, source: 'bad' });
  bars.push({ date: '2020-10-24', close: -1, source: 'bad' });
  const validated = validateDailyBars(bars, { asOf: '2020-10-25' });
  assert.equal(validated.bars.length, 299);
  assert.equal(validated.data_cutoff, '2020-10-25');
  assert.equal(validated.quality.excluded_after_cutoff, 2);
  assert.equal(validated.quality.excluded_invalid_date, 1);
  assert.equal(validated.quality.excluded_invalid_close, 1);

  const matrix = buildMarketFeatureMatrix(bars, { asOf: '2020-10-25', windows: [5, 20, 63] });
  assert.ok(Number.isNaN(matrix.features.return_1d[0]));
  assert.ok(Number.isNaN(matrix.features.momentum_5d[4]));
  assert.ok(Number.isFinite(matrix.features.momentum_5d[5]));
  assert.ok(Number.isFinite(matrix.features.volatility_20d[25]));
  assert.ok(Number.isFinite(matrix.features.rsi_14d[15]));
  assert.equal(matrix.definitions.momentum_5d.mathematical_definition, 'm_t(5) = C_t / C_(t-5) - 1');
  assert.equal(matrix.definitions.range_pct_1d.point_in_time_safe, true);
  assert.match(matrix.definitions.range_pct_1d.mathematical_definition, /proxy OHLC et non spread coté/);
  assert.match(matrix.dataset_version, /^sha256:[a-f0-9]{64}$/);
});

test('research.features : attestation requise et champs manquants restent manquants', () => {
  const rows = [
    { date: '2024-01-01', close: 10, source: 'provider', close_verified_at: '2024-01-02T12:00:00Z', close_verification: 'signed-source' },
    { date: '2024-01-02', close: 11, source: 'provider' },
    { date: '2024-01-03', close: 12, source: 'provider', close_verified_at: '2099-01-01T00:00:00Z', close_verification: 'future' },
  ];
  const result = validateDailyBars(rows, { asOf: '2024-01-03', requireVerified: true });
  assert.equal(result.bars.length, 1);
  assert.equal(result.quality.excluded_unverified, 2);
  const matrix = buildMarketFeatureMatrix([
    { date: '2024-01-01', close: 10, source: 'x' },
    { date: '2024-01-02', close: 11, source: 'x' },
    { date: '2024-01-03', close: 12, source: 'x' },
  ], { asOf: '2024-01-03', windows: [2] });
  assert.ok(Number.isNaN(matrix.features.volume_zscore_2d[2]));
  assert.ok(Number.isNaN(matrix.features.dollar_turnover_1d[2]));
});

test('research.features : cross-section et événements point-in-time conservateurs', () => {
  const a = makeBars(40, { seed: 1 }).map((bar) => ({ ...bar, ticker: 'A.PA' }));
  const b = makeBars(40, { seed: 2 }).map((bar) => ({ ...bar, ticker: 'B.PA', close: bar.close * 1.2 }));
  const panel = buildCrossSectionalFeatureMatrix({ 'A.PA': a, 'B.PA': b }, { window: 5 });
  assert.equal(panel.status, 'ok');
  assert.equal(panel.tickers.length, 2);
  assert.ok(Number.isFinite(panel.by_ticker['A.PA'].features.cross_sectional_relative_return_1d[10]));
  assert.ok(Number.isFinite(panel.by_ticker['A.PA'].features.cross_sectional_return_rank[10]));
  assert.equal(panel.by_ticker['A.PA'].definitions.cross_sectional_peer_correlation.point_in_time_safe, true);

  const aligned = alignPointInTimeEvents(
    [{ date: '2024-01-01' }, { date: '2024-01-02' }, { date: '2024-01-10' }],
    [{ date_publication: '2024-01-01', eps: 4.2, source: 'filing' }],
    { values: [{ name: 'fundamental_eps', valueField: 'eps' }], maxStalenessDays: 30, sourceLabel: 'earnings' },
  );
  assert.ok(Number.isNaN(aligned.features.fundamental_eps[0]), 'publication date-only exclue le jour même');
  assert.equal(aligned.features.fundamental_eps[1], 4.2);
  assert.equal(aligned.status, 'publication_date_only_not_vintage_safe');
  assert.equal(aligned.definitions.fundamental_eps.point_in_time_safe, false);
});

test('research.expressions : DSL fermé, canonicalisation, interactions et évaluation sans fuite', () => {
  const features = {
    a: Float64Array.from([1, 2, 3, 4, 5, 6]),
    b: Float64Array.from([2, 2, 2, 2, 2, 2]),
  };
  const expression = { op: 'safe_div', left: { type: 'feature', name: 'a' }, right: { type: 'feature', name: 'b' } };
  assert.equal(expressionId(expression), expressionId({ op: 'safe_div', left: expression.left, right: expression.right }));
  assert.deepEqual(Array.from(evaluateExpression(expression, features)), [0.5, 1, 1.5, 2, 2.5, 3]);
  const z = evaluateExpression({ op: 'rolling_zscore', arg: { type: 'feature', name: 'a' }, window: 3 }, features);
  assert.ok(Number.isNaN(z[1]));
  assert.ok(Number.isFinite(z[2]));
  const lag = evaluateExpression({ op: 'lag', arg: { type: 'feature', name: 'a' }, window: 2 }, features);
  assert.ok(Number.isNaN(lag[1]));
  assert.equal(lag[2], 1);
  assert.throws(() => evaluateExpression({ op: 'constructor', arg: { type: 'feature', name: 'a' } }, features), /Opérateur interdit/);
  assert.throws(() => evaluateExpression({ type: 'feature', name: 'missing' }, features), /Feature introuvable/);
  const described = describeExpression({ op: 'mul', left: expression.left, right: expression.right }, {
    a: { source_data: ['quotes_daily.close'], lookback_observations: 2, point_in_time_safe: true },
    b: { source_data: ['quotes_daily.volume'], lookback_observations: 3, point_in_time_safe: true },
  });
  assert.deepEqual(described.input_features, ['a', 'b']);
  assert.deepEqual(described.source_data, ['quotes_daily.close', 'quotes_daily.volume']);
  assert.equal(described.lookback_observations, 3);

  const candidates = [...generateExpressionCandidates(['a', 'b', 'c', 'd'], { limit: 30, seed: 7 })];
  const repeat = [...generateExpressionCandidates(['a', 'b', 'c', 'd'], { limit: 30, seed: 7 })];
  assert.deepEqual(candidates.map((item) => item.id), repeat.map((item) => item.id));
  assert.equal(candidates.length, 30);
  assert.ok(candidates.some((item) => item.family === 'interaction'));
});

test('research.statistics : FDR, Deflated Sharpe et PBO renvoient des diagnostics bornés', () => {
  const pValues = [{ id: 'a', p_value: 0.001 }, { id: 'b', p_value: 0.02 }, { id: 'c', p_value: 0.2 }, { id: 'missing', p_value: null }];
  const bh = benjaminiHochberg(pValues);
  const by = benjaminiYekutieli(pValues);
  assert.ok(bh[0].q_value <= by[0].q_value);
  assert.equal(by[3].q_value, null, 'p-value absent ne devient pas p=0');
  assert.ok(by[0].q_value <= by[1].q_value);

  const strong = Array.from({ length: 200 }, (_, i) => 0.0002 + (i % 2 ? 0.001 : -0.001));
  const dsrOne = deflatedSharpeRatio(strong, { trials: 1 });
  const dsrMany = deflatedSharpeRatio(strong, { trials: 10000 });
  assert.ok(dsrOne.probability > dsrMany.probability);
  assert.ok(dsrMany.probability >= 0 && dsrMany.probability <= 1);
  assert.equal(dsrMany.trials, 10000);

  const matrix = Array.from({ length: 8 }, (_, candidate) => Array.from({ length: 120 }, (_, i) => {
    const noise = ((i * 37 + candidate * 71) % 101) / 10000 - 0.005;
    return (candidate === 0 ? 0.001 : candidate * 0.00002) + noise;
  }));
  const pbo = probabilityOfBacktestOverfitting(matrix, { partitions: 6 });
  assert.equal(pbo.splits, 20);
  assert.ok(pbo.pbo >= 0 && pbo.pbo <= 1);
});

test('research.search : grille lazy, déduplication, random/evolution-compatible successive halving', () => {
  const dimensions = { window: [5, 10, 20], regularization: [0, 0.1], horizon: [1, 5] };
  assert.equal(searchSpaceSize(dimensions), '12');
  assert.equal([...iterateGrid(dimensions, { limit: 5 })].length, 5);
  assert.equal([...iterateGrid(dimensions)].length, 12);
  const deduped = deduplicateConfigurations([
    { window: 10, alpha: 0.4 }, { window: 10, alpha: 0.4 }, { window: 20, alpha: 0.9 },
  ]);
  assert.equal(deduped.accepted.length, 2);
  assert.equal(deduped.rejected.length, 1);
  const calls = [];
  const result = successiveHalving(
    [{ id: 'a', score: 4 }, { id: 'b', score: 3 }, { id: 'c', score: 2 }, { id: 'd', score: 1 }],
    (candidate, budget) => { calls.push([candidate.id, budget.stage]); return { value: candidate.score * budget.budget, rank_score: candidate.score }; },
    { budgets: [0.25, 0.5, 1], eta: 2, scoreFn: (item) => item.rank_score },
  );
  assert.deepEqual(result.stages.map((stage) => stage.evaluated), [4, 2, 1]);
  assert.equal(calls.length, 7);
  assert.equal(result.unique_candidates, 4);
  const observations = [
    { configuration: { window: 10, penalty: 0.1 }, score: 4 },
    { configuration: { window: 10, penalty: 0.1 }, score: 3.5 },
    { configuration: { window: 5, penalty: 1 }, score: -2 },
    { configuration: { window: 20, penalty: 1 }, score: -1 },
    { configuration: { window: 5, penalty: 0.1 }, score: 0 },
  ];
  const tpe = [...tpeInspiredSuggestions(observations, { window: [5, 10, 20, 40], penalty: [0.01, 0.1, 1] }, { count: 4, seed: 11 })];
  assert.equal(tpe.length, 4);
  assert.equal(new Set(tpe.map((candidate) => candidate.id)).size, 4);
  assert.ok(tpe.every((candidate) => !observations.some((item) => JSON.stringify(item.configuration) === JSON.stringify(candidate.configuration))));
});

test('research.validation : les barres désordonnées, dates dupliquées ou dates civiles invalides sont rejetées', () => {
  const ascending = [
    { date: '2024-01-02', close: 100 },
    { date: '2024-01-03', close: 101 },
    { date: '2024-01-04', close: 102 },
  ];
  const samples = buildForwardReturnSamples(ascending, 1);
  assert.deepEqual(samples.map((sample) => [sample.date, sample.label_end_date]), [
    ['2024-01-02', '2024-01-03'],
    ['2024-01-03', '2024-01-04'],
  ]);
  assert.throws(() => buildForwardReturnSamples([...ascending].reverse(), 1), /non chronologique/);
  assert.throws(() => buildForwardReturnSamples([ascending[0], ascending[0], ascending[2]], 1), /date dupliquée/);
  assert.throws(() => buildForwardReturnSamples([
    ascending[0], { date: '2024-02-30', close: 101 }, ascending[2],
  ], 1), /Date de barre invalide/);
});

test('research.validation : walk-forward chronologique purgé, holdout séparé et coûts', () => {
  const bars = makeBars(900);
  const matrix = buildMarketFeatureMatrix(bars, { asOf: bars.at(-1).date, windows: [5, 10, 20, 63, 126] });
  const result = evaluateFactorWalkForward({
    bars: matrix.bars, featureValues: matrix.features.return_1d,
    contextFeatures: matrix.features, horizon: 5, costsBps: 10, minSamples: 60, folds: 4,
  });
  assert.equal(result.status, 'evaluated');
  assert.equal(result.split.purged_labels, true);
  assert.equal(result.development.folds.length, 4);
  assert.ok(result.split.locked_start_date > result.development.date_end);
  assert.ok(result.development.metrics.n > 0);
  assert.ok(result.development.metrics.net_mean_return <= result.development.metrics.gross_mean_return);

  const locked = evaluateLockedOutOfSample({
    bars: matrix.bars, featureValues: matrix.features.return_1d,
    contextFeatures: matrix.features, horizon: 5, costsBps: 10, minSamples: 60,
  });
  assert.equal(locked.status, 'evaluated');
  assert.equal(locked.cost_sensitivity['5x'].costs_bps, 50);
  assert.ok(locked.cost_sensitivity['1x'].net_mean_return >= locked.cost_sensitivity['5x'].net_mean_return);
  assert.equal(locked.return_series.length, locked.return_dates.length);
});

test('research.engine : découverte déterministe, limites multi-fidélité et décision jamais auto-promue', () => {
  const bars = makeBars(900);
  const result = runAlphaDiscovery({
    bars, ticker: 'TEST.PA', asOf: bars.at(-1).date,
    horizon: 5, candidateLimit: 64, windows: [5, 10, 20, 63, 126], seed: 41,
  });
  assert.equal(result.status, 'completed');
  assert.equal(result.candidates_generated, 64);
  assert.equal(result.search.stages[0].evaluated, 64);
  assert.ok(result.search.stages[0].promoted < 64);
  assert.ok(result.candidates.some((candidate) => candidate.family === 'interaction'));
  assert.ok(result.candidates.every((candidate) => !['promoted_to_production', 'deployed'].includes(candidate.decision)));
  assert.equal(result.statistical_protection.fdr_method, 'Benjamini–Yekutieli');
  assert.ok(result.search_space_estimate.grammar_candidates_approximate.length > 8);
  assert.match(result.dataset_version, /^sha256:/);

  const repeat = runAlphaDiscovery({
    bars, ticker: 'TEST.PA', asOf: bars.at(-1).date,
    horizon: 5, candidateLimit: 64, windows: [5, 10, 20, 63, 126], seed: 41,
  });
  assert.deepEqual(result.candidates.map((item) => item.candidate_id), repeat.candidates.map((item) => item.candidate_id));
  assert.equal(result.decision, repeat.decision);
});

test('research.registry : enregistre les candidats positifs/négatifs, les features et les échecs', () => {
  const tmp = tempDir();
  const db = openDatabase(path.join(tmp, 'research.db'));
  try {
    migrateUp(db);
    seedDatabase(db);
    const bars = makeBars(10_001, { start: '1990-01-01' });
    const insert = db.prepare(`
      INSERT INTO quotes_daily (id, ticker, date, open, high, low, close, volume, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);
    for (const bar of bars) insert.run(
      `q_${bar.date}`, 'AIR.PA', bar.date, bar.open, bar.high, bar.low, bar.close, bar.volume,
      'market:synthetic-fixture', '2026-12-03T00:00:00Z', '2026-12-03T00:00:00Z',
    );
    const research = new QuantResearchEngine({ db, now: () => new Date('2026-12-03T12:00:00Z') });
    const result = research.run({
      ticker: 'AIR.PA', horizon: 5, candidateLimit: 1, seed: 19, asOf: '2026-12-03',
      allowUnverified: true, actor: 'test:research',
    });
    assert.equal(result.status, 'completed');
    assert.equal(result.verification.mode, 'non_demo_unverified_exploratory');
    assert.equal(result.verification.source_rows_loaded, 10_000);
    assert.equal(result.data_cutoff, bars.at(-1).date, 'la limite de lecture garde les observations les plus récentes');
    assert.ok(result.candidates.length > 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM research_experiments').get().n, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM research_candidate_results WHERE experiment_id = ?').get(result.experiment_id).n, result.candidates.length);
    assert.ok(db.prepare('SELECT COUNT(*) AS n FROM research_feature_catalog').get().n > 0);
    assert.ok(db.prepare('SELECT COUNT(*) AS n FROM research_feature_evaluations WHERE experiment_id = ?').get(result.experiment_id).n > 0);
    const loaded = research.getExperiment(result.experiment_id, { candidateLimit: 5 });
    assert.equal(loaded.experiment.final_decision, result.decision);
    assert.equal(loaded.experiment.feature_definitions.return_1d.mathematical_definition, 'r_t = C_t / C_(t-1) - 1');
    assert.ok(loaded.candidates[0].definition.feature_definition.mathematical_definition);
    assert.equal(loaded.candidates.length, 1);
    assert.equal(loaded.candidate_pagination.total, result.candidates.length);
    assert.ok(research.listFeatures({ limit: 10 }).pagination.total > 0);
    assert.equal(research.listExperiments({ ticker: 'AIR.PA' }).pagination.total, 1);

    assert.throws(() => research.run({ ticker: 'AIR.PA', windows: [1], candidateLimit: 1, allowUnverified: true }), /windows/);
    const failed = research.listExperiments({ status: 'failed', limit: 10 });
    assert.equal(failed.pagination.total, 1);
    assert.match(failed.experiments[0].error_message, /windows/);
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('research API : registre privé, écriture admin-only et validation de budget', async () => {
  const tmp = tempDir('meridien-research-api-');
  const ctx = await createAppContext({
    startScheduler: false, silentLogs: true, skipBootstrapSync: true, skipRecovery: true, skipSeed: true,
    configOverrides: {
      dbPath: path.join(tmp, 'api.db'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backups'),
      enableLiveFetch: false, enableLlm: false, enableScheduler: false, enableResearchAutoRun: true,
    },
  });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (url, options = {}) => fetch(`${base}${url}`, options);
  try {
    assert.equal((await call('/api/v1/admin/research/experiments')).status, 401);
    const reader = ctx.security.createApiKey({ name: 'read-only-research-test', scopes: ['read:data'] });
    assert.equal((await call('/api/v1/admin/research/experiments', { headers: { Authorization: `Bearer ${reader.key}` } })).status, 403);
    const admin = ctx.security.createApiKey({ name: 'research-admin-test', scopes: ['admin:jobs'] });
    const adminHeader = { Authorization: `Bearer ${admin.key}` };
    const listing = await call('/api/v1/admin/research/experiments', { headers: adminHeader });
    assert.equal(listing.status, 200);
    assert.equal((await listing.json()).pagination.total, 0);
    const researchSpec = ctx.scheduler.specs.find((spec) => spec.name === 'research_discovery');
    assert.ok(researchSpec);
    assert.deepEqual(researchSpec.schedule, { weeklyAt: { weekday: 0, at: '22:00' } });
    const scheduledResearch = await ctx.scheduler.runJob('research_discovery');
    assert.equal(scheduledResearch.status, 'ok');
    assert.equal(scheduledResearch.details.reason, 'no_watchlist_tickers');

    const createdAt = new Date().toISOString();
    ctx.db.prepare(`
      INSERT INTO companies (id, ticker, name, sector, country, currency, source, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run('research_scheduler_company', 'AIR.PA', 'Research scheduler fixture', 'Industrials', 'FR', 'EUR', 'fixture:attested-market', createdAt, createdAt);
    const insertQuote = ctx.db.prepare(`
      INSERT INTO quotes_daily (
        id, ticker, date, open, high, low, close, volume, source, schema_version,
        created, updated, close_verified_at, close_verification
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
    `);
    let calendarDay = 0;
    const insertNextWeekdayQuote = (sequence) => {
      let date;
      let weekday;
      do {
        date = new Date(Date.UTC(2021, 0, 4 + calendarDay)).toISOString().slice(0, 10);
        calendarDay += 1;
        weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
        // Séances Euronext Paris seulement : un jour férié n'a pas de clôture attestable (TD-018).
      } while (weekday === 0 || weekday === 6 || !isTradingDay('PA', date));
      const close = 100 * Math.exp(sequence * 0.0001 + Math.sin(sequence / 8) * 0.02);
      insertQuote.run(
        `research_quote_${sequence}`, 'AIR.PA', date,
        close * 0.999, close * 1.01, close * 0.99, close, 1000 + sequence,
        'fixture:attested-market', createdAt, createdAt, `${date}T23:00:00.000Z`, 'verified test fixture',
      );
    };
    for (let sequence = 0; sequence < 300; sequence += 1) insertNextWeekdayQuote(sequence);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM quotes_daily WHERE ticker = ?').get('AIR.PA').n, 300);
    const insufficientHistoryRun = await ctx.scheduler.runJob('research_discovery');
    assert.equal(insufficientHistoryRun.status, 'degraded');
    assert.equal(insufficientHistoryRun.details.status, 'skipped_insufficient_verified_history');
    assert.equal(insufficientHistoryRun.details.verified_observations, 300);

    insertNextWeekdayQuote(300);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM quotes_daily WHERE ticker = ?').get('AIR.PA').n, 301);
    const discoveryRun = await ctx.scheduler.runJob('research_discovery');
    assert.equal(discoveryRun.status, 'ok');
    assert.equal(discoveryRun.details.ticker, 'AIR.PA');
    assert.equal(discoveryRun.details.candidate_count, 128);
    const persistedScheduledExperiment = ctx.db.prepare(
      'SELECT status, requested_by, final_decision FROM research_experiments WHERE id = ?',
    ).get(discoveryRun.details.experiment_id);
    assert.equal(persistedScheduledExperiment.status, 'completed');
    assert.equal(persistedScheduledExperiment.requested_by, 'scheduler:research_discovery');
    assert.ok(persistedScheduledExperiment.final_decision);

    const unauthenticatedRun = await call('/api/v1/admin/research/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticker: 'AIR.PA' }),
    });
    assert.equal(unauthenticatedRun.status, 401);
    const overBudget = await call('/api/v1/admin/research/run', {
      method: 'POST', headers: { ...adminHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticker: 'AIR.PA', candidate_limit: 251 }),
    });
    assert.equal(overBudget.status, 400);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
