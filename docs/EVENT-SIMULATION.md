# Research event-driven simulator: contract, validation and limits

- **Date**: 2026-12-03
- **Status**: experimental, tested, **not connected to the production engine**.
- **Authorized scope**: research, backtest and paper trading. No brokerage
  connector, no real order route, no transaction capability.
  `real_orders_enabled` is always `false`.
- **Code**: `src/engine/simulation/`; tests: `tests/35-event-simulation.test.js`
  and `tests/36-research-validation.test.js`.

## 1. Why a second engine

The historical bench (`validation/harness.js`) evaluates **forecasts**. It
simulates neither portfolio, nor execution, nor liquidity. The event-driven
simulator adds this layer without changing the forecasting engine:

| Need | Module's answer |
|---|---|
| Prevent execution look-ahead | Decision after the close of `t`, execution at the open of `t+1` |
| Do not value at the price used to decide | Reference price = open of the execution session |
| Measure net performance | Fixed/proportional fees, adverse slippage, impact, volume |
| Avoid impossible results | Bounded cash, no short selling, volume participation |
| Make results auditable | Run card, SHA-256 data fingerprint, logged orders and executions |
| Compare without fooling yourself | Baselines, walk-forward, ablations, sensitivities, causal regimes |

## 2. Causal sequence of a session

For each date `t` of the calendar:

1. **Execution** of the intentions issued after the close of `t−1`: sells first
   (they free cash), then buys.
2. **Valuation** at the close of `t`. A position without a quote for the day is
   valued at the last known price and flagged in `warnings`; no new bar is
   invented.
3. **Risk control**: maximum drawdown, exhausted equity.
4. **Decision**: the strategy receives a `history` view strictly bounded to `t`;
   its targets/orders are queued for `t+1`.

A strategy receives neither the full series nor a clue that would let it go and
fetch the future. History objects are frozen copies: keeping a reference to them
gives no access to later sessions.

## 3. Data contract

`normalizeMarketBars(bars)` accepts a flat array or a `Map ticker → barres`
(bars). Each bar requires:

- a valid calendar `date` `YYYY-MM-DD` (impossible dates such as 30 February are
  rejected, not normalized);
- `open`, `high`, `low`, `close` finite and strictly positive;
- `high ≥ max(open, close)`, `low ≤ min(open, close)`, `high ≥ low`;
- finite `volume` ≥ 0 or `null`;
- no duplicated date for a ticker.

Series are explicitly sorted by date. **Prices must be adjusted for splits and
dividends upstream**: the engine does not reconstruct a total return series.
Calendars may differ from one ticker to another; no pairing by row index is
performed.

## 4. Strategy API

```js
import { runEventBacktest } from './src/engine/simulation/index.js';

const run = runEventBacktest({
  bars,
  initialCash: 100000,
  feeBps: 5,
  slippageBps: 5,
  maxVolumeShare: 0.05,
  strategy(context) {
    // context.date, context.history, context.portfolio, context.state
    // Possible return: { targets: { AAA: 0.6, BBB: 0.4 } }
    // or { orders: [{ ticker: 'AAA', side: 'buy', quantity: 10 }] }
    return { targets: { AAA: 0.6, BBB: 0.4 } };
  },
});
```

- `targets`: non-negative target weights. Weights are capped by
  `maxPositionWeight`, then renormalized if their sum exceeds
  `maxGrossExposure`.
- `orders`: explicit `market`, `limit` or `stop` orders, `day` or `gtc`. Short
  selling is refused; a sell is bounded by the position.
- The function is **synchronous** and must use only `context`.

## 5. Execution, costs and liquidity

