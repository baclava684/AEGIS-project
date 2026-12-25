import test from 'node:test';
import assert from 'node:assert/strict';
import { assessExposure, drawdownPct, evaluateOrder, protectionFor } from '../src/risk/engine.js';

/**
 * A limit is respected at its exact value and broken just above it. Found by changing the engine one operator at a time (`>` for `>=`, `+` for `-`…): most of these changes
 * were noticed by no test.
 */
const POLICY = { max_order_pct: 5, max_position_pct: 10, max_gross_exposure_pct: 80, max_sector_pct: 30, max_positions: 20, max_drawdown_pct: 12, max_adv_participation_pct: 2, max_annual_volatility_pct: 60, max_correlation: 0.85,
  min_history_sessions: 250, max_data_age_sessions: 3, max_daily_move_pct: 20, max_orders_per_day: 20, fee_bps: 10, slippage_bps: 8 };
const MARKET = { price: 50, sector: 'Industry', history_sessions: 500, data_age_sessions: 0, median_turnover: 1e9, annual_volatility_pct: 20, max_correlation: null, unmeasured_correlations: [], last_move_pct: 1, source_ok: true };
const buy = ({ quantity = 100, session, market = {}, portfolio = {} } = {}) => evaluateOrder({ policy: POLICY, order: { ticker: 'A.PA', side: 'buy', quantity, session }, market: { ...MARKET, ...market },
  portfolio: { protection: 'active', buys_today: 0, equity: 100_000, cash: 100_000, positions: [], pending: [], ...portfolio } });
const broken = (verdict) => verdict.breaches.map((row) => row.rule);
const seen = (verdict, rule) => verdict.checks.find((row) => row.rule === rule)?.observed;
const position = (ticker, value, sector = ticker) => ({ ticker, value, quantity: 1, sector });
const waiting = (ticker, value, more = {}) => ({ side: 'buy', ticker, value, quantity: 1, sector: ticker, ...more });

test('Risk limits: respected at the exact value, broken just above', () => {
  for (const [rule, observed, at, above] of [
    ['order_size', 5, {}, { market: { price: 50.01 } }],
    ['position_size', 10, { portfolio: { positions: [position('A.PA', 5_000)] } }, { portfolio: { positions: [position('A.PA', 5_001)] } }],
    ['position_size', 10, { portfolio: { positions: [position('A.PA', 2_000)], pending: [waiting('A.PA', 3_000)] } }, { portfolio: { positions: [position('A.PA', 2_000)], pending: [waiting('A.PA', 3_001)] } }],
    ['position_size', 10, { portfolio: { pending: [waiting('A.PA', 5_000)] } }, { portfolio: { pending: [waiting('A.PA', 5_001)] } }],
    ['gross_exposure', 80, { portfolio: { positions: [position('B', 40_000), position('C', 30_000)], pending: [waiting('D', 5_000)] } }, { portfolio: { positions: [position('B', 40_000), position('C', 30_000)], pending: [waiting('D', 5_001)] } }],
    ['sector_exposure', 30, { portfolio: { positions: [position('B', 20_000, 'Industry')], pending: [waiting('C', 5_000, { sector: 'Industry' })] } }, { portfolio: { positions: [position('B', 20_000, 'Industry')], pending: [waiting('C', 5_001, { sector: 'Industry' })] } }],
    ['position_count', 20, { portfolio: { positions: Array.from({ length: 18 }, (_, i) => position(`P${i}`, 10)), pending: [waiting('W', 10)] } }, { portfolio: { positions: Array.from({ length: 19 }, (_, i) => position(`P${i}`, 10)), pending: [waiting('W', 10)] } }],
    ['liquidity', 2, { market: { median_turnover: 250_000 } }, { market: { median_turnover: 249_900 } }],
    ['liquidity', 2, { session: '2026-12-28', market: { median_turnover: 400_000 }, portfolio: { pending: [waiting('A.PA', 3_000, { session: '2026-12-28' })] } }, { session: '2026-12-28', market: { median_turnover: 400_000 }, portfolio: { pending: [waiting('A.PA', 3_010, { session: '2026-12-28' })] } }],
    ['history', 250, { market: { history_sessions: 250 } }, { market: { history_sessions: 249 } }],
    ['data_freshness', 3, { market: { data_age_sessions: 3 } }, { market: { data_age_sessions: 4 } }],
    ['market_anomaly', 20, { market: { last_move_pct: 20 } }, { market: { last_move_pct: 20.01 } }],
    ['market_anomaly', -20, { market: { last_move_pct: -20 } }, { market: { last_move_pct: -20.01 } }],
    ['volatility', 60, { market: { annual_volatility_pct: 60 } }, { market: { annual_volatility_pct: 60.01 } }],
    ['correlation', 0.85, { market: { max_correlation: { ticker: 'B', value: 0.85 } } }, { market: { max_correlation: { ticker: 'B', value: 0.8501 } } }],
    ['order_rate', 20, { portfolio: { buys_today: 19 } }, { portfolio: { buys_today: 20 } }],
  ]) {
    const exact = buy(at);
    assert.deepEqual([rule, seen(exact, rule), broken(exact)], [rule, observed, []], `${rule}: at the limit`);
    assert.deepEqual(broken(buy(above)), [rule], `${rule}: above`);
  }
});

test('Cash: price, fee, slippage and the tax of each stock, the waiting purchases included', () => {
  const pending = [waiting('B', 1_000, { purchase_tax_bps: 40 }), waiting('C', 1_000)];
  const needed = 5_000 * 1.0048 + 1_000 * 1.0058 + 1_000 * 1.0018;
  const verdict = (cash) => buy({ market: { purchase_tax_bps: 30 }, portfolio: { cash, pending } });
  assert.deepEqual([seen(verdict(needed), 'cash'), broken(verdict(needed)), broken(verdict(needed - 0.01))], [7_031.6, [], ['cash']]);
});

