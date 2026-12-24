import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMarketFeatures } from '../src/engine/forecasting.js';
import { projectForecast } from '../src/engine/pipeline/forecast.js';
import { MIN_REPLAYS_FOR_CALIBRATION, WALK_FORWARD_VERSION } from '../src/engine/walkForward.js';
import { freshDb } from './helpers/market-fixture.js';

const NOW = new Date('2026-12-17T20:00:00Z');
const DAY = 86_400_000;

/** Replays whose bands are twice too wide: a correction must narrow them. */
function addReplays(db, ticker, count) {
  const insert = db.prepare(`INSERT INTO model_replay_forecasts (id, run_id, model_version, ticker, horizon, issued_at, target_date, reference_price, p10, p50, p90,
    confidence, outcome_price, outcome_date, resolved_at, direction_correct, in_band, created) VALUES (?, 'run', ?, ?, '3M', ?, ?, 100, 80, 100, 120, 0.5, ?, ?, ?, 1, 1, 'x')`);
  for (let i = 0; i < count; i += 1) {
    const issued = new Date(NOW.getTime() - (100 + i * 3) * DAY).toISOString(); const resolved = new Date(NOW.getTime() - (10 + i * 3) * DAY).toISOString();
    insert.run(`${ticker}_${i}`, WALK_FORWARD_VERSION, ticker, issued, resolved.slice(0, 10), 100 + ((i % 9) - 4) * 2, resolved.slice(0, 10), resolved);
  }
}

function forecast(db, ticker) {
  const bars = Array.from({ length: 260 }, (_, i) => ({ ticker, date: new Date(NOW.getTime() - (260 - i) * DAY).toISOString().slice(0, 10), close: 100 + Math.sin(i) * 2, source: 'test:fixture',
    close_verified_at: NOW.toISOString(), close_verification: 'test' }));
  const marketFeatures = buildMarketFeatures(bars, { now: NOW, ticker, lookback: 260 });
  const { projection, calibration } = projectForecast(db, { ticker, horizon: '3M', horizonDays: 90, now: NOW, timezone: 'Europe/Paris', regime: 'neutre' }, { marketFeatures }, { compositeScore: 0, signalCoverage: 0, lessonPenalty: 0 });
  return { width: projection.p90 - projection.p10, median: projection.p50, scope: calibration.scope, scale: calibration.intervals.interval_scale };
}

test('Every number of replays of a stock leads to a correction, as long as all stocks together have enough', () => {
  const uncorrected = freshDb(); const plain = forecast(uncorrected, 'AAA.PA'); uncorrected.close();
  assert.equal(plain.scale, 1);
  for (const own of [0, 19, 20, 35, MIN_REPLAYS_FOR_CALIBRATION - 1, MIN_REPLAYS_FOR_CALIBRATION, 80]) {
    const db = freshDb();
    addReplays(db, 'AAA.PA', own); addReplays(db, 'BBB.PA', 60);
    const result = forecast(db, 'AAA.PA');
    assert.match(result.scope, /walk_forward_universe$/, `${own} replays`);
    assert.ok(result.scale < 1 && result.width < plain.width, `${own} replays: the band is narrowed`);
    db.close();
  }
});

test('With too few replays in all, nothing is corrected', () => {
  const db = freshDb();
  addReplays(db, 'AAA.PA', 25); addReplays(db, 'BBB.PA', 24);
  assert.equal(forecast(db, 'AAA.PA').scale, 1);
  db.close();
});

/** Forecasts published each day for three months ahead, all resolved far above their median: a rise that they all share. */
function addPublished(db, ticker, count) {
  const row = { ticker, horizon: '3M', status: 'resolved', regime: 'neutre', reference_price: 100, p10: 90, p50: 100, p90: 110, expected_return_pct: 0, confidence: 0.5, drivers_json: '[]', invalidation_json: '[]', sources_json: '[]',  source: 'model:test', outcome_price: 125, direction_correct: 1, in_band: 0, brier: 0.25, error_pct: 25, outcome_quote_source: 'test:fixture', outcome_quote_verification: 'test', schema_version: 1 };
  const columns = db.prepare('PRAGMA table_info(forecasts)').all();
  for (let i = 0; i < count; i += 1) {
    const day = (back) => new Date(NOW.getTime() - (back + i) * DAY).toISOString(); const target = day(5).slice(0, 10); const at = `${target}T19:00:00.000Z`;
    const values = { ...row, id: `fc_${ticker}_${i}`, issued_at: day(95), target_date: target, outcome_quote_date: target, outcome_quote_verified_at: at, resolved_at: at, created: at, updated: at };
    const full = Object.fromEntries(columns.filter((c) => c.name in values || (c.notnull && c.dflt_value === null)).map((c) => [c.name, values[c.name] ?? '{}']));
    db.prepare(`INSERT INTO forecasts (${Object.keys(full).join(', ')}) VALUES (${Object.keys(full).map(() => '?').join(', ')})`).run(...Object.values(full));
  }
}

test('Forecasts of one stock that overlap move neither the median nor the band of the next one', () => {
  const db = freshDb();
  db.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, source, created, updated) VALUES ('c', 'AAA.PA', 'A', 'x', 'FR', 'EUR', 'test', 'x', 'x')").run();
  addReplays(db, 'BBB.PA', 60);
  const before = forecast(db, 'AAA.PA');
  addPublished(db, 'AAA.PA', 40);
  const after = forecast(db, 'AAA.PA');
  assert.match(after.scope, /^ticker_horizon\+/, 'they are read, for the confidence');
  assert.deepEqual([after.median, after.width], [before.median, before.width]);
  db.close();
});

test('The median is not shifted by the past error of the replays either', () => {
  const plain = freshDb(); const reference = forecast(plain, 'AAA.PA').median; plain.close();
  const db = freshDb();
  addReplays(db, 'BBB.PA', 60);
  db.exec('UPDATE model_replay_forecasts SET outcome_price = outcome_price + 12');
  assert.equal(forecast(db, 'AAA.PA').median, reference);
  db.close();
});
