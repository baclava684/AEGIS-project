# Portfolio statistics

Module: `src/engine/quant/portfolioStats.js`; tests: `tests/101-portfolio-stats.test.js`.

Four pure, dependency-free functions that complete the existing base
(`src/engine/statistics.js`, `src/engine/quant/risk.js`) without duplicating it:

| Function | Role |
|---|---|
| `benchmarkStats(r, b, {A, rf})` | beta, correlation, R², alpha, tracking error, information ratio, Treynor, captures, M² |
| `ratioStats(r, {A, rf, mar})` | Sharpe, Sortino, Martin, Pain ratio, tail ratio, Common Sense Ratio, skewness, kurtosis |
| `tradeStats(trades)` | per-trade statistics: win rate, payoff, profit factor, expectancy, SQN, Kelly, streaks, closed drawdown, MAE/MFE |
| `rollingStats(r, b, window)` | rolling Sharpe, volatility, beta and max drawdown |

## 1. Common conventions

- Returns as decimals (0.01 = 1%), periodic, aligned index by index with the benchmark.
- `A` = periods per year (252 by default). `rf` and `mar` are expressed **per period**;
  the annualized rate is `rfAnn = (1 + rf)^A − 1`.
- Covariance, variances and standard deviations: **sample (ddof = 1)**, except the
  skewness/kurtosis moments (population) and the Sortino denominator (semi-variance over n).
- **Edge rule**: a metric is `null` if n < 2, if the lengths differ, if an input is not a
  finite number, or if `|denominator| < 1e-12`. Never `0` for "unknown", never
  `Infinity`/`NaN`. The functions throw no exception: the object keeps all its keys, set to
  `null`. The UI must display the "Missing data" badge.
- Sign of this module's drawdowns: **negative** (`-0.02` = 2% below the peak), like LEAN and
  `statistics.maxDrawdown`. `risk.js` returns positive losses; the module converts.

## 2. `benchmarkStats`

Notation: `annPerf(x) = (1 + mean(x))^A − 1` (LEAN form), `ann(x) = product(1 + x)^(A/len(x)) − 1` (geometric).

| Metric | Formula | Source |
|---|---|---|
| `beta` | `cov(r, b) / var(b)` (ddof = 1) | LEAN `PortfolioStatistics.cs` |
| `correlation`, `rSquared` | Pearson; R² = correlation² | textbook |
| `alpha` | `annPerf(r) − (rfAnn + beta × (annPerf(b) − rfAnn))` | LEAN (Jensen) |
| `trackingError` | `sqrt(var1(r − b) × A)` | LEAN `Statistics.TrackingError` |
| `informationRatio` | `(annPerf(r) − annPerf(b)) / trackingError` | LEAN (annualized form) |
| `informationRatioPerPeriod` | `mean(r − b) / stdev1(r − b)` | textbook |
| `treynor` | `(annPerf(r) − rfAnn) / beta` | LEAN |
| `upCapture` / `downCapture` | `ann(r \| b>0) / ann(b \| b>0)`; same with `b<0` | textbook |
| `captureRatio` | `ann(r) / ann(b)` over **all** periods | textbook |
| `m2` | `sharpeAnn × sigmaB_ann + rfAnn` (Modigliani) | textbook |

Points to watch:

- `captureRatio` is **not** `upCapture / downCapture`: it is the overall ratio of the
  annualized returns (test vector V2: up 1.3296, down 2.0, overall 1.1295).
- LEAN's information ratio divides a difference of annualized returns by an annualized
  tracking error; it is not equal to `informationRatioPerPeriod × sqrt(A)` (arithmetic vs
  geometric). Both are provided; the caller chooses and documents.
- With `A = 1`, `annPerf` reduces to the mean, which allows checking by hand.
- Constant benchmark: `beta`, `correlation`, `alpha`, `treynor` are `null` (zero variance).
- An empty subset (no period with `b < 0`) gives `downCapture = null`.

## 3. `ratioStats`

| Metric | Formula | Source |
|---|---|---|
| `sharpe` | `mean(r − rf) / stdev1 × sqrt(A)` (arithmetic) | textbook (Sharpe 1966) |
| `sortino` | `mean(r − mar) × A / (sqrt(mean(min(r − mar, 0)²)) × sqrt(A))` | textbook (Sortino & Price) |
| `ulcerIndex`, `painIndex` | equity `cumprod(1 + r)` starting at 1, initial point included; fractions | textbook, via `risk.js` |
| `martinRatio` | `(annRet − rfAnn) / ulcerIndex` | textbook (Martin) |
| `painRatio` | `(annRet − rfAnn) / painIndex` | textbook |
| `tailRatio` | `abs(p95) / abs(p5)`, linear quantile (identical to numpy) | textbook |
| `commonSenseRatio` | `tailRatio × (1 + annRet)` | textbook |
| `skewness`, `excessKurtosis` | population central moments (`m3/m2^1,5`, `m4/m2² − 3`) | textbook |

