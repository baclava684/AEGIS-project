# Before / after benchmarks

- **Date**: 2026-12-02 (Phases 2 and 8 of the ten-phase plan)
- **Update**: 2026-12-03: §7 added (multi-DGP robustness, real data,
  calibration, volatility estimators, VaR validation) and §3.1/§3.3 corrected.
  **§1 to §6 describe a single-seed bench; read §7 before drawing any conclusion
  from them.**
- **Command**: `npm run benchmark:algorithm` (or `--json`)
- **Reproducibility**: seed 20261202, 100% synthetic data, no real market data.

## 1. Method and two distinct comparisons

Two things change between the initial and final states of the bench:

1. **The added metrics** (MAE, RMSE, hit rate, stability, by regime,
   Sharpe/Sortino/Calmar): *neutral*. Verified by a neutrality check: the bench
   with the original DGP and the new metrics reproduces
   `/tmp/baseline-bench.json` **identically** (only `generated_at` and the new
   fields differ; 0 difference on all existing metrics).
2. **The DGP fix** (P0-1): *deliberately not neutral*. The three-regime
   `volatilityPath` is now actually injected into prices. The synthetic market
   is harder (the regimes really exist).

Consequently:

- **Primary comparison**: old rule vs v2 rule *within the same run* (same market,
  same sample). This is the valid measure of the improvements.
- **Before/after comparison across runs**: the figures from the original bench
  remain documented (§2) but are not comparable in absolute terms with those of
  the fixed bench: the market changed, not only the model.

## 2. Before (original DGP, `/tmp/baseline-bench.json`)

846 forecasts at 90 sessions, 41 allocation windows.

| Measure | Old rule | v2 |
|---|---|---|
| P10–P90 coverage | 91.73% | 82.51% |
| Pinball | 3.9266 | 3.9675 |
| Interval score | 57.5175 | 56.3793 |
| Width | 51.5556 | 43.6572 |
| Realized volatility | 26.978% | 22.362% (HRP) |
| Maximum drawdown | −14.67% | −12.616% |
| Max risk contribution | 33.423% | 31.689% |

## 3. After (DGP with real regimes; comparison within the same run)

### 3.1 Forecasting (846 forecasts, 90-session horizon)

| Measure | Old rule | v2 | Δ / reading |
|---|---|---|---|
| P10–P90 coverage (80% target) | 51.18% | **64.66%** | +13.5 pts toward the target |
| Interval score (↓ better) | 75.76 | **65.79** | −13.2% |
| Pinball (↓ better) | 5.207 | **4.851** | −6.8% |
| P10–P90 width | 31.29% | 39.43% | +26%: cost of honest coverage |
| MAE on P50 (↓ better) | 16.09 | **15.95** | −0.9% |
| RMSE on P50 (↓ better) | 19.51 | **19.45** | −0.3% |
| Directional hit rate | n/a¹ | **56.15%** | 846 directional calls |
| Stability (half-sample gap) | 5.44 pts² | 8.75 pts | 60.28% → 69.03% |

¹ The old rule sets P50 = reference price: it makes no directional call
(`hit_rate_pct = null`, never 0).
² The old rule's stability must be read together with its level:
48.46% → 53.90%, that is, *stable in under-coverage*. A small gap around a bad
level is not a virtue.

**Coverage by regime (v2)**, the measure requested for regime changes:

| Regime | n | v2 coverage | Interval score |
|---|---|---|---|
| Calm (0–40% of the calendar) | 180 | 47.22% | — |
| Moderate (40–70%) | 384 | 72.40% | — |
| Stress (70–100%) | 282 | 65.25% | — |

Honest reading: the model **under-covers in the calm regime** (47%): EWMA
volatility drifts downward but the band built before the transition stays too
narrow for what follows; it covers better as soon as volatility rises. This is
exactly the kind of weakness that regime injection makes visible and that the old
DGP hid.

> **Correction (2026-12-03, see §7.1).** This table covers **a single seed**.
> Over 12 independent seeds, mean calm coverage is **77.5%** (47.2% to 98.3%),
> compatible with the target: the "under-coverage in the calm regime" is **not**
> a property of the model but a fluke of this realization. The real defect is the
> **unannounced regime change** (σ underestimated by 40% when the horizon
> straddles a transition).

**Walk-forward calibration** (unchanged, `CAL_*` defaults kept): coverage 69.74%
but interval score **78.32** (worse than 65.79 without calibration) and RMSE
21.20 (worse than 19.45). 11 configurations of
`CAL_TARGET`/`CAL_LOCATION_MULT`/`CAL_SCALE_MULT` tested: all degrade the
interval score vs uncalibrated. **No calibration improvement is claimed**; the
defaults stay at 0.8 / 1.0 / 1.0.

