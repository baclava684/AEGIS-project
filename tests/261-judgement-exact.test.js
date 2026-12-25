import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { computeCalibrationScorecard, resolveForecast } from '../src/engine/learning.js';
import { reliabilityBins, summarizeBinaryCalibration } from '../src/engine/calibration.js';

/** The figures expected here were worked out apart, in Python, from the definitions of the measures and not from the code of AEGIS. */
function database(t) {
  const db = openDatabase(':memory:'); t.after(() => db.close());
  migrateUp(db);
  db.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated) VALUES ('c1', 'AIR.PA', 'Airbus', 'T', 'FR', 'EUR', 1, 'fixture:test', 'x', 'x')").run();
  return db;
}
let count = 0;
/** One forecast, then its judgement on the attested close of its last day. `attested: false`: a price typed by hand. */
async function judge(db, { horizon = '1M', day = '2026-12-14', at = 'T18:45', reference = 100, p10 = 90, p50, p90 = 110, confidence = 0.6, outcome, drivers = [], model = {}, attested = true }) {
  count += 1;
  const id = `f${count}`;
  const issued = new Date(Date.parse(`${day}T17:45:00Z`) - 30 * 864e5).toISOString();
  db.prepare(`INSERT INTO forecasts (id, ticker, issued_at, horizon, target_date, reference_price, p10, p50, p90, expected_return_pct, confidence, scenarios_json, drivers_json, invalidation_json,
    epistemic_json, sources_json, model_json, status, source, created, updated) VALUES (?, 'AIR.PA', ?, ?, ?, ?, ?, ?, ?, 0, ?, '[]', ?, '[]', '{}', '[]', ?, 'open', 'pipeline:test', ?, ?)`)
    .run(id, issued, horizon, day, reference, p10, p50, p90, confidence, JSON.stringify(drivers), JSON.stringify(model), issued, issued);
  db.prepare(`INSERT INTO recommendations (id, ticker, forecast_id, action, conviction, thesis, arguments_json, risks_json, potential_json, sector_comparison_json, invalidation_level, review_date,
    data_sources_json, source, created, updated) VALUES (?, 'AIR.PA', ?, 'surveiller', 0.5, 't', '[]', '[]', '{}', '{}', 'x', ?, '[]', 'x', 'x', 'x')`).run(`r${id}`, id, day);
  const proof = attested ? { quoteDate: day, quoteSource: 'live:quotes_primary', quoteVerifiedAt: `${day}T18:00:00.000Z`, quoteVerification: 'Checked after the close.' } : {};
  const result = await resolveForecast(db, null, id, outcome, { resolvedAt: `${day}${at}:00.000Z`, ...proof });
  return { id, ...result, recommendation: { ...db.prepare('SELECT status, outcome FROM recommendations WHERE forecast_id = ?').get(id) }, stored: { ...db.prepare('SELECT status, error_pct, direction_correct, in_band, brier FROM forecasts WHERE id = ?').get(id) } };
}

test('One forecast: gap, direction, band and Brier, at every edge', async (t) => {
  const db = database(t);
  const seen = async (p50, outcome) => { const { stored: s, lesson } = await judge(db, { p50, outcome }); return [s.error_pct, s.direction_correct, s.in_band, s.brier, lesson?.error_type ?? null]; };
  assert.deepEqual(await seen(102, 104), [1.96, 1, 1, 0.16, null]);
  assert.deepEqual(await seen(102, 90), [-11.76, 0, 1, 0.36, 'direction_fausse'], 'the edge belongs to the band');
  assert.deepEqual(await seen(98, 110), [12.24, 0, 1, 0.36, 'direction_fausse']);
  assert.deepEqual(await seen(98, 88), [-10.2, 1, 0, 0.16, 'amplitude_hors_cible']);
  assert.deepEqual(await seen(102, 112), [9.8, 1, 0, 0.16, null]);
  assert.deepEqual(await seen(100, 110), [10, 1, 1, 0.16, null], 'ten percent is not more than ten percent');
  assert.deepEqual(await seen(102, 100), [-1.96, 1, 1, 0.16, null], 'a price that has not moved has not fallen');
  assert.deepEqual(await seen(98, 100), [2.04, 0, 1, 0.36, 'direction_fausse']);
  assert.deepEqual([(await seen(100, 101))[1], (await seen(100, 99))[1], (await seen(98, 99))[1]], [1, 0, 1]);
});