`annRet = product(1 + r)^(A/n) − 1`. If a return is −100% or less, equity is no longer strictly
positive: Ulcer, Pain, Martin and Pain ratio are `null` (and `annualReturn` too if the cumulative
product becomes non-positive). Without a loss below `mar`, the Sortino is `null` (zero downside risk).

## 4. `tradeStats`

Input: `{ pnl, entryTime?, exitTime?, mae?, mfe? }`; times as `Date`, epoch ms or ISO string.
If all `exitTime` values are valid, trades are sorted by exit (stable sort) before the
sequential statistics.

| Metric | Formula | Source |
|---|---|---|
| `winRate`, `lossRate` | shares of `pnl > 0` and `pnl < 0` (a zero pnl is neither) | LEAN |
| `avgWin`, `avgLoss`, `largestWin`, `largestLoss` | means and extremes of gains / losses | LEAN |
| `payoff` | `avgWin / abs(avgLoss)` | LEAN (`ProfitLossRatio`) |
| `profitFactor` | `sum of gains / abs(sum of losses)` | LEAN, **without** the cap at 10 |
| `expectancy` | mean pnl (currency) | LEAN (`AverageProfitLoss`) |
| `expectancyR` | `winRate × payoff − lossRate` | LEAN |
| `sqn` | `sqrt(N) × mean / stdev1` | textbook (Van Tharp) |
| `kelly` | `w − (1 − w) / payoff` | textbook |
| `maxConsecutiveWins/Losses` | longest streak; a zero pnl breaks both streaks | LEAN |
| `maxClosedTradeDrawdown` | cumulative pnl, initial peak at 0, value ≤ 0 | LEAN |
| `profitToMaxDrawdown` | `total pnl / abs(drawdown)`, without the cap at 10 | LEAN adapted |
| `tradeSharpe` | `mean / stdev1` (pnl per trade, not annualized) | LEAN adapted (ddof = 1) |
| `tradeSortino` | `mean / stdev1 of losing pnl` (≥ 2 losses) | LEAN adapted |
| `avgDurationDays`, `medianDurationDays` | `(exitTime − entryTime)` in days | LEAN |
| `avgMae/Mfe`, `largestMae/Mfe` | mean; value of largest magnitude (sign kept) | LEAN |

Empty trades: `count = 0`, the rest `null`. A non-finite `pnl` invalidates the whole object
(`count = null`). Without any gain **or** without any loss, `payoff`, `expectancyR` and `kelly`
are `null` (instead of LEAN's 0).

Deliberate deviations from LEAN: cap of 10 removed (profit factor, profit/drawdown); degenerate
ratios `null` instead of `0`; standard deviation with ddof = 1 for the trade Sharpe/Sortino.

## 5. `rollingStats`

Four series of the length of `returns`, `null` until the window (integer ≥ 2) is full. Each point
is exactly the corresponding statistic computed on the isolated window (consistency test with
`ratioStats` and `benchmarkStats`). Drawdown: equity `cumprod(1 + r)` restarting from 1 at each
window. Without a valid benchmark, `beta` stays `null`.

## 6. Difference from the Sharpe of `backtest.js`

The Sharpe of `src/engine/backtest.js` is `(CAGR − rf) / volatility`: geometric numerator in
annual percentage (computed on calendar days, `null` under one year), denominator the annualized
**population** standard deviation. This module computes the classic **arithmetic** Sharpe
`mean(r − rf) / stdev1 × sqrt(A)`, defined from n = 2, with no duration condition. The two are not
comparable: a CAGR is lower than the annualized arithmetic mean by roughly `σ²/2`. `backtest.js`
is not modified; displaying both side by side requires labelling the method.

## 7. Limits

- `A` is not deduced from dates: the caller supplies regular returns.
- Short-sample Sharpe and Sortino are very noisy; use the probabilistic and deflated Sharpe of
  `src/engine/discovery/statistics.js` before any conclusion.
- None of these statistics is a guarantee of future performance.

## 8. Attribution

LEAN definitions (Apache-2.0, QuantConnect): see `THIRD_PARTY_NOTICES.md`, section « QuantConnect LEAN —
statistiques de portefeuille ». The `backtesting.py` and `vectorbt` repositories served only as formula references.