### 3.2 Allocation (41 windows of 90 sessions, 6 strategies)

| Strategy | Volatility | Drawdown | RC dispersion | Max RC | Ann. return | Sharpe | Sortino | Calmar |
|---|---|---|---|---|---|---|---|---|
| Old (greedy EW) | 25.645% | −15.389% | 6.982 | 32.286% | 6.687% | 0.352 | 0.768 | 2.252 |
| EW same selection¹ | 25.645% | −15.389% | 6.982 | 32.286% | 6.687% | 0.352 | 0.768 | 2.252 |
| HRP same selection¹ | 24.035% | −14.359% | 10.693 | 38.171% | 7.291% | 0.424 | 0.896 | 2.519 |
| **v2 constrained HRP** | **23.225%** | **−13.997%** | 9.421 | **30.957%** | **7.633%** | **0.427** | **0.901** | **2.531** |
| Inverse volatility² | 24.511% | −14.862% | **0.797** | 17.738% | 5.862% | 0.330 | 0.738 | 2.283 |
| Equal contribution (ERC)² | 24.348% | −14.786% | **0.000** | **16.670%** | 5.834% | 0.334 | 0.744 | 2.271 |

¹ "Same selection" isolates the effect of allocation from the effect of
selection: the old→v2 difference is not a stock selection bias.
² Simple reference rules (Vibe-Trading, MIT) added when borrowing code: they ask
the question "does HRP beat free rules?". The answer on this bench: Sharpe is
highest with HRP, but the simple rules equalize risk contributions (dispersion
≤ 0.8 pt, max RC exactly 16.7% for 6 assets) at near-zero turnover; see §3.3.

**Δ old rule → v2**: volatility −9.4%, drawdown +9% (shallower), annualized
return +14.1%, **Sharpe +21.3%, Sortino +17.3%, Calmar +12.4%**, maximum RC
−4.1%.

**Documented counter-indication**: the dispersion of risk contributions
*increases* (6.98 → 9.42, +34.9%) while maximum RC and volatility fall, as
already noted in §10 of ALGORITHM.md. No single indicator summarizes the quality
of an allocation.

### 3.3 Significance of the differences (permutation test + bootstrap CI)

Methods adapted from Vibe-Trading (**MIT**, `agent/backtest/validation.py`),
coded in `scripts/benchmark-algorithm.js` (measurement layer only).
Deterministic draws (seed 20261202), additive fields (neutrality check: 0
difference on existing metrics).

**Forecasting: two-sided paired permutation** (signs, 2,000 draws, +1
Monte Carlo correction; 846 v2−old pairs, same run):

| Metric | Mean Δ (v2 − old) | p | Verdict |
|---|---|---|---|
| Interval score | −9.971 | **0.0005** | difference distinguishable from noise |
| Pinball | −0.356 | **0.0005** | same |
| MAE | −0.140 | **0.029** | same (5% threshold) |
| Coverage (0/1) | +0.135 | **0.0005** | same: coverage does change |

**Allocation: 95% percentile bootstrap CI of the mean Sharpe** (2,000 resamples
with replacement, 41 windows):

| Strategy | Mean | 95% CI |
|---|---|---|
| Old (greedy EW) | 0.352 | [−0.226, 0.888] |
| v2 constrained HRP | 0.428 | [−0.157, 0.974] |
| HRP same selection | 0.424 | [−0.181, 0.945] |
| Inverse volatility | 0.330 | [−0.200, 0.841] |
| Equal contribution (ERC) | 0.334 | [−0.215, 0.877] |

> **Correction (2026-12-03, see §7.1).** The four forecasting p-values above are
> **invalid**: 846 pairs are not 846 independent observations (90-session
> horizon, step of 5 → 17 overlaps per observation; 6 stocks share a market
> factor). With blocks of contiguous dates, the median p-value over 12 seeds goes
> from 0.005 to **0.37**. The interval score difference remains real but is
> **not** established as significant.

**Honest reading**: the CIs of the five strategies **overlap widely**. Over 41
windows, the Sharpe difference between the old rule and v2 is **not**
distinguishable from noise at this confidence level, and the simple rules are
just as indistinguishable. The Sharpe/Sortino/Calmar gains of §3.2 are observed
differences in means, not statistically established differences. This is exactly
the intended use of these methods: not to over-interpret a 41-window bench. The
differences in **risk** (volatility, drawdown, max RC) and **interval score**
remain the solid conclusions.

### 3.4 Turnover and walk-forward (measures added through code borrowing)

**Turnover between consecutive windows**, Vibe-Trading (MIT) convention,
`0,5 × Σ|w_t − w_{t−1}|`, first window excluded:

| Strategy | Mean turnover |
|---|---|
| Old (greedy EW) | 0.1375 |
| HRP same selection | 0.2225 |
| **v2 constrained HRP** | **0.0820** |
| Inverse volatility | 0.0048 |
| Equal contribution (ERC) | 0.0049 |

Constrained HRP divides the old rule's churn by 1.7; the simple rules are
quasi-static (17 times less turnover than HRP). Turnover is a hidden cost: on
real data, every unit of `0,5 × Σ|Δw|` is paid in fees.

**5-window chronological walk-forward** (Vibe-Trading concept, MIT,
`agent/validation.py`), P10–P90 coverage per window:

| Model | Windows | Coverage per window (%) | Consistency¹ |
|---|---|---|---|
| Old rule | 5 | 47.1 / 32.4 / 81.2 / 25.3 / 70.5 | 40% |
| v2 | 5 | 50.0 / 56.5 / 85.3 / 39.4 / 92.8 | 40% |
| calibrated v2 | 5 | 47.7 / 60.0 / 97.7 / 44.7 / 99.4 | 40% |

¹ Share of windows whose coverage holds the target minus 10 points (≥ 70%).
**Honest result**: the gap between halves (8.8 pts) masked a much stronger
temporal heterogeneity: v2 coverage swings from 39% to 93% depending on the
window, and none of the three models exceeds 2 windows out of 5 above the
threshold. Temporal stability remains an open point
(`docs/archive/LIMITATIONS-ROADMAP.md`), now *measured* instead of estimated.

### 3.5 Returns: methodological caution

The returns, Sharpe, Sortino and Calmar above are computed on **deterministic
synthetic series**. They serve to compare strategies *with each other* on the
same sample, not to claim performance. The mission rule stands: **never select on
historical return alone**; the bench imposes the (risk, return) pair and the
coverage metrics first.

## 4. Backtest comparison

| Comparison | Result |
|---|---|
| Old rule vs v2 (same run) | v2 wins on coverage, interval score, pinball, MAE, RMSE; greater width (expected) |
| Greedy allocation vs constrained HRP (same selection) | HRP better on the 4 risk metrics and the 4 return/risk metrics |
| EW vs HRP (same stocks) | Isolates allocation: HRP improves vol, DD, Sharpe, Sortino, Calmar |
| Calibration vs no calibration | **Calibration loses** on interval score and RMSE; defaults unchanged |
| Stability by regime | New measure: under-coverage in the calm regime identified |

## 5. Timing and regression

| Step | Before | After |
|---|---|---|
| `npm test` | 82/82, 41.1 s | 92/92 (2026-12-02) → **225/225** (2026-12-03) |
| Benchmark | 12.2 s | ~15 s (2026-12-02) → **3.3 s** after the O(n² log n) fix in `buildMarketFeatures` (bit-identical output) |
| `npm run verify:all` | green | **green** (lint, contracts, tests, build, smoke) |
| Neutral benchmark (frozen DGP) | — | **identical to the baseline** (check): 8 additive keys, 0 removals, 0 changes |

## 6. What is not demonstrated

- No real profitability, no market edge (synthetic data).
- No calibration gain (proven negative, documented).
- No improvement of the production scorecard (not extended; see
  `docs/archive/LIMITATIONS-ROADMAP.md`).
- ~~Coverage < 80% in the calm regime remains open~~ — **rectified**:
  single-seed artifact (§3.1, §7.1).

---

## 7. Independent validation (2026-12-03)

§1 to §6 rest on **one synthetic market, one seed, 846 dependent forecasts**.
This section confronts them with independent evidence.
Full reports: `docs/benchmarks/*.json`. Defect details: `docs/archive/AUDIT-2026-12-03.md`.

### 7.1 Multi-DGP robustness — `scripts/benchmark-robustness.js`

12 seeds (20261202 + i·7919), horizon 90, step 5, 2,000 draws, blocks of 18
contiguous dates. Coverage in % (mean ± standard deviation [min; max]):

| DGP family | v2 coverage | Old coverage | v2 IS | Old IS | v2 wins | p(block) < 0.05 | median p(block) |
|---|---|---|---|---|---|---|---|
| Regimes | 72.1 ± 11.3 [52.6; 87.7] | 63.6 ± 11.6 [46.1; 81.1] | 74.40 ± 29.87 | 79.55 ± 33.06 | 10/12 | 1/12 | 0.37 |
| GARCH(1,1) | 80.8 ± 4.9 | 80.9 ± 5.9 | 42.97 ± 17.36 | 42.84 ± 18.67 | 3/12 | 2/12 | 0.53 |
| Jumps (Merton) | 74.9 ± 7.2 | 75.7 ± 10.4 | 60.58 ± 7.71 | 60.70 ± 8.78 | 5/12 | 2/12 | 0.56 |