test('The recommendation and the lesson say what happened, and an unattested price teaches nothing', async (t) => {
  const db = database(t);
  const right = await judge(db, { p50: 102, outcome: 104 });
  assert.deepEqual(right.recommendation, { status: 'tenue', outcome: 'Attested close 104 vs P50 102 (error 1.96%, Brier 0.16)' });
  const wrong = await judge(db, { p50: 102, outcome: 90, drivers: [{ layer: 'macro', direction: 0.8, weight: 0.3 }], model: { signal_alpha: 0.02 } });
  assert.deepEqual(wrong.recommendation, { status: 'invalidée', outcome: 'Attested close 90 vs P50 102 (error -11.76%, Brier 0.36)' });
  const { id, ...lesson } = wrong.lesson;
  assert.match(id, /^lesson_2026-12-14_air\.pa_[0-9a-f]{12}$/);
  assert.deepEqual([lesson.date, lesson.responsible_layer, lesson.error_type, lesson.error_pct], ['2026-12-14', 'macro', 'direction_fausse', -11.76]);
  assert.match(lesson.description, /-11\.76% gap on AIR\.PA \(actual .*90.* vs P50 .*102.*, direction wrong\)\. What misled it most: .*, a layer that pointed up\.$/);
  assert.match(lesson.policy_change, /^Closer monitoring of layer/);
  const down = await judge(db, { p50: 98, outcome: 110, drivers: [{ layer: 'macro', direction: -0.8, weight: 0.3 }], model: { signal_alpha: -0.02 } });
  assert.match(down.lesson.description, /a layer that pointed down\.$/);
  const far = await judge(db, { p50: 98, outcome: 85 });
  assert.match(far.lesson.description, /direction correct\)\. No part of the forecast pointed the wrong way/);
  assert.equal(far.lesson.policy_change, 'No layer of information to correct.');
  const typed = await judge(db, { p50: 102, outcome: 80, attested: false });
  assert.deepEqual([typed.outcome_verified, typed.brier, typed.lesson, typed.recommendation.outcome], [false, null, null, 'Unverified supplied price 80 vs P50 102 (error -21.57%; excluded from calibration)']);

  const again = await resolveForecast(db, null, right.id, 50, {});
  assert.deepEqual([again.already_resolved, again.outcome_price, again.requested_outcome_price, again.direction_correct, again.in_band, again.brier, again.vault_queued], [true, 104, 50, true, true, 0.16, false]);
  assert.deepEqual([(await resolveForecast(db, null, typed.id, 50, {})).brier, (await resolveForecast(db, null, wrong.id, 50, {})).direction_correct], [null, false]);
});

test('What cannot be judged is refused', async (t) => {
  const db = database(t);
  await assert.rejects(resolveForecast(db, null, 'none', 100), { statusCode: 404 });
  const { id } = await judge(db, { p50: 102, outcome: 104 });
  db.prepare("UPDATE forecasts SET status = 'open' WHERE id = ?").run(id);
  for (const resolvedAt of ['not a date', '2999-01-01T00:00:00Z']) await assert.rejects(resolveForecast(db, null, id, 100, { resolvedAt }), { statusCode: 400 });
  const proof = { resolvedAt: '2026-12-14T18:45:00.000Z', quoteDate: '2026-12-11', quoteSource: 'live:quotes_primary', quoteVerifiedAt: '2026-12-14T18:00:00.000Z', quoteVerification: 'Checked.' };
  await assert.rejects(resolveForecast(db, null, id, 100, proof), { statusCode: 400 }, 'the close of another day');
  assert.equal(db.prepare('SELECT status FROM forecasts WHERE id = ?').get(id).status, 'open');
});

