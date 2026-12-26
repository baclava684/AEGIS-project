# Algorithmic engine v2: forecasting, calibration and allocation

This document describes the methods that AEGIS actually executes. It makes no
promise of market performance: it documents what is computed, what is **not**
computed, and how each result remains falsifiable.

The modules concerned are:

| Module | Role |
|---|---|
| `src/engine/statistics.js` | Pure primitives: quantiles, Student-t, EWMA, forecast losses, drawdown, Omega ratio, deterministic bootstrap. |
| `src/engine/forecasting.js` | Market features, predictive distribution, scenarios, regime with hysteresis, explainability. |
| `src/engine/calibration.js` | Probability calibration (Platt), reliability, regime-conditioned interval calibration. |
| `src/engine/portfolio.js` | Shrunk covariance, HRP, reference rules (inverse volatility, equal contribution), diversification ratio, position/sector constraints, risk contributions. |
| `src/engine/recalibration.js` | Bounded recalibration of the seven layers (time and Bayesian weighting). |
| `src/engine/backtest.js` | Historical reconstruction, rebalancing, costs, risk metrics (including Omega), block bootstrap. |
| `src/engine/learning.js` | Resolution, lessons, enriched scorecard, historical `recalibrateWeights` contract. |

## 1. Non-negotiable invariants

1. **Provenance before computation.** Only attested closes (`close_verified_at`,
   `close_verification`) and attested outcomes (`hasVerifiedOutcome`) feed the
   estimators. Demo, uncertain legacy or unattested rows are excluded or
   explicitly degraded.
2. **No temporal leakage.** Any forecast at date `t` uses only observations
   whose timestamp is earlier than or equal to `t`. Calibration uses only
   forecasts whose **resolution date** is earlier than the issue date of the
   new forecast.
3. **No silent imputation.** A missing value stays `null`; it is never replaced
   by zero, by the mean or by a fictitious performance. It reduces coverage or
   quality, never the candor of the result. Example: the growth of the accounts
   compares a period with the same one a year before (FY2025 and FY2024, 2026-Q3
   and 2025-Q3), from one provider and in one currency. When that year is missing,
   there is no growth, rather than that of two or three years. The seven layers
   only use it for European financial years; the decision center, for quarters too.
4. **Explicit bounds.** Every calibrated quantity is bounded and its impact is
   recorded (`model.calibration_weight`, `interval_scale_applied`, constraint
   residuals, etc.).

## 2. Market features (`buildMarketFeatures`)

- Deduplication by date, chronological sort, rolling window of 260 sessions.
- Attested closes take priority as soon as there are at least 20; otherwise an
  explicitly labelled `all_available_degraded` fallback.
- **Logarithmic** returns, winsorized at 2.5%/97.5% for the robust estimators,
  kept raw for EWMA and tail risk.
- Annualized volatility: mixture `0.55 × EWMA(λ=0.965) + 0.30 × long-term
  (winsorized 1%/99%) + 0.15 × robust MAD`, bounded to `[5%, 150%]`.
  EWMA captures regime changes; the long term prevents a collapse over a calm
  window; MAD resists outliers. The standard deviations divide by `n`, not `n − 1`:
  0.2% less over 260 sessions.
- Trend: linear regression on the logarithm of the last 63 closes, bounded
  annualized slope, `r²` kept as a measure of structure.
- 21/63/126-session momentum, risk-adjusted 63-session momentum, drawdown from
  the highest point, order-1 autocorrelation, excess kurtosis.
- Quality `q ∈ [0,1]`: sample, attestation rate, trusted sources, freshness
  (exponential decay over 10 days), calendar regularity; explicit penalties for
  demo or uncertain legacy data.
- Descriptive regime (`haussier`, `baissier`, `stress`, `neutre`, `indetermine`)
  that is **never** used as truth: it accompanies the analysis and triggers no
  action by itself. It requires a volatility that was actually measured.
  **Schmitt hysteresis** (adapted from Vibe-Trading, MIT): stress is declared as
  soon as the smoothed volatility path crosses 38% within the window, and is
  lifted only below 30%; the dead band [30%, 38%) removes flip-flopping around
  the threshold. The point threshold (snapshot ≥ 38%) and drawdown ≥ 20% remain
  independent triggers; a regime never entered in the path stays `neutre`. No
  future data is read: the path is backward-looking (non-centered moving
  average).

## 3. Fat-tailed predictive distribution

At horizon `h` (in sessions), with `σ_h = σ_annual × √(h/252)`:

```
mu = [ tanh(1.6 × score) × 0.11 × (h/90)^0.72
     + annualized_slope × (h/365.25) × 0.25 × r² × (0.35 + 0.65 q)
     − 0.25 × ρ₁ × last_return ]
     × (0.30 + 0.70 q) × (0.45 + 0.55 coverage)
   − 0.5 σ_h² × (0.5 + 0.5 q)          # volatility drag
```

- **Student-t rather than normal**: the degrees of freedom are estimated from
  the excess kurtosis of daily returns (`12 − 1.5 × kurt`, bounded
  `[4, 24]`), then **increased with the horizon** (`6 + 1.6√h`) because temporal
  aggregation brings the central quantiles closer to the normal law. The extreme
  tails stay fat; the P10–P90 interval is no longer artificially narrowed by a
  daily kurtosis that does not apply at 90 sessions.
- **Variance scaling**: `s = σ_h √((ν−2)/ν)`, so that the Student-t has the same
  variance as the modelled process.
- **Parameter uncertainty** added in quadrature:
  `σ_h² × (0.04 + 0.32(1−q) + 0.18(1−coverage) + 0.15·[volatility not measured])`.
- **Empirical interval correction** (see §4): `[p10, p90]` is widened or
  tightened, never by more than 30%.
- `p50 = reference × e^mu`; levels rounded and strictly ordered even on very
  small prices.
- **`mean_return_pct` ≠ P50**: `mean_return_pct` is the **lognormal** mean
  `e^(mu + σ²/2) − 1`, a matched moment, not the exact expectation of the
  predictive Student-t (whose moment generating function does not exist, its
  tails being heavier than lognormal). `p50` is the model median
  (`reference × e^mu`). The two figures answer different questions and are never
  interchanged; the projection in euros (`expected_return_pct`) follows the
  median, not the lognormal mean.
- Scenarios: probabilities derived from `P(return > 0)` of the shifted
  Student-t, weighted by quality, normalized to 1 and bounded individually.
- **Confidence**: `0.40 × heuristic(quality, coverage, lessons)
  + 0.60 × P(correct direction)` from the distribution, then passed through the
  Platt calibrator if the sample is sufficient. Confidence is therefore no
  longer an arbitrary score: it is tied to the probability that the sign of the
  forecast is correct.

## 4. Leakage-free empirical calibration

- Time weighting: **240-day** half-life (`exp(−ln2 × age / 240)`).
- **Regularized Platt calibrator**: `P(direction) = σ(a·logit(p) + b)`, fitted
  by damped Newton with regularization toward the identity `(a,b)=(1,0)`, final
  shrinkage `n/(n+25)` and the identity imposed below 20 observations.
  Probabilities stay within `(0.001, 0.999)`.
- Diagnostics: Brier, log-loss, Brier skill against the base rate, ECE/MCE,
  binned reliability curve.
- **Interval calibration** (ADR-044): on the forecasts of the market model replayed
  on the past prices of **all stocks together**, resolved before the forecast, the
  standardized error `|realized − p50| / half-width` is measured. The scale is the
  80% weighted quantile, shrunk toward 1 according to `n_eff/(n_eff+20)`. At least
  50 replays; when there are more than 1,500, an even share of 1,500 among those
  of the last four years.
  - **The median is never shifted.** Its past error was used until 2026-12-24 and
    made it worse.
  - **Prudence asymmetry**: widening is treated as less risky than tightening;
    tightening is reduced (factor 0.4) and capped at 10%. With at least
    100 effective replays, it is not reduced, and capped at 30%.
  - **Regime conditioning**: each sample is weighted by the similarity between
    its implied volatility (deduced from its P10–P90 width) and the current
    volatility, with an exponential kernel of width 0.45 in log. A sample from a
    very different regime no longer dictates the scale.
- **Scope hierarchy of the confidence**: `ticker_horizon` if there are at least 20 outcomes for
  the same stock/horizon pair, otherwise `regime` if at least 30 in the regime,
  otherwise `global`. The scope used is exposed in `forecast.calibration_scope`.

## 5. Selection and hierarchical risk parity (HRP) allocation

0. **Diversified selection**: robust multifactor ranking (median/MAD z-scores,
   explicit coverage of absent factors), then greedy selection penalized by
   sector concentration **and** by average correlation with the stocks already
   retained. Correlation is computed only on the common tail of attested
   returns; without history, no penalty is invented. Selection diagnostics are
   kept.
1. **Strict alignment** of dates: covariance returns are computed only on the
   sessions common to the retained stocks.
2. **Covariance shrunk** toward its diagonal (25% by default) to stabilize small
   samples; the matrix is made positive definite on the diagonal.
3. **HRP**: distance `√((1−ρ)/2)`, single-linkage agglomerative clustering,
   quasi-diagonalization, recursive bisection by inverse variance.
   `inverse_volatility_fallback` if fewer than 5 common observations.