**Conclusion**: v2's advantage over the old rule is **specific to the regime
DGP** and is not significant in any family. The naive p-values of §3.3 (0.0005)
overstate certainty by a factor of ~75.

Coverage by regime (mean over 12 seeds, regime DGP):

| Model | Calm | Moderate | Stress | Dispersion (standard deviation over 12 seeds) |
|---|---|---|---|---|
| v2 | 77.5 | 71.8 | 69.0 | ± 11.3 |
| Old | 77.4 | 63.7 | 54.8 | ± 11.6 |
| calibrated v2 (walk-forward) | 78.5 | 77.4 | 80.6 | **± 5.1** |

Walk-forward calibration **stabilizes coverage** under regime changes (standard
deviation divided by 2.2) but **degrades the interval score** under GARCH (47.38
against 42.97) and under jumps (65.19 against 60.58). It is not enabled by
default.

### 7.1 bis Risk figures out of sample — `scripts/benchmark-risk-forecasts.js`

Report: [Does the Risk page underestimate the risk?](research/RISK-FORECASTS-2026-12-23.md).

### 7.2 First bench on real data — `scripts/benchmark-real-data.js`

`plotly/datasets` `all_stocks_5yr.csv` (MIT), 498 stocks, 2013-02-08 →
2018-02-07, sha256 `6aea253c…`. **Non-overlapping** horizons, 2,000 draws.

| Horizon | Dates | v2 coverage [95% CI] | v2 IS | Old IS | ΔIS | p(block) | P50 direction |
|---|---|---|---|---|---|---|---|
| 30 d | 33 | 82.14% [78.4; 85.6] | 28.40 | 30.84 | −2.40 | **0.001** | 46.5% |
| 90 d | 11 | 82.53% [75.7; 87.2] | 49.11 | 55.61 | −6.35 | 0.146 | 47.1% |
| 180 d | 5 | 84.19% [80.6; 87.5] | 70.66 | 92.06 | −21.05 | 0.455 | 45.3% |

- On real data, v2 **covers slightly more than the target** (82-84% for 80%) and
  beats the old rule at all horizons; the difference is significant only at 30
  days (insufficient power at 90 and 180 d).
- The **directional hit rate of P50 is worse than chance** (45-47%): with a zero
  composite score, the neutral drift produces a systematic bearish bias. This is
  the measured manifestation of defect A7 (composite score never validated).
- **Survivorship bias**: only stocks present in the index at the end of 2018 are
  included. These figures are optimistic and not generalizable.

### 7.3 Walk-forward calibration on real data

| Horizon | Calibrated coverage | v2 coverage | Calibrated IS | ΔIS | p(block) |
|---|---|---|---|---|---|
| 30 d | 80.92% | 82.14% | 28.432 | +0.023 | 0.93 |
| 90 d | 82.14% | 82.53% | 48.068 | −1.087 | 0.53 |

Neutral on the interval score; brings coverage closer to the target at 30 d.
Combined with §7.1: calibration is a **coverage stabilizer under regimes**, not
an accuracy improvement. Defaults unchanged.

### 7.4 Experiment: 8 alternative volatility estimators, none retained

Same features, same projection; only the volatility changes. EWMA λ 0.94 / 0.90,
780 d long volatility, mean reversion ρ = 0.97 / 0.98, HAR-RV, GARCH(1,1),
conservative floor. ΔIS vs v2 (negative = better):

| Ground | Best candidate | ΔIS | p | Verdict |
|---|---|---|---|---|
| Real 30 d | v2 (reference) | — | — | EWMA, GARCH and floor **significantly worse** (p ≤ 0.004) |
| Real 90 d | reversion ρ = 0.97 | −0.66 | 0.22 | not significant |
| Real 180 d | reversion ρ = 0.97 | −0.54 | 0.31 | not significant |
| Regimes × 12 | floor | −0.97 (mean) | 2 sig. gains / 1 sig. loss | not robust |
| GARCH × 12 | EWMA 0.94 / long 780 d | −0.27 | 2/12 sig. | contradicted by real 30 d |
| Jumps × 12 | HAR | −0.59 | 1/12 sig. (against) | not robust |

**Decision**: v2 estimator kept. An estimator that wins on one DGP and loses on
the others is not an improvement.

**Checked again on 26 December 2026.** Compared with SciPy, the GARCH fit of these
runs stopped far from the best likelihood on 6 real series of 32 (up to 19
points): the candidate could have been rejected unfairly. The fit now reaches the
best likelihood on all 32, and the experiment was run again on the same file:

| Horizon | v2 IS | GARCH IS, former fit | GARCH IS, best fit | ΔIS vs v2, best fit | p(block) |
|---|---|---|---|---|---|
| 30 d | 28.385 | 29.124 | 29.484 | +1.098 | 0.001 |
| 90 d | 49.210 | 50.428 | 51.291 | +2.092 | 0.036 |
| 180 d | 70.434 | 72.449 | 73.940 | +3.511 | 0.063 |

The rejection holds, with a wider margin. The two synthetic families of the table
above were not run again with the new fit.

### 7.5 Risk model validation — `src/engine/riskModel.js`

Rolling historical VaR (250 d, 95%) confronted with realized returns, now exposed
in `methodology.risk_metrics.var_model_validation`:

| Test series | Exceedances | Expected | Kupiec p | Verdict |
|---|---|---|---|---|
| iid Gaussian, σ = 1.2% (1,250 obs.) | 58 | 62.5 | 0.55 | model accepted (green zone) |
| Volatility × 5 mid-sample | 90 | 62.5 | 0.0008 | model **rejected**: detects the inadequacy |

No-leakage test: a shock at position `t` does not enter the VaR judged at `t`.

### 7.6 Performance

| Measure | Before | After |
|---|---|---|
| `buildMarketFeatures` (600 rows) | 11.41 ms/call | **1.66 ms** (×6.9) |
| Real bench 30 d (498 stocks, 2,000 draws) | 191.0 s | **33.0 s** |
| Real bench 90 d | 61.2 s | **10.6 s** |
| Real bench 180 d | 27.6 s | **4.7 s** |
| Historical benchmark | 12.0 s | **3.3 s** |

Bit-identical output: identical SHA-256 over 35 feature sets; interval score and
coverage of the real bench unchanged to the fourth decimal.

### 7.8 Predictive value of the composite score tilt — `scripts/experiment-signal.js`

> **Fix 2026-12-21**: the per-model balanced accuracies below read the call direction of the `neutre`
> (neutral) model for all models (defect fixed). Overall hit rates and permutation tests are not affected.
> Corrected measurement, on the Paris database (10 years) and with block CIs:
> `docs/research/DIRECTION-REPORT-2026-12-21.md`.

The bench evaluates `compositeScore = 0`. In production, when only quotes are
available, layer 6 is the only active one: the score equals
`clamp(mom30 × 5, ±0,85)` and coverage `0,137`. **Isolated** effect of this tilt
(same features, same coverage), 498 stocks, non-overlapping horizons:

| Horizon | ΔIS (tilt) | p | Δ directional hit rate | p | Rank IC | p (block sign) | Bullish base rate |
|---|---|---|---|---|---|---|---|
| 30 d | +0.213 | 0.097 | +5.8 pts | 0.0075 | +0.001 | 0.97 | 59.0% |
| 90 d | +0.011 | 0.97 | +11.1 pts | 0.0039 | +0.043 | 0.42 | 64.2% |
| 180 d | +0.316 | 0.50 | +12.8 pts | 0.0625 | +0.037 | 0.63 | 65.9% |

The directional hit rate improves significantly, **but**:

| Check | Result at 30 d |
|---|---|
| Rank IC tilt → return | +0.001 (p 0.97): no ranking at all |
| Bullish dates (26): balanced accuracy | 45.9 → 54.1% with the tilt |
| Bearish dates (7): balanced accuracy | **57.2 → 49.7%**: the effect reverses |
| Trivial "always bullish" rule | 59.0%: above all models |

On synthetic DGPs without momentum (3 families × 12 seeds), the mean IC is
+0.005 / +0.016 / −0.000 and balanced accuracy moves by +1.7 / +2.2 / −2.4 pts: a
world without signal produces differences of the same magnitude.

**Conclusion of the 2026-12-03 experiment**: the directional gain is an artifact
of the market's upward drift, not predictive value. `compositeScore = 0` is
justified in the bench; at that date, no production change was applied.

**Update of 2026-12-14**: the production `secteur` (sector) layer was
neutralized by ADR-013. It used the stock's individual momentum and is not
reactivated until a relative sector signal has passed independent validation.

### 7.9 Strategy risk constraints: three defects fixed

| Defect | Before | After |
|---|---|---|
| A11: drawdown target | 5% max drawdown → position cap **45.5%**; 35% → 21% | 5% → **21%**; 35% → 45.5% |
| A12: selection correlation | pairing by index: +1 on a pair whose real correlation is −1 | common dates: −1, no penalty |
| A13: published cap | requested cap published (21%) while 25% was applied | effective cap published + explicit limitation |

Tests: `tests/34-strategy-constraints.test.js` (they fail against the
previous behavior).

### 7.10 What remains undemonstrated

- Any **directional predictive** edge: the composite score is never measured
  (§A7) and P50 is biased downward on real data.