const FORECASTS = [
  ['1M', '2026-12-14', 100, 90, 102, 110, 0.61, 104, { macro: 0.5, technical: 0.4 }],
  ['1M', '2026-12-11', 100, 90, 102, 110, 0.7, 90, { macro: 0.8, technical: -0.6, insider: 0.2 }],
  ['1M', '2026-12-04', 100, 90, 98, 110, 0.55, 110, { macro: -0.3, technical: 0.7 }],
  ['1M', '2026-11-27', 50, 46, 49, 53, 0.65, 44, { macro: -0.9, technical: -0.2, insider: -0.4 }],
  ['3M', '2026-11-20', 200, 180, 205, 230, 0.8, 231, { macro: 0.6, technical: 0.5 }],
  ['3M', '2026-11-13', 200, 180, 196, 225, 0.58, 199, { macro: -0.4, technical: 0.1, insider: 0.3 }],
  ['3M', '2026-11-06', 80, 70, 82, 95, 0.9, 69.5, { macro: 1, technical: 0.9 }],
  ['3M', '2026-10-30', 80, 70, 82, 95, 0.52, 95, { macro: 0.2, technical: 0.3, insider: 0.5 }],
  ['6M', '2026-09-16', 10, 8, 10.5, 13, 0.62, 12.3, { macro: 0.35, technical: 0.25 }, 'T18:50'],
  ['6M', '2026-09-16', 10, 8, 9.7, 13, 0.51, 9.1, { macro: -0.15, technical: 0.45 }],
  ['6M', '2026-06-18', 25, 20, 26, 33, 0.75, 24, { macro: 0.65 }, 'T18:50'],
  ['6M', '2026-06-18', 25, 20, 26, 33, 0.45, 27.5, { macro: 0.55 }],
  ['1A', '2025-12-15', 40, 30, 44, 60, 0.35, 41, { insider: 0.75 }, 'T18:50'],
  ['1A', '2025-12-15', 40, 30, 38, 60, 0.68, 31, { insider: -0.85 }],
];
const NOW = new Date('2026-12-15T18:50:00Z');