| Item | Rule |
|---|---|
| Market | Open of the execution session |
| Limit | Triggered if the range reaches the limit; open if it is better; slippage never crosses the limit |
| Stop | Triggered if the range reaches the stop; open if it is more unfavorable |
| Slippage | Adverse `slippageBps` + quadratic impact `priceImpact × participation²` |
| Volume | `maxVolumeShare` caps the quantity; absent/zero volume → no execution if the cap is active |
| Fees | `fixedFee` per execution + `feeBps` on the notional |
| Tax of the buyer | `purchaseTaxBps(ticker, date)`, on the notional of purchases only, at the rate of the day of execution; counted apart from the fees (`tax`, `total_taxes`) |
| Partial | `day`: remainder expired; `gtc`: remainder carried over |
| Cash | Purchasable quantity recomputed until convergence; no execution if the total cost exceeds cash |
| End of backtest | Unexecuted intentions cancelled with reason `backtest_ended` |

Slippage is a **deterministic model**, not a market estimate. The quadratic
impact model is deliberately simple and testable; it does not claim to reproduce
an order book.

## 6. Risk and metrics

- `maxDrawdownPct`: stop of new decisions, then liquidation at the next open;
  `status = 'halted'` and an explicit reason.
- Exposure: `maxPositionWeight`, `maxGrossExposure`.
- Metrics: total return, CAGR (if ≥ 365 days), annualized volatility (252),
  Sharpe and Sortino if a risk-free rate is provided (ADR-027), Calmar, maximum drawdown and
  duration, historical 95% VaR/ES, Omega, Ulcer, exposure, cash, turnover, fees,
  slippage, orders/executions.

These metrics describe **this simulation**. They are neither a forecast, nor a
promise, nor an attestation of future liquidity.

## 7. Validation protocols

### 7.1 Fingerprint and run card

`marketFingerprint(bars)` computes a canonical SHA-256 of the bars, the number of
sessions and the extreme dates. `buildRunCard({ run, strategyName, parameters,
data, now })` produces a reproducible card: configuration, status, metrics,
warnings, limitations and an identifier derived from the inputs.

### 7.2 Chronological walk-forward

`chronologicalSplits(dates, { folds, trainSize, testSize, embargo, expanding })`
produces ordered windows. `embargo` purges sessions between train and test.
`runWalkForwardBacktest`:

1. rebuilds the strategy with the training bars **only**;
2. runs the test on the following window;
3. chains the out-of-sample returns;
4. returns the per-fold metrics and the OOS curve.

The session preceding the test serves only to issue the order executed at the
open of the first test day; it does not enter the OOS metrics.

### 7.3 Robustness, sensitivity, ablation, costs

- `runParameterSensitivity`: distribution of metrics over a grid. The maximum is
  **not** an expected performance; favor stable regions and confirm out of
  sample.
- `runCostSensitivity`: same bars and strategy, different fee, slippage, impact
  and liquidity scenarios.
- `runAblationStudy`: deltas against a reference variant.
- `regimePerformance`: conditional metrics from date labels. For causal use,
  use `causalVolatilityRegimes`, never the ex post terciles of
  `volatilityRegimes`.
- `blockBootstrapStrategy`: moving-block CI of daily returns; the CI measures
  sampling uncertainty, not a regime change.
- `baselineStrategies`: cash, equal-weight buy-and-hold and rebalanced equal
  weighting.

## 8. Measured verification

Targeted commands:

```bash
node --test tests/35-event-simulation.test.js
node --test tests/36-research-validation.test.js
node --test tests/32-validation-engine.test.js
```

The tests cover in particular: deferred execution, open price, fees and slippage,
limit/stop orders, GTC partials, volume cap, non-negative cash, kill switch,
frozen history, rejection of invalid OHLC/date, fingerprint, splits with embargo,
walk-forward, OOS chaining, sensitivities, ablation, regimes, bootstrap, run
cards and baselines.

## 9. Accepted limits

- No order book, no queues, no latency, no partially open market and no foreign
  exchange. The only tax is that of the buyer, when `purchaseTaxBps` is given:
  none on gains or dividends.
- No short selling, no margin, no derivatives.
- Dividends/splits must be built into the input prices.
- The causal contract assumes that a strategy uses only `context` (or the
  walk-forward `trainBars`). The engine cannot prevent a function from closing
  over external or future data: reviews and tests must verify this.
- Results on synthetic DGPs demonstrate no real profitability.
- The engine is not connected to the production scorecard: this is a governance
  choice, not an oversight. Any integration requires separate validation.