- Any robustness in a bear market: the real 2013-2018 window is a bull market;
  synthetic DGPs are not markets.
- The non-significant real differences at 90/180 d **do not demonstrate** the
  absence of a difference (11 and 5 independent blocks).
- No result constitutes investment advice.

### 7.11 Synthetic bench of the event-driven simulator — `scripts/benchmark-simulation.js`

Purpose: check the new simulator end to end (causality, costs, walk-forward,
baselines, regimes, bootstrap). **This is not a market result**: the DGP is
synthetic, OHLC are derived from closes and volume is constant. Full report:
`docs/benchmarks/event-simulation-synthetic.json`.

- Data: 6 assets, 572 sessions (2020-01-02 → 2022-03-11), seed 20261202,
  fingerprint `38d825f62e31593f…` (full SHA-256 in the JSON).
- Base costs: 5 bps fees + 5 bps slippage, participation ≤ 10%, weight ≤ 50%,
  risk-free rate 0 (an explicit choice of the bench).
- Walk-forward: 4 folds, 200 training sessions, 80 test sessions, embargo 5,
  expanding window.

| Strategy | Full-sample return | Sharpe | Max DD | Chained OOS return | OOS Sharpe | OOS max DD |
|---|---:|---:|---:|---:|---:|---:|
| Equal-weight buy-and-hold | 13.95% | 0.358 | −37.04% | −2.32% | 0.081 | −36.73% |
| Monthly equal weighting | 14.23% | 0.363 | −36.64% | −2.41% | 0.078 | −36.79% |
| 63 d momentum top 2 absolute | 42.60% | 0.818 | −15.73% | 17.47% | 0.621 | −17.20% |
| 63 d inverse volatility | 9.86% | 0.298 | −34.69% | −1.40% | 0.098 | −34.82% |

Sharpe recomputed on 2026-12-23 with the arithmetic definition; earlier figures in [ADR-027](adr/027-one-definition-of-sharpe-and-sortino.md). It can be
positive with a negative return: the mean of the daily returns ignores the loss caused by volatility.

Cost sensitivity of monthly equal weighting:

| Scenario | Return | Fees | Turnover |
|---|---:|---:|---:|
| Zero | 14.45% | 0 | 169.93% |
| Base | 14.23% | 83.10 | 170.52% |
| High (25 bps + 25 bps + 1 fixed, volume 2%) | 13.27% | 562.78 | 170.98% |

The block bootstrap (20 sessions, 500 draws) of equal weighting gives a median
return of 12.63%, 95% CI **[−32.44%; +121.33%]**: the sampling uncertainty is
very large and forbids concluding any superiority.

**Reading**: on this particular DGP, top-2 momentum does better than the
baselines, including out of sample. This **does not demonstrate** an exploitable
momentum premium: a single DGP, no significance test between strategies,
simplified OHLC/volume, no real market. The result serves as a check of correct
operation and as a comparison point for future multi-DGP experiments.

### 7.12 Taking the coming dividend off a forecast: not kept — `scripts/experiment-dividends.js`

A price falls by its dividend on the ex-dividend day, and a forecast says nothing of it. At first sight this is a defect: among the stocks of a same day, those that pay a dividend before the
term end lower, by about half of the dividend (slope −0.53). Taking the dividend off the three values was therefore tried on the replayed forecasts at three months: 21,992 forecasts of real
stocks of Paris since 2023, of which 3,106 with a dividend expected from the year before. Loss: mean of the quantile losses of P10, P50 and P90; errors grouped by quarter of issue.

| Taken off | Change of the loss | t |
|---|---:|---:|
| Half of the expected dividend | +1.74 % | 2.0 |
| The expected dividend | **+6.55 %** | 3.5 |
| The dividend really paid, which nobody knew | +3.01 % | 2.1 |

The loss **increases**, even with a dividend known in advance. The central value is already in its place before a dividend: 49.9 % of the prices end below it, against 36.7 % once the dividend
is taken off. The difference comes from the other stocks, which ended higher than forecast in these years of rise. 2023 and 2024 are neutral, 2025 and 2026 clearly worse.

**Decision**: the model does not change. To be tried again with a falling market in the data, or if the drift of the model changes. Limits: stocks still listed today, dividends from one source,
one horizon.

### 7.13 Volatility and trend on prices adjusted for dividends: too small a gain to change the model

The fall of an ex-dividend day counts as a move of the market in the volatility. After a dividend above 12 % of the price (18 cases in four and a half years on some 240 stocks), the interval
is 58 % wider for ten days, then 27 %; below 8 %, less than 15 %. The forecasts of 290 stocks since 2022 were replayed twice, on the prices as they are and on `adj_close`, and judged on the
real price (16,101 forecasts, errors grouped by quarter):