test('Scorecard of fourteen forecasts: the figures worked out apart', async (t) => {
  const db = database(t);
  for (const [horizon, day, reference, p10, p50, p90, confidence, outcome, layers, at] of FORECASTS) {
    await judge(db, { horizon, day, at, reference, p10, p50, p90, confidence, outcome, drivers: Object.entries(layers).map(([layer, direction]) => ({ layer, direction })) });
  }
  const card = await computeCalibrationScorecard(db, null, { now: NOW });
  const pick = (object, names) => Object.fromEntries(names.map((name) => [name, object[name]]));
  assert.deepEqual(pick(card, ['n_resolved', 'n_verified', 'n_unverified', 'n_open', 'n_brier_scored', 'n_direction_scored', 'n_log_loss_scored']),
    { n_resolved: 14, n_verified: 14, n_unverified: 0, n_open: 0, n_brier_scored: 14, n_direction_scored: 14, n_log_loss_scored: 14 });
  const expected = { hit_rate: 71.43, brier_mean: 0.2927, brier_target_ok: false, log_loss_mean: 0.816, brier_skill_score: -0.434405, expected_calibration_error: 0.196429, maximum_calibration_error: 0.65,
    base_rate: 0.714286, mean_probability: 0.619286, coverage_p10_p90: 78.57, coverage_target_ok: true, directional_bias: 0.0056 };
  assert.deepEqual(pick(card, Object.keys(expected)), expected);
  assert.deepEqual(card.calibration_curve.map((bucket) => bucket.n), [0, 1, 5, 6, 2]);
  const { note: _note, ...interval } = card.interval_metrics;
  assert.deepEqual(interval, { n: 14, pinball_p10: 1.942, pinball_p50: 5.192, pinball_p90: 2.267, mean_interval_score_pct: 42.0893, mean_width_pct: 38.4286, coverage_pct: 78.57, coverage_target_ok: true });
  const brief = Object.entries(card.coverage_by_horizon).map(([horizon, h]) => [horizon, h.n, h.coverage_pct, h.hit_rate]);
  assert.deepEqual(brief, [['1A', 2, 100, 100], ['1M', 4, 75, 50], ['3M', 4, 50, 75], ['6M', 4, 100, 75]]);
  assert.deepEqual(['1M', '3M', '6M'].map((horizon) => card.coverage_by_horizon[horizon].brier), [0.2668, 0.3142, 0.3124]);
  assert.deepEqual(card.layer_performance, [
    { layer: 'insider', n_signals: 6, weighted_strength: 3, accuracy: 0.8333, shrunk_accuracy: 0.7, status: 'échantillon_insuffisant' },
    { layer: 'technical', n_signals: 10, weighted_strength: 4.4, accuracy: 0.6705, shrunk_accuracy: 0.6172, status: 'observé' },
    { layer: 'macro', n_signals: 12, weighted_strength: 6.4, accuracy: 0.5703, shrunk_accuracy: 0.5536, status: 'observé' },
  ]);
  // One forecast of each pair was judged exactly 90, 180 and 365 days before, the other five minutes earlier.
  assert.deepEqual(card.windows, { '3M': { n: 9, hit_rate: 66.67, brier: 0.2743, log_loss: 0.7922 }, '6M': { n: 11, hit_rate: 63.64, brier: 0.2974, log_loss: 0.8354 }, '12M': { n: 13, hit_rate: 69.23, brier: 0.3074, log_loss: 0.8491 } });
});

test('Calibration error: a probability on the edge of a bin is counted, once, in the bin that begins there', () => {
  for (const bins of [3, 5, 10, 20]) for (let percent = 0; percent <= 100; percent += 1) {
    const probability = percent / 100;
    const { expected_calibration_error: ece, maximum_calibration_error: mce, reliability } = summarizeBinaryCalibration([{ probability, outcome: 1 }], { bins });
    assert.deepEqual([ece, mce, reliability.reduce((sum, bucket) => sum + bucket.n, 0)], [Number((1 - probability).toFixed(6)), Number((1 - probability).toFixed(6)), 1], `${probability} in ${bins} bins`);
  }
  assert.deepEqual(reliabilityBins([{ probability: 0.6, outcome: 1 }]).map((bucket) => [bucket.lower, bucket.upper, bucket.n]), [[0, 0.2, 0], [0.2, 0.4, 0], [0.4, 0.6, 0], [0.6, 0.8, 1], [0.8, 1, 0]]);
  // Weights 3 and 1 in the same bin: predicted 0.65, observed 0.75, a gap of 0.1. Alone in its bin with a weight of 4: 0.9 against 0.
  const { expected_calibration_error: ece, maximum_calibration_error: mce } = summarizeBinaryCalibration([{ probability: 0.6, outcome: 1, weight: 3 }, { probability: 0.8 - 1e-9, outcome: 0, weight: 1 }, { probability: 0.9, outcome: 0, weight: 4 }]);
  assert.deepEqual([ece, mce], [0.5, 0.9]);
});