test('A price, a wealth or a volume that means nothing forbids a purchase', () => {
  for (const price of [null, 0, -1, NaN]) assert.deepEqual(broken(buy({ market: { price } })), ['price'], `price ${price}`);
  for (const equity of [0, -1, NaN]) assert.deepEqual(broken(buy({ portfolio: { equity } })), ['price'], `equity ${equity}`);
  for (const median_turnover of [null, 0, -5]) assert.deepEqual(broken(buy({ market: { median_turnover } })), ['liquidity'], `volume ${median_turnover}`);
  assert.deepEqual(broken(buy({ quantity: 1, market: { price: 0.5, median_turnover: 0.8 }, portfolio: { equity: 0.9, cash: 1 } })), ['liquidity', 'order_size', 'position_size', 'sector_exposure'], 'small amounts are amounts');
});

test('A rounding of the computer does not break a limit', () => {
  const verdict = buy({ quantity: 3, market: { price: 1.35 }, portfolio: { equity: 81, cash: 81 } });
  assert.ok(3 * 1.35 / 81 * 100 > 5, 'exactly 5 %, but 5.000000000000001 for the computer');
  assert.deepEqual(broken(verdict), []);
});

test('Sale: the shares held minus those already for sale, exactly', () => {
  const sell = (quantity, pending) => evaluateOrder({ policy: POLICY, order: { ticker: 'A.PA', side: 'sell', quantity }, market: MARKET, portfolio: { protection: 'active', equity: 1, cash: 0, buys_today: 0, positions: [{ ticker: 'A.PA', value: 1, quantity: 10, sector: null }], pending } });
  const others = [{ side: 'sell', ticker: 'A.PA', quantity: 3 }, { side: 'sell', ticker: 'A.PA', quantity: 2 }, { side: 'sell', ticker: 'B', quantity: 9 }, waiting('A.PA', 5)];
  assert.deepEqual([broken(sell(5, others)), broken(sell(6, others)), broken(sell(10, [])), broken(sell(11, []))], [[], ['no_short_selling'], [], ['no_short_selling']]);
  const nothing = evaluateOrder({ policy: POLICY, order: { ticker: 'A.PA', side: 'sell', quantity: 1 }, market: MARKET, portfolio: { protection: 'active', equity: 1, cash: 0, buys_today: 0, positions: [], pending: [] } });
  assert.deepEqual([broken(nothing), nothing.checks[0].limit], [['no_short_selling'], 0]);
});

test('Drawdown: the suspension starts at the exact limit, and the loss is measured from the peak', () => {
  const at = (equity) => protectionFor({ policy: POLICY, equity, peakEquity: 100_000 });
  assert.deepEqual([at(88_010).state, at(88_000).state, at(88_000).changed, Number(at(88_000).drawdown_pct.toFixed(9))], ['active', 'suspended', true, 12]);
  for (const current of ['suspended', 'shutdown']) assert.deepEqual(protectionFor({ policy: POLICY, equity: 50_000, peakEquity: 100_000, current }), { state: current, changed: false, drawdown_pct: 50 }, 'already stopped: nothing changes by itself');
  assert.deepEqual([drawdownPct(110, 100), drawdownPct(0, 100), drawdownPct(50, 0), drawdownPct(0.5, 0.8)?.toFixed(4)], [0, 100, null, '37.5000']);
});

test('Exposure: shares, concentration and use of the limits, exactly', () => {
  const report = assessExposure({ policy: POLICY, portfolio: { equity: 1_000, peak_equity: 1_250, positions: [position('A', 100, 'X'), position('B', 300, 'Y'), position('C', 200, 'X'), position('D', 200, null)] } });
  assert.deepEqual(report.weights.map((row) => [row.ticker, row.weight_pct]), [['B', 30], ['C', 20], ['D', 20], ['A', 10]]);
  assert.deepEqual(report.sectors.map((row) => [row.sector, row.weight_pct]), [['X', 30], ['Y', 30], [null, 20]]);
  assert.deepEqual(report.weights.map((row) => row.sector), ['Y', 'X', null, 'X']);
  assert.deepEqual([report.gross_exposure_pct, Number(report.herfindahl.toFixed(6)), Number(report.effective_positions.toFixed(6))], [80, 0.28125, 3.555556]);
  assert.deepEqual(report.limits.map((row) => [row.rule, row.observed, row.usage_pct, row.breached]), [['gross_exposure', 80, 100, false], ['position_size', 30, 300, true], ['sector_exposure', 30, 100, false], ['position_count', 4, 20, false], ['drawdown', 20, 166.7, true]]);
  const empty = assessExposure({ policy: POLICY, portfolio: { equity: 1_000, peak_equity: 1_000, positions: [] } });
  assert.deepEqual([empty.gross_exposure_pct, empty.herfindahl, empty.effective_positions, empty.limits.some((row) => row.breached)], [0, null, null, false]);
  assert.deepEqual(empty.limits.map((row) => row.observed), [0, 0, 0, 0, 0]);
  const forbidden = assessExposure({ policy: { ...POLICY, max_positions: 0 }, portfolio: { equity: 1_000, peak_equity: 1_000, positions: [position('A', 1.234)] } });
  assert.deepEqual([forbidden.limits[3].usage_pct, forbidden.limits[3].breached, forbidden.limits[1].observed], [null, true, 0.12], 'a limit of zero has no share of use');
});