| Forecasts issued | Number | Change of the loss, width alone | t | All three values | t |
|---|---:|---:|---:|---:|---:|
| all | 16,101 | −0.07 % | −3.2 | −0.04 % | −1.1 |
| within 3 months of a dividend of 3 to 5 % | 1,022 | +0.37 % | 1.7 | +0.45 % | 1.6 |
| within 3 months of a dividend of 5 to 8 % | 557 | −1.41 % | −6.7 | −0.86 % | −2.1 |
| within 3 months of a dividend above 8 % | 186 | −2.31 % | −2.1 | −2.56 % | −1.5 |

**Decision**: the model does not change. The gain is real after a large dividend and hardly exists elsewhere, while a new version of the model starts its calibration again from nothing. To be
taken up with the next change of the volatility, on the width alone.

## 8. Discovery engine (2026-12-03)

Bench: `npm run benchmark:discovery` (`scripts/benchmark-discovery.js`), raw
results in `docs/benchmarks/discovery-benchmark-2026-12-03.json`.

### 8.1 Measurement conditions

| Item | Value |
| --- | --- |
| Node.js | v22.22.3 |
| Processor | Intel Xeon @ 2.60 GHz, **2 cores** |
| Total RAM | 3,940 MB |
| Platform | linux 6.1.158+ |
| Panels | deterministic synthetic (`src/engine/discovery/synthetic.js`), no market data |
| Measurements | best time over 1 to 3 repetitions, fixed seeds, RSS read at the end of each section |
| Run fingerprint | `42a61e1795daa903` (hash of the results excluding RSS) |

This bench measures **compute costs** and a **statistical calibration rate**. It
measures no market performance.

### 8.2 Features: before / after optimization

Feature computation was O(n × window) with an allocation per window. Rewritten in
O(n) (prefix sums for the moments, monotonic queues for the extremes, incremental
permutation entropy, memoized derived series) and numerical equivalence verified
against the naive implementations (max difference < 1e-9, no `null` shift).

| Measure (20 symbols × 400 bars = 8,000 bars, 93 features) | Before | After | Factor |
| --- | ---: | ---: | ---: |
| Total feature duration | 15,414.7 ms | **136.0 ms** | **×113.3** |
| Bars/s | 519 | 58,815 | ×113.3 |
| Feature values/s | 48,266 | 5,469,834 | ×113.3 |
| Most expensive feature | `parkinson_126`: 2,289.9 ms | `spectral_entropy_64`: 52.2 ms | ×43.9 |

Both measurements come from the same bench, before and after the rewrite (the
"before" is the first recorded pass of `scripts/benchmark-discovery.js`, kept in
the repository history).

### 8.3 Tree models: before / after

Isolated profiling (6,000 rows × 10 features, `RandomForestModel` 20 trees depth
6, `GradientBoostingModel` 20 trees depth 3):

| Model | Before | After | Factor |
| --- | ---: | ---: | ---: |
| Random forest | 12,607 ms | **157 ms** | **×80** |
| Gradient boosting | 5,286 ms | **113 ms** | **×47** |

Causes: splits by full sort at each node and O(n²) `splice` for boosting
sampling. Replaced by precomputed quantile histograms (one pass per node) and an
O(n) partial Fisher-Yates.

Quality check (2,000 non-linear rows, `sin(2a) + b²`):

| Model | Test R² |
| --- | ---: |
| Ridge (α = 0.01) | 0.022 |
| Random forest (40 trees) | 0.687 |
| Gradient boosting (60 trees) | 0.709 |

Speed therefore did not degrade quality: the trees remain clearly better than
linear regression on a non-linear relationship, and fixed-seed reproducibility is
tested.

### 8.4 Panel scaling and caches

| Panel | Cold | Warm cache | Rows/s (cold) | RSS |
| --- | ---: | ---: | ---: | ---: |
| 10 symbols × 500 d (5,000 bars) | 198.3 ms | 80.3 ms | 25,219 | 169.8 MB |
| 25 symbols × 500 d (12,500 bars) | 453.0 ms | 230.0 ms | 27,594 | 213.0 MB |
| 50 symbols × 500 d (25,000 bars) | 783.0 ms | 587.1 ms | 31,929 | 483.6 MB |

