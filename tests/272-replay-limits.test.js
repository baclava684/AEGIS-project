import test from 'node:test';
import assert from 'node:assert/strict';
import { BREAK_LOG_RETURN, WALK_FORWARD_VERSION, latestValidation, replayCalibrationRows, replaySeries, summarizeReplay } from '../src/engine/walkForward.js';
import { mulberry32 } from '../src/engine/statistics.js';
import { freshDb } from './helpers/market-fixture.js';

/**
 * The replay of the forecasts on the past. Worked out apart in Python on 43 real stocks and three terms: the 3,864 replays gave the same dates, prices, exclusions and measures.
 * Here are its exact limits.
 */
const DAY = 86_400_000;
const day = (n) => new Date(Date.parse('2024-01-01T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
/** One price a day, week-ends included, so that the dates can be counted by hand. */
const daily = (count, { jump = () => 1, seed = 5 } = {}) => { const next = mulberry32(seed); let close = 100; return Array.from({ length: count }, (_, i) => { close *= jump(i) * (1 + (next() - 0.5) * 0.01); return { date: day(i), close, source: 'fixture:x' }; }); };
const issued = (rows) => rows.map((r) => r.issued_at.slice(0, 10));

test('Dates: the first forecast after 260 sessions, one every 21, and the first price from the term on', () => {
  const bars = daily(260 + 21 * 2 + 90);
  const rows = replaySeries(bars, { ticker: 'A.PA' });
  assert.deepEqual(issued(rows), [day(259), day(280), day(301)]);
  assert.deepEqual(rows.map((r) => [r.target_date, r.outcome_date, r.outcome_price, r.reference_price]), [259, 280, 301].map((i) => [day(i + 90), day(i + 90), bars[i + 90].close, bars[i].close]));
  assert.equal(replaySeries(bars.slice(0, -1), { ticker: 'A.PA' }).length, 2, 'a term that is not reached gives nothing');
  assert.equal(replaySeries(daily(259 + 90), { ticker: 'A.PA' }).length, 0);
  assert.deepEqual(issued(replaySeries(bars, { ticker: 'A.PA', horizon: '1M', stepSessions: 50 })), [day(259), day(309), day(359)]);
  assert.deepEqual(replaySeries([...bars].reverse(), { ticker: 'A.PA' }), rows, 'the order of the prices does not matter');
  assert.throws(() => replaySeries(bars, { ticker: 'A.PA', horizon: '2M' }), /Unknown horizon/);
});

test('A stock that was not quoted at the term: seven days are waited for, not eight', () => {
  const bars = daily(400); const without = (from, to) => bars.filter((_, i) => i < from || i > to);
  // The first term is day 349. The next forecasts count the sessions that are left.
  assert.equal(replaySeries(without(349, 355), { ticker: 'A.PA' })[0].outcome_date, day(356));
  assert.deepEqual(issued(replaySeries(without(349, 356), { ticker: 'A.PA' })), [day(280), day(301)], 'the first one is left out, the others stay');
});

test('A price multiplied by more than 2.5 in a day excludes the forecasts that use it, before and after', () => {
  const count = 260 + 21 * 20 + 90; const jumpAt = (at, by) => ({ jump: (i) => (i === at ? by : 1) });
  const all = replaySeries(daily(count), { ticker: 'A.PA' }); assert.deepEqual([all.length, all.excluded_breaks], [21, 0]);
  for (const by of [100, 0.01]) {
    const rows = replaySeries(daily(count, jumpAt(400, by)), { ticker: 'A.PA' });
    // Left out: the outcome on day 400 or later (i + 90 >= 400) while the first price used comes before (i - 259 < 400).
    const kept = Array.from({ length: 21 }, (_, k) => 259 + 21 * k).filter((i) => i + 90 < 400 || i - 259 >= 400);
    assert.deepEqual([issued(rows), rows.excluded_breaks], [kept.map(day), 21 - kept.length]);
  }
  assert.ok(Math.abs(BREAK_LOG_RETURN - 0.9162907318741551) < 1e-15);
  const exact = daily(400); exact.forEach((bar, i) => { bar.close = i < 300 ? 10 + (i % 2) : 25 + (i % 2); });
  exact[299].close = 10; exact[300].close = 25;
  assert.equal(replaySeries(exact, { ticker: 'A.PA' }).excluded_breaks, 0, 'exactly 2.5 is not a break');
  exact[300].close = 25.01; assert.ok(replaySeries(exact, { ticker: 'A.PA' }).excluded_breaks > 0);
});

test('Measures of the replay, by hand', () => {
  const row = (outcome_price, o = {}) => ({ reference_price: 100, p10: 90, p50: 102, p90: 115, confidence: 0.6, issued_at: '2026-01-05T17:45:00.000Z', resolved_at: '2026-04-06T17:45:00.000Z', outcome_price, direction_correct: outcome_price >= 100 ? 1 : 0, in_band: outcome_price >= 90 && outcome_price <= 115 ? 1 : 0, ...o });
  // 80 is under the band, 90 and 115 are in it, 120 is above.
  const s = summarizeReplay([row(80), row(90), row(115), row(120)], { now: new Date('2026-06-01T00:00:00Z') });
  assert.deepEqual([s.n, s.coverage_p10_p90, s.below_p10, s.above_p90, s.hit_rate], [4, 0.5, 0.25, 0.25, 0.5]);
  assert.deepEqual([s.brier, s.brier_reference, s.brier_skill_score], [0.26, 0.25, -0.04]);
  // Gaps with 102: 22, 12, 13, 18. Losses: (9 + 11 + 3.5), (0 + 6 + 2.5), (2.5 + 6.5 + 0), (3 + 9 + 4.5).
  assert.deepEqual([s.mae_pct, s.pinball_mean], [16.25, Number(((23.5 + 8.5 + 9 + 16.5) / 4 / 3 / 100).toFixed(5))]);
  assert.equal(summarizeReplay([row(110), row(105)]).brier_skill_score, null, 'nothing to compare with when every direction was right');
});

test('Rows of the calibration: four years, an even share of 1,500, older ones only when there are few', (t) => {
  const now = new Date('2026-12-04T20:00:00Z');
  const base = (count, spacingDays) => {
    const db = freshDb(); t.after(() => db.close()); db.exec('BEGIN');
    const add = db.prepare(`INSERT INTO model_replay_forecasts (id, run_id, model_version, ticker, horizon, issued_at, target_date, reference_price, p10, p50, p90, confidence, outcome_price, outcome_date, resolved_at, direction_correct, in_band, created)
      VALUES (?, 'r', ?, 'A.PA', '3M', 'x', 'x', 100, 90, 100, 110, 0.5, ?, 'x', ?, 1, 1, 'x')`);
    // Number 0 is the most recent one.
    for (let i = 0; i < count; i += 1) add.run(`f${i}`, WALK_FORWARD_VERSION, i + 1, new Date(now.getTime() - DAY - i * spacingDays * DAY).toISOString());
    db.exec('COMMIT'); return replayCalibrationRows(db, { now }).map((r) => r.outcome_price - 1);
  };
  // 3,000 in three years, then a thousand older ones: every second one of the 3,000, oldest first.
  const many = base(4500, 0.4); const recent = Math.ceil((365 * 4) / 0.4);
  assert.equal(many.length, 1500); assert.ok(many[0] < recent && many[0] > recent - 5, 'nothing older than four years'); assert.ok(many.at(-1) <= 3);
  assert.ok(many.every((n, i) => i === 0 || [2, 3].includes(many[i - 1] - n)), 'an even share: about one in 2.4');
  const few = base(1600, 5); assert.deepEqual([few.length, few[0], few.at(-1)], [1500, 1499, 0], 'eight years are used when there are not enough');
  assert.deepEqual(base(10, 1), [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
});

test('A skill is only shown from the limit of the decisions on', (t) => {
  const db = freshDb(); t.after(() => db.close());
  assert.equal(latestValidation(db), null);
  const seen = (skill, i) => { db.prepare("INSERT INTO model_validation_runs (id, model_version, horizon, created, tickers, n, brier_skill_score, details_json) VALUES (?, 'x', '3M', ?, 1, 1, ?, '{\"a\":1}')").run(`v${i}`, day(i), skill); const v = latestValidation(db); assert.deepEqual([v.id, v.details, 'details_json' in v], [`v${i}`, { a: 1 }, false]); return v.skill_demonstrated; };
  assert.deepEqual([0.02, 0.01, 0.0099, -0.1, null].map(seen), [true, true, false, false, false]);
});
