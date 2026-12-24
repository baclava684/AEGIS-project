import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveForecast } from '../src/engine/learning.js';
import { partAtFault } from '../src/engine/partAtFault.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

const layers = (...list) => JSON.stringify(list.map(([layer, direction, weight]) => ({ layer, direction, weight })));
const model = (parts) => JSON.stringify({ information_shrinkage: 1, signal_alpha: 0, trend_alpha: 0, mean_reversion: 0, volatility_drag: 0, location_bias_applied: 0, ...parts });
const fault = (drivers, parts, price) => partAtFault({ reference_price: 100, drivers_json: drivers, model_json: parts ? model(parts) : null }, price);

test('A layer that was right is never blamed', () => {
  // Met with real prices: every layer pointed up, the price rose, and the median had been pulled down by the correction.
  const up = layers(['dividendes', 0.047, 0.18], ['macro', 0.66, 0.25]);
  assert.deepEqual(fault(up, { signal_alpha: 0.004, trend_alpha: 0.014, location_bias_applied: -0.05, volatility_drag: 0.017 }, 103), { key: 'median_correction', direction: null });
  assert.deepEqual(fault(up, { signal_alpha: 0.004, trend_alpha: 0.014, volatility_drag: 0.017 }, 103), { key: 'volatility_allowance', direction: null });
  assert.deepEqual(fault(up, { signal_alpha: 0.004, trend_alpha: 0.014 }, 130), { key: 'no_part', direction: null }, 'right way, too small');
  assert.deepEqual(fault(up, null, 130), { key: 'no_part', direction: null });
});

test('The part that pulled the median most the wrong way is named', () => {
  const mixed = layers(['macro', -0.5, 0.2], ['actualites', -0.9, 0.05], ['dividendes', 0.4, 0.3]);
  assert.deepEqual(fault(mixed, { signal_alpha: -0.03, trend_alpha: -0.01 }, 110), { key: 'macro', direction: -0.5 }, 'the layer with the most weight among the wrong ones');
  assert.deepEqual(fault(mixed, { signal_alpha: -0.01, trend_alpha: -0.03 }, 110), { key: 'price_trend', direction: null });
  assert.deepEqual(fault(mixed, { signal_alpha: 0.03, trend_alpha: 0.02, volatility_drag: 0.005 }, 90), { key: 'dividendes', direction: 0.4 }, 'and downwards');
  assert.deepEqual(fault(mixed, null, 110), { key: 'macro', direction: -0.5 }, 'a forecast of the first versions has no details');
});

test('The lesson says it in words, with readable prices', async () => {
  const db = freshDb();
  addCompany(db, 'AIR.PA');
  const columns = db.prepare('PRAGMA table_info(forecasts)').all();
  const at = '2026-03-16T19:00:00.000Z';
  const row = { id: 'fc', ticker: 'AIR.PA', issued_at: '2025-12-15T18:00:00.000Z', horizon: '3M', target_date: '2026-03-16', status: 'open', reference_price: 189.4199981689453, p10: 160, p50: 179.51, p90: 200, expected_return_pct: -5.2, confidence: 0.5,
    drivers_json: layers(['dividendes', 0.047, 0.18]), model_json: model({ location_bias_applied: -0.05 }), sources_json: '[]', invalidation_json: '[]', source: 'model:test', regime: 'neutre' };
  const full = Object.fromEntries(columns.filter((c) => c.name in row || (c.notnull && c.dflt_value === null)).map((c) => [c.name, row[c.name] ?? '{}']));
  db.prepare(`INSERT INTO forecasts (${Object.keys(full).join(', ')}) VALUES (${Object.keys(full).map(() => '?').join(', ')})`).run(...Object.values(full));
  const { lesson } = await resolveForecast(db, null, 'fc', 194.8000030517578, { resolvedAt: at, quoteDate: '2026-03-16', quoteSource: 'live:test', quoteVerifiedAt: at, quoteVerification: 'provider_attested' });
  assert.equal(lesson.responsible_layer, 'median_correction');
  assert.equal(lesson.description, '8.52% gap on AIR.PA (actual 194.8 vs P50 179.51, direction wrong). What misled it most: correction of the median.');
  assert.equal(lesson.policy_change, 'No layer of information to correct.');
});