Per-row throughput is quasi-linear; RSS grows with the number of memoized series
(the LRU cache is bounded, but the dataset's feature matrices stay in memory).

Two distinct caches are measured:

- **Feature cache** (LRU per dataset × feature × symbol): a second pass over the
  same panel costs 80.3 ms instead of 198.3 ms (×2.5), and directly serves the
  resumption of a campaign.
- **Screening cache** (univariate tests per fold × feature, separate caps per
  input type): it avoids retesting the same features from one candidate to the
  next. With a shared cap of 256 entries, the cache was thrashed (279 entries
  needed for 93 features × 3 folds); separate caps removed this behavior.

### 8.5 Shared matrix vs per-candidate recomputation

Five candidates on a panel of 8,000 bars and 51 features:

| Approach | Total duration | Per candidate |
| --- | ---: | ---: |
| Shared feature matrix + cache | **364.3 ms** | 73 ms |
| Full recomputation of the matrix per candidate | 994.0 ms | 199 ms |

**Gain ×2.73**. This is the main scaling lever: without a shared matrix, every
trial pays for the full extraction.

### 8.6 Evaluation and backtest

| Measure | Value |
| --- | --- |
| Evaluation of one candidate (9,000 rows, 3 folds, selection included) | mean **300.7 ms** |
| Corresponding throughput | **199.6 candidates/min** (mean) |
| Backtest (25 symbols × 500 sessions, rebalancing) | 54.9 ms → **227,803 bars/s** |

The mean is pulled up by large-pool candidates (75–93 features): screening
correlates each candidate feature with the features already retained. Narrow-pool
candidates (2–12 features) go down to 60–110 ms.

### 8.7 Statistical calibration (detection vs false positives)

Identical protocol in both blocks: target aligned with execution
(`executionLag = 1`), disjoint validation window (30% of development),
purged/embargoed walk-forward, BY FDR, PSR/DSR with all trials, PBO, White
reality check, holdout **not consumed**. 16 symbols × 420 sessions, budget of 8
candidates, 3 search folds, 3 validation folds.

Block A: default configuration (horizon 5, long-only portfolio):

| World | Seeds | Experiments | Statistical detections | Validations | False positives / detection |
| --- | --- | ---: | ---: | ---: | ---: |
| No signal | 1–5 | 75 | 0 | 0 | **0%** |
| Injected lag-2 signal | 31, 32 | 30 | 4 | 1 | **50%** (1/2 runs) |

Block B: configuration aligned with the signal (horizon 1, long-short portfolio,
costs 3 + 1 bp):

| World | Seeds | Experiments | Statistical detections | Validations | False positives / detection |
| --- | --- | ---: | ---: | ---: | ---: |
| No signal | 1–3 | 45 | 0 | 0 | **0%** |
| Injected lag-2 signal | 31, 32 | 30 | 4 | 2 | **100%** (2/2 runs) |

Honest reading:

- The filter validates **no** candidate over 8 runs without signal (0/8 runs,
  0/120 experiments): no false positive observed on this sample.
- The generator injects a **lag 2** autocorrelation, not lag 1: with execution at
  the next close, a lag-1 signal bears on a move already realized before entry.
  Targets are now computed on the actually capturable window.
- The signal is detected statistically in both blocks, but **economic
  validation** (`portfolio_positive_after_costs`) succeeds only once out of two
  at horizon 5 / long-only: a positive IC is not enough to produce a positive
  Sharpe after costs.
- In the aligned configuration (horizon 1, long-short), both signal runs produce
  a validated candidate, still with no false positive on the null runs.
- These rates rest on 2 signal seeds: they check the calibration mechanism, not a
  general statistical power.

**Again on 26/12/2026**, version 1.1.0 of the study, with more seeds (`npm run benchmark:null-fpr -- --runs 60`, then `--world signal --runs 30`; budget and folds as above). "Before" is
version 1.0.1, run the same day on the same worlds:

| World | Configuration | Studies | Validate something, before | after | Pass the statistical tests, before | after |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| No signal | default (5 days, long only) | 60 | 2 | **0** | 5 | 1 |
| No signal | matched (1 day, long and short) | 60 | 1 | **0** | 5 | 1 |
| Signal | default | 30 | 21 | **24** | 30 | 30 |
| Signal | matched | 30 | 22 | **26** | 30 | 30 |

With 0 of 60, the true rate is below 6 % (Clopper-Pearson, 95 %).

### 8.8 What these measurements do not show

- No execution on real market data is included here; the "real data" bench (§7.2)
  concerns the forecasting engine, not discovery.
- Throughputs are those of a **2-core** machine; no multi-process parallelism is
  implemented, so no core gain is claimed.
- The "million experiments" is not reached: at a mean of 199.6 candidates/min, a
  campaign of 10,000 evaluations takes ≈ 50 minutes of pure compute, before
  independent validation. Any extrapolation beyond that is a projection, not a
  measurement.
- Calibration rests on 12 synthetic runs (8 null, 4 with signal): 0/8 false
  positives does not prove a zero false positive rate, only the absence of an
  observation on this sample. Detection rates rest on 2 signal seeds per block.