test('The targets include their edges: 73 and 87 % of the prices in the band; a Brier under 0.22, not equal to it', async (t) => {
  const db = database(t);
  await judge(db, { p50: 102, outcome: 104 });
  const columns = db.prepare("SELECT name FROM pragma_table_info('forecasts')").all().map((column) => column.name);
  db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 99)
    INSERT INTO forecasts (${columns.join(', ')}) SELECT ${columns.map((name) => (name === 'id' ? "'copy' || n.i" : `f.${name}`)).join(', ')} FROM forecasts f, n`);
  const card = (inside, brier) => {
    db.prepare("UPDATE forecasts SET brier = ?, in_band = rowid IN (SELECT rowid FROM forecasts ORDER BY rowid LIMIT ?), updated = ? WHERE status = 'resolved'").run(brier, inside, `${inside}-${brier}`);
    return computeCalibrationScorecard(db, null, { now: NOW });
  };
  const coverage = [];
  for (const inside of [72, 73, 87, 88]) { const c = await card(inside, 0.1); coverage.push([c.coverage_p10_p90, c.coverage_target_ok, c.interval_metrics.coverage_target_ok]); }
  assert.deepEqual(coverage, [[72, false, false], [73, true, true], [87, true, true], [88, false, false]]);
  assert.deepEqual([(await card(80, 0.2199)).brier_target_ok, (await card(80, 0.22)).brier_target_ok], [true, false]);
});

test('Three weeks: an alert only when each is worse than the one before', async (t) => {
  const db = database(t);
  const ids = [];
  for (const day of ['2026-12-04', '2026-12-07', '2026-12-11', '2026-12-14']) ids.push((await judge(db, { day, p50: 102, outcome: 104 })).id);
  // The weeks of 30 November, 7 and 14 December: the two middle ones share a week.
  const alert = async (...briers) => { ids.forEach((id, i) => db.prepare('UPDATE forecasts SET brier = ?, updated = ? WHERE id = ?').run(briers[i], briers.join(), id)); return (await computeCalibrationScorecard(db, null, { now: NOW })).brier_alert_3w; };
  assert.deepEqual([await alert(0.1, 0.1, 0.3, 0.3), await alert(0.2, 0.1, 0.3, 0.3), await alert(0.1, 0.2, 0.2, 0.2), await alert(0.3, 0.2, 0.2, 0.1), await alert(0.1, 0.2, 0.2, null)], [true, false, false, false, false]);
});

test('The note of the scorecard says the same figures', async (t) => {
  const db = database(t);
  const notes = [];
  const vault = { upsertNote: async (note) => { notes.push(note); } };
  await computeCalibrationScorecard(db, vault, { now: NOW });
  assert.deepEqual([notes[0].status, /Mean Brier: \*\*Missing data\*\*/.test(notes[0].autoBody), /no usable signal/.test(notes[0].autoBody)], ['incomplet', true, true]);
  for (const day of ['2026-12-04', '2026-12-07', '2026-12-14']) await judge(db, { day, p50: 102, outcome: 104, drivers: [{ layer: 'macro', direction: 0.5 }] });
  await judge(db, { day: '2026-12-11', p50: 102, outcome: 95, attested: false });
  await computeCalibrationScorecard(db, vault, { now: NOW });
  const body = notes[1].autoBody;
  assert.equal(notes[1].status, 'ok');
  for (const part of ['Resolved forecasts: **4** (open: 0) · Attested outcomes retained: **3** · Excluded for lack of reliable provenance: **1**', 'Correct direction: **100%** (3 observations)', 'Mean Brier: **0.16** (3 observations)',
    '[0.60–0.80] predicted 0.60 / observed 1.00 (3)', '100.0 % (n<10)', 'not triggered or insufficient data']) assert.ok(body.includes(part), `${part}\n${body}`);
  db.exec("UPDATE forecasts SET updated = 'y', brier = CASE target_date WHEN '2026-12-04' THEN 0.1 WHEN '2026-12-07' THEN 0.2 ELSE 0.3 END WHERE brier IS NOT NULL");
  await computeCalibrationScorecard(db, vault, { now: NOW });
  assert.deepEqual([notes[2].status, /ACTIVE — MANDATORY REVIEW/.test(notes[2].autoBody)], ['alert', true]);
});