4. **Score tilt**: `w_i × exp(1.0 × z_i × 0.55)` with bounded `z`, attenuated
   according to the risk level, then an 85/15 mix with inverse volatility.
5. **Constraints**: cap per position and per sector, applied by **alternating
   projections** onto the intersection (simplex ∩ individual bounds ∩ sector
   caps). The final residuals are measured and exposed in
   `constraint_residuals`; a single sequential pass could previously leave a
   sector at 57% for a 55% target. When the two caps leave no room for the whole
   portfolio (one stock alone in its sector and three in another, 25% each and
   45% per sector, hold 70%), the cap per position comes first and the cap per
   sector is raised to the smallest feasible value, which the report states.
   Until 26 December 2026 the rest went to the lone stock: 50% of a "low risk"
   portfolio, under a report that announced 25%.
6. **Diagnostics**: HRP order, HRP weights, effective number of bets, HHI, risk
   contributions, sector exposures, estimated portfolio volatility and
   comparison with the target (without invented leverage), **diversification
   ratio** (`DR = mean(σ_i) / σ_p`, ≥ 1, from Vibe-Trading, MIT) and
   **reference inverse-volatility weights** on the same sample; descriptive,
   never scored (ADR-010).
7. **Simple reference rules**: `equalVolatilityWeights` (weights ∝ 1/σ) and
   `equalRiskContributionWeights` (multiplicative iteration
   `w_i ← w_i · (V/n)/RC_i`, inverse-volatility seed, stop at `max|RC_i −
   V/n| < 10⁻⁹` or 500 iterations, deliberate inverse-volatility fallback). They
   serve as a gauge in the benchmark: every advanced allocation is judged
   against these free rules, not only against the old rule.

## 6. Recalibration of the seven layers

- Strict block if `n < 30` attested outcomes in the regime.
- Time weighting (240-day half-life) **and** weighting by signal strength
  (`|direction| × intensity × seriousness × source confidence`), without double
  counting the direction.
- Accuracy compared with **chance for this layer** (ADR-050): a layer that says "up"
  with a frequency `c` in a market that rises with a frequency `u` is right
  `u × c + (1 − u) × (1 − c)` of the time without any skill. The accuracy is shrunk
  toward this value: `(weighted hits + 12 × chance) / (total weight + 12)`.
- **Each result counts once**: the adjustment is multiplied by the share of the
  results that are newer than the last recalibration.
- Adjustment bounded to ±0.03 per cycle, then normalized to a sum of **exactly** 1
  by the largest remainder method. The weights stay within `[0.05, 0.35]`, also after
  this normalization.
- Each layer exposes `effective_observations`, `brier`, `brier_skill_score`,
  `calibration_error`; the historical `recalibrateWeights(db, options)` contract
  is unchanged and delegates to this implementation.

## 7. Backtest and recalibration

- Reconstruction on attested closes only, common dates.
- Optional rebalancing (`none`, `daily`, `monthly`, `quarterly`, `annually`)
  with a flat cost in basis points on every purchase and on every sale. Until 25 December
  2026 (`aegis-backtest-2.0.0`), a rebalancing only paid for what it bought. The turnover
  shown is half of what is exchanged. The strategies and their test of robustness add the taxes on purchases
  ([rates and rules](PURCHASE-TAXES.md)).
- Metrics: total return, CAGR (≥ 365 days), annualized volatility (≥ 20 regular
  returns), Sharpe and Sortino if a risk-free rate is provided (ADR-027), drawdown, Calmar,
  historical VaR/CVaR, tail ratio, Ulcer index, best and worst days, positive
  months, turnover.
- Deterministic moving block bootstrap (seed derived from the allocation and the
  dates) for the 90% confidence intervals.
- Limitations are generated dynamically: dividends not modelled, partial costs,
  look-ahead and selection biases, unconverted currencies, demo data, portfolio
  volatility above target.

## 8. Enriched scorecard

`computeCalibrationScorecard` keeps all its historical fields and adds:

- `log_loss_mean`, `brier_skill_score`, `expected_calibration_error`,
  `maximum_calibration_error`, `base_rate`, `mean_probability`;
- `calibration_curve` (reliability curve);
- `interval_metrics`: normalized Pinball P10/P50/P90, Gneiting–Raftery interval
  score, mean width, coverage, 73–87% target;
- `coverage_by_horizon`;
- `layer_performance`: accuracy weighted by signal strength, shrunk, with status
  `échantillon_insuffisant` (insufficient sample) below 10 signals;
- `windows` enriched with a log-loss per 3/6/12-month window.

## 9. Reproducible benchmark

