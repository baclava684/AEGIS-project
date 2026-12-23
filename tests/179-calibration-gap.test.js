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
  return { width: projection.p90 - projection.p10, scope: calibration.scope, scale: calibration.intervals.interval_scale };
}

test('Every number of replays of a stock leads to a correction, as long as all stocks together have enough', () => {
  const uncorrected = freshDb(); const plain = forecast(uncorrected, 'AAA.PA'); uncorrected.close();
  assert.equal(plain.scale, 1);
  for (const own of [0, 19, 20, 35, MIN_REPLAYS_FOR_CALIBRATION - 1, MIN_REPLAYS_FOR_CALIBRATION, 80]) {
    const db = freshDb();
    addReplays(db, 'AAA.PA', own); addReplays(db, 'BBB.PA', 60);
    const result = forecast(db, 'AAA.PA');
    assert.match(result.scope, own >= MIN_REPLAYS_FOR_CALIBRATION ? /walk_forward_ticker$/ : /walk_forward_universe$/, `${own} replays`);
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
