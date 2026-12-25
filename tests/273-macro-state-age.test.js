import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMacroFeatures } from '../src/engine/macroFeatures.js';
import { bySeverity, buildMacroSnapshot, latestMacros, macroSeriesKey } from '../src/engine/macroSnapshot.js';
import { freshDb } from './helpers/market-fixture.js';

/** A source that stops leaves its last figure behind: a fear index of September kept the market "in crisis" at Christmas, and hid the fresh figures of the other sources. */
const AS_OF = '2026-12-24T07:00:00Z';
const NAMES = {
  fred_vix: ['VIX index (CBOE)', 'pts'], fred_hy_oas: ['US High Yield OAS credit spread', '%'], nyfed_sofr: ['SOFR rate', '%'], nyfed_effr: ['EFFR rate', '%'], fred_t10y2y: ['US slope', '%'],
  ust_yield_10y: ['US Treasury 10Y yield (CMT)', '%'], ust_yield_2y: ['US Treasury 2Y yield (CMT)', '%'], ust_yield_3m: ['US Treasury 3M yield (CMT)', '%'], ecb_yield_10y: ['AAA sovereign yield 10Y euro area', '%'], ecb_yield_2y: ['AAA sovereign yield 2Y euro area', '%'],
  ecb_hicp_headline: ['Headline HICP euro area (year on year)', '%'], eurostat_hicp_rate_ea: ['Euro area HICP — year on year (Eurostat)', '%'], ecb_deposit_rate: ['ECB deposit facility rate', '%'],
};
/** `{ fred_vix: 41 }`, or `{ fred_vix: [41, '2026-09-10'] }` for another day than 22 December. */
function base(t, signals) {
  const db = freshDb(); t.after(() => db.close());
  const add = db.prepare("INSERT INTO macro_signals (id, theme, indicator, value, unit, period, direction, severity, impact_duration_days, source, created, updated) VALUES (?, 'x', ?, ?, ?, ?, 'stable', 1, 30, 'live:x', ?, 'x')");
  for (const [key, given] of Object.entries(signals)) { const [value, period = '2026-12-22'] = [given].flat(); add.run(`${key}_${period}`, NAMES[key][0], value, NAMES[key][1], period, '2026-12-23T06:00:00Z'); }
  return db;
}
const state = (t, signals, asOf = AS_OF) => { const { regime, regime_reasons } = buildMacroFeatures(base(t, signals), { asOf }); return [regime, ...regime_reasons]; };

test('Age: a figure describes the market for fourteen days, then stays shown with its date', (t) => {
  assert.deepEqual(state(t, { fred_vix: [41, '2026-09-10'], ecb_yield_10y: 3.28, ecb_yield_2y: 3 }), ['constructive', 'EUR 10A-2A 28 bps']);
  assert.deepEqual(state(t, { fred_vix: [41, '2026-12-10'] }, '2026-12-24T00:00:00Z'), ['crisis', 'VIX 41 ≥ 35']);
  assert.deepEqual(state(t, { fred_vix: [41, '2026-12-10'] }, '2026-12-24T00:00:01Z'), ['unknown'], 'nothing recent: nothing is said');
  const { features, observed_count } = buildMacroFeatures(base(t, { fred_vix: [41, '2026-09-10'] }), { asOf: AS_OF });
  assert.deepEqual([features.vix.value, features.vix.period, observed_count], [41, '2026-09-10', 1]);
  // Without a date, the age is counted from today.
  const today = new Date().toISOString().slice(0, 10); assert.equal(buildMacroFeatures(base(t, { fred_vix: [41, today] })).regime, 'crisis'); assert.equal(buildMacroFeatures(base(t, { fred_vix: [41, '2020-01-02'] })).regime, 'unknown');
  // A slope is as old as the older of its two rates.
  assert.deepEqual(state(t, { ecb_yield_10y: 2, ecb_yield_2y: [3, '2026-11-02'] }), ['unknown']);
});

test('Two sources of the same figure: the most recent one, the usual one when they are equal', (t) => {
  const slope = (signals) => { const f = buildMacroFeatures(base(t, signals), { asOf: AS_OF }).features.curve_usd_10y_2y_bps; return f && [f.value, f.period, f.kind]; };
  const rates = { ust_yield_10y: 4.5, ust_yield_2y: 4.1 };
  assert.deepEqual(slope({ fred_t10y2y: [-0.3, '2026-08-03'], ...rates }), [40, '2026-12-22', 'calculated']); assert.deepEqual(slope({ fred_t10y2y: 0.35, ...rates }), [35, '2026-12-22', 'observed']);
  assert.deepEqual([slope({ fred_t10y2y: [-0.3, '2026-08-03'] }), slope({ ust_yield_10y: 4.5 })], [[-30, '2026-08-03', 'observed'], null]);
  const prices = (ecb, eurostat) => { const db = base(t, { ecb_deposit_rate: 2.75, ecb_hicp_headline: [3.7, ecb], eurostat_hicp_rate_ea: [2.1, eurostat] }); return [buildMacroFeatures(db, { asOf: AS_OF }).features.real_policy_rate_eur_pct.value, buildMacroSnapshot(db).derived.find((d) => d.id === 'derived_real_policy_rate_eur').value]; };
  assert.deepEqual([prices('2026-11', '2026-08'), prices('2026-08', '2026-11')], [[-0.95, -0.95], [0.65, 0.65]]);
  assert.equal(prices('2026-11', '2026-11')[0], -0.95);
});