`node scripts/benchmark-algorithm.js [--json]` generates a deterministic
synthetic market (Student-t, three persistent volatility regimes injected into
prices, heterogeneous betas) and compares the historical rules with the v2
rules. Results (846 forecasts at 90 sessions, 41 allocation windows, seed
20261202):

| Measure | Old rule | v2 | Reading |
|---|---|---|---|
| P10–P90 coverage (80% target) | 51.2% | 64.7% | +13.5 pts toward the target on a regime market |
| Normalized interval score | 75.76 | 65.79 | −13% (lower = better) |
| Normalized pinball | 5.207 | 4.851 | −7% |
| Mean P10–P90 width | 31.3% | 39.4% | +26% width: the price of honest coverage |
| MAE on P50 | 16.09 | 15.95 | Absolute error slightly reduced |
| RMSE on P50 | 19.51 | 19.45 | Squared error stable |
| Directional hit rate (P50) | not applicable¹ | 56.2% | The old rule makes no call (P50 = reference) |
| Stability (half-sample gap) | 5.4 pts | 8.8 pts | Coverage 60.3% → 69.0% between halves |
| Coverage by regime (v2) | — | calm 47.2% / moderate 72.4% / stress 65.3% | The calm regime under-covers: volatility drifts |
| Realized portfolio volatility | 25.65% | 23.23% | −9% |
| Mean maximum drawdown | −15.39% | −14.00% | +9% (shallower) |
| Mean annualized return | 6.69% | 7.63% | +14% (synthetic series only) |
| Mean Sharpe | 0.352 | 0.427 | +21% |
| Mean Sortino | 0.768 | 0.901 | +17% |
| Mean Calmar | 2.252 | 2.531 | +12% |
| Maximum risk contribution | 32.29% | 30.96% | −4% |

**Simple reference rules** (added from Vibe-Trading, MIT, on the same 41
windows):

| Rule | Sharpe | Contribution dispersion | Mean turnover between windows |
|---|---|---|---|
| Greedy equal weighting (old) | 0.352 | 6.98 | 0.138 |
| Constrained HRP (v2) | 0.427 | 9.42 | 0.082 |
| Inverse volatility | 0.330 | 0.80 | 0.005 |
| Equal risk contribution (ERC) | 0.334 | 0.00 | 0.005 |

Honest reading: on this bench, HRP gets the highest Sharpe **and** the lowest
turnover of the "smart" rules, but the simple rules equalize risk contributions
almost perfectly (dispersion ≤ 0.8 pt against 9.4) at near-zero turnover. The
95% bootstrap CIs of the Sharpe ratios all overlap (v2 [−0.157, 0.974], inv-vol
[−0.200, 0.841], ERC [−0.215, 0.877]): **no Sharpe difference is statistically
established**. Turnover between windows (0.5 × Σ|Δw|, Vibe-Trading convention)
measures rebalancing frenzy: greedy equal weighting turns over 1.7 times more
than HRP, and HRP turns over 17 times more than the quasi-static rules (inverse
volatility, ERC).

The 5-window chronological walk-forward (Vibe-Trading concept) exposes coverage
per window and a consistency rate (share of windows whose coverage holds the
target − 10 pts): temporal stability is described window by window, not only by
a gap between halves.

¹ The old rule sets P50 to the reference price: it predicts no direction, so the
hit rate is `null` (not 0).

These figures come from **synthetic data**: they measure the statistical quality
of the intervals, the error on P50 and the dispersion of risk, not
profitability. Walk-forward calibration remains unfavorable on this bench
(coverage 69.7% but interval score 78.3 > 65.8 without calibration): the `CAL_*`
defaults are therefore left at their values and this limit is documented
(`docs/BENCHMARKS.md`, `docs/STATUS.md`).

## 10. Accepted limits

- No model forecasts an unannounced regime break: calibration can delay the
  widening of the bands, hence the prudence asymmetry.
- Forecasts remain conditional on the quality of the available data; incomplete
  layer coverage reduces the drift, not the candor.
- HRP optimizes the dispersion of risk, not expected return; the score tilt can
  locally degrade risk parity, which is measured. The benchmark indeed shows a
  higher contribution dispersion with HRP (9.42 pts) than with equal weighting
  (6.98 pts), and much higher than with the simple reference rules (inv-vol
  0.80; ERC 0.00), while maximum contribution, volatility and turnover fall: no
  single indicator summarizes the quality of an allocation, and HRP's Sharpe
  advantage over the free rules is not statistically established (overlapping
  CIs, `BENCHMARKS.md` §3.3).
- The backtest is retrospective and suffers from look-ahead bias; it replaces
  neither paper trading nor real out-of-sample validation.
- Any improvement must be judged on the scorecard (coverage, Brier, log-loss,
  Pinball) and not on a single outcome.
