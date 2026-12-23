# Audit addendum — corrected harness, simulator and forecast governance

- **Date**: 2026-12-03
- **Branch**: `arena/1e360d95`
- **Purpose**: record the fixes for the two blocking defects of the validation harness
  and the new experimental modules, with their evidence.
- **Principle**: earlier results from the validation harness are not taken as established. The fixes are
  tested; the new modules are not integrated into production.

## 1. Blocking defects fixed

### B1 — Title alignment by line index

**Before**: `runForecastEvaluation` read `rows[start + horizonDays]` for each
stock. On different calendars, this matched an issue date to the trading session
of another day, or even to a different maturity.

**After**:

- `date → position` index per stock;
- issue date `asOf` and maturity date of the reference calendar looked up by **effective date**;
- missing sessions, missing maturities, insufficient histories and incompatible horizons counted in `meta.skipped`;
- series that are not strictly chronological and duplicated dates rejected.

**Tests**: `tests/32-validation-engine.test.js` (alignment by date, missing session,
incompatible horizon) and `tests/36-research-validation.test.js` (rejection of an
out-of-order series).

### B2 — Exposure of the future series to the model

**Before**: the context contained `rows` (full series) and `start` (issue index). A model
could read `rows[start + horizonDays]`.

**After**: the context contains only `asOf`, `now`, `ticker`, `horizonDays`
and `history`, a frozen copy bounded at `asOf`. `rows` and `start` are no longer
exposed. `featuresAt` uses `slice(0, start + 1)` on a series whose chronological order is verified.

**Test**: a probe that checks the absence of `rows`/`start`, the freezing of the context and
of the history, and `history[-1].date ≤ asOf`.

### B3 — Consequences in the experiment scripts

`scripts/experiment-signal.js` also read `context.rows[context.start +
context.horizonDays]`. The capture no longer reads the future: the realised outcome is
attached after scoring from `evaluation.records.neutre`, with a check of the `(date, ticker)`
alignment and of the prices. The script was run on a synthetic DGP to verify that it raises no runtime error.

### B4 — Directional inference and regimes

- `direction = null` (no call) is no longer converted by JavaScript coercion into a zero difference in
  `compareModels` / `pairedBlockPermutation`: pairs without a call are excluded.
- `volatilityRegimes` is explicitly documented as **ex post descriptive**. `causalVolatilityRegimes`
  estimates the terciles from past observations only and is used by the real benchmark as a complement.
- `parseStockCsv` rejects impossible calendar dates that `Date.parse` normalised.

## 2. New modules (experimental)

| Module | Role | Tests |
|---|---|---|
| `simulation/market.js` | OHLCV validation, calendar, frozen causal historical view | 35 |
| `simulation/execution.js` | Market/limit/stop, slippage, impact, volume, fees, cash | 35 |
| `simulation/engine.js` | Event loop, targets/orders, risk, journal | 35 |
| `simulation/metrics.js` | Net performance and risk metrics | 35 |
| `simulation/strategies.js` | Baselines, momentum, inverse-volatility, comparison | 35 |
| `simulation/validation.js` | Fingerprint, splits, walk-forward OOS, sensitivities, ablation, regimes, bootstrap, run cards | 36 |
| `forecastTracker.js` | Append-only ledger, controlled resolution, evaluation | 37 |
| `evidence.js` | Untrusted evidence, canonicalization, SHA-256, secret redaction | 37 |

The simulator applies: decision at the close of `t`, execution at the open of `t+1`, sells before buys,
adverse fees and slippage, volume participation, partial fills, GTC, non-negative cash, drawdown kill switch.
No real order is possible (`real_orders_enabled: false`).

## 3. Verifiable before / after

| Property | Before | After |
|---|---|---|
| Model context | Full `rows` + `start` | Frozen `history` ≤ `asOf` |
| Multi-stock alignment | Line index | Effective date + counted exclusions |
| Out-of-order series | Accepted, read by position | Explicit rejection |
| Real-time regimes | Ex post terciles | `causalVolatilityRegimes` |
| Direction without a call | Possible `null → 0` coercion | Pair excluded |
| Strategy execution | Absent from the forecast benchmark | Tested event-driven simulator |
| Strategy validation | Not available | Walk-forward, OOS, costs, ablation, regimes, bootstrap |
| Forecast tracking | Not available in this scope | Chained, verifiable ledger |
| Tests | 231 at the recorded starting point | see §4 |

## 4. Verification

Commands run during this session:

```bash
node --test tests/32-validation-engine.test.js   # 25 tests, 0 failures
node --test tests/35-event-simulation.test.js    # 15 tests, 0 failures
node --test tests/36-research-validation.test.js # 13 tests, 0 failures
node --test tests/37-forecast-tracker.test.js    # 10 tests, 0 failures
node scripts/experiment-signal.js --no-real --families regime_switching --seeds 1 --iterations 50
npm run check:syntax
npm run check:contracts
npm test
npm run verify:all
```

Result of `npm run verify:all`: syntax OK (122 JS files), contracts OK,
**274 tests counted by node:test, 23 suites, 0 failures** (52.1 s), build OK,
E2E smoke OK. The full suite is also recorded in `TESTS.md`. Network tests remain fixtures or mocked
servers; the real data file `data/external/all_stocks_5yr.csv`
is not present in this environment, so **no new benchmark on real data is claimed here**.

## 5. What remains unproven

- No strategy or model superiority is established by these additions.
- The simulator has not yet been confronted with a real universe free of survivorship bias or with a bear market. The volume cap uses the observed daily volume, a backtest approximation.
- The causal contract assumes that strategies/models use only the context provided; a closure over external data
  remains possible and must be checked through review and tests.
- The forecast ledger is not yet fed by production: its usefulness must first be demonstrated on real matured forecasts.
- The modules remain experimental. Any integration into the production pipeline requires a separate, documented validation.