test('Each alarm starts at its limit, and the worst one speaks', (t) => {
  const cases = [
    [{ fred_vix: 35 }, 'crisis', 'VIX 35 ≥ 35'], [{ fred_vix: 34.9 }, 'stress', 'VIX 34.9 ≥ 25'], [{ fred_vix: 24.9 }, 'constructive', 'VIX 24.9'],
    [{ fred_hy_oas: 6.5 }, 'crisis', 'HY OAS 6.5% ≥ 6.5%'], [{ fred_hy_oas: 5 }, 'stress', 'HY OAS 5% ≥ 5.0%'], [{ fred_hy_oas: 4.99 }, 'constructive', 'HY OAS 4.99%'],
    [{ nyfed_sofr: 4.5, nyfed_effr: 4 }, 'crisis', 'SOFR−EFFR 50 bps ≥ 50'], [{ nyfed_sofr: 4.2, nyfed_effr: 4 }, 'stress', 'SOFR−EFFR 20 bps ≥ 20'], [{ nyfed_sofr: 4.19, nyfed_effr: 4 }, 'constructive', 'SOFR−EFFR 19 bps'],
    [{ ecb_yield_10y: 2.5, ecb_yield_2y: 2.51 }, 'late_cycle', 'EUR 10A-2A -1 bps'], [{ ecb_yield_10y: 2.5, ecb_yield_2y: 2.5 }, 'constructive', 'EUR 10A-2A 0 bps'], [{ fred_t10y2y: -0.2 }, 'late_cycle', 'USD 10A-2A -20 bps'],
    [{ fred_vix: 36, fred_hy_oas: 5.5, fred_t10y2y: -0.2 }, 'crisis', 'VIX 36 ≥ 35'], [{ fred_vix: 26, fred_hy_oas: 5.5, fred_t10y2y: -0.2 }, 'stress', 'VIX 26 ≥ 25', 'HY OAS 5.5% ≥ 5.0%'],
    [{ fred_vix: 15, fred_t10y2y: 0.4, ecb_yield_10y: 2.8, ecb_yield_2y: 2.1 }, 'constructive', 'VIX 15', 'USD 10A-2A 40 bps', 'EUR 10A-2A 70 bps'], [{ ecb_deposit_rate: 2 }, 'unknown'],
  ];
  for (const [signals, ...expected] of cases) assert.deepEqual(state(t, signals), expected);
});

test('Summary: the latest figure of each series, and the differences with their exact dates', (t) => {
  const db = base(t, { ust_yield_10y: 4.5, ust_yield_2y: [4.1, '2026-12-21'], ust_yield_3m: 4.8, ecb_yield_10y: 3.28, ecb_yield_2y: 3, ecb_deposit_rate: 2.75, eurostat_hicp_rate_ea: [3.7, '2026-11'], fred_vix: 15 });
  db.prepare("INSERT INTO macro_signals (id, theme, indicator, value, unit, period, direction, severity, impact_duration_days, source, created, updated) VALUES ('fred_vix_2026-12-01', 'x', 'VIX index (CBOE)', 30, 'pts', '2026-12-01', 'stable', 1, 30, 'live:x', '2026-12-24T06:00:00Z', 'x')").run();
  const s = buildMacroSnapshot(db);
  assert.deepEqual(s.derived.map((d) => [d.id, d.value, d.value_bps, d.period]), [
    ['derived_eur_aaa_spread_10y_2y', 0.28, 28, '2026-12-22'], ['derived_us_treasury_spread_10y_2y', 0.4, 40, '2026-12-21'], ['derived_us_treasury_spread_10y_3m', -0.3, -30, '2026-12-22'], ['derived_spread_10y_usd_eur', 1.22, 122, '2026-12-22'], ['derived_real_policy_rate_eur', -0.95, -95, '2026-11']]);
  assert.deepEqual([s.total_series, s.stress.map((r) => r.value), s.policy_rates.length, s.yields.length, s.inflation.length], [8, [15], 1, 5, 1], 'recorded later, but about an older day');
  assert.deepEqual(latestMacros(db, AS_OF).filter((r) => r.id.startsWith('fred_vix')).map((r) => r.value), [15]); assert.equal(latestMacros(db, '2026-12-23T05:59:59Z').length, 0, 'not known yet');
  assert.deepEqual(['ecb_yield_10y_2026-12-18', 'eurostat_hicp_rate_ea_2026-11', 'wb_gdp_emu_2025', 'x_2026-Q3', 'macro_fx_EURUSD_2026-12-23'].map(macroSeriesKey), ['ecb_yield_10y', 'eurostat_hicp_rate_ea', 'wb_gdp_emu', 'x', 'macro_fx_EURUSD']);
  assert.deepEqual([{ severity: 1, indicator: 'b' }, { severity: 3, indicator: 'c' }, { severity: 1, indicator: 'a' }].sort(bySeverity).map((r) => r.indicator), ['c', 'a', 'b']);
});
