# Comparison with reference implementations — metrics and HRP (2026-12-16)

Run outside the runtime (temporary Python venv); nothing is added to the dependencies of AEGIS.

## 1. Performance metrics ↔ quantstats 0.0.86 (Apache-2.0)

Source read: `quantstats/stats.py` (`sharpe`, `sortino`, `volatility`, `max_drawdown`, `cagr`, `win_rate`, `best`,
`worst`). Generator: `scripts/reference/quantstats_reference.py`; values frozen in
`tests/fixtures/quantstats-reference.json` (3 deterministic series: 640, 400 and 200 sessions, with shocks);
test: `tests/83-metrics-reference.test.js` (`src/engine/discovery/backtest.js : performanceMetrics`).

| Metric | Result | Convention |
| --- | --- | --- |
| Sharpe (rf = 0 and rf = 2%) | **identical to 1e-9** | daily mean of excess / standard deviation ddof=1 × √252; daily rf = (1+rf)^(1/252)−1 on both sides |
| Annualized volatility | **identical to 1e-9** | standard deviation ddof=1 × √252 |
| Maximum drawdown | **identical to 1e-9** | — |
| Historical VaR 5% (daily) | **identical to 1e-9** | linearly interpolated quantile (= default `numpy.quantile`). quantstats `value_at_risk` is parametric (normal): not comparable, not used |
| Best / worst session | **identical to 1e-9** | — |
| CAGR | **different convention** (tested) | AEGIS: calendar days / 365.25, `null` under one year; quantstats: number of sessions / 252. Gap observed on the 640-session series: −26.52% versus −25.75% |
| Sortino | **different convention** (tested) | same denominator (downside deviation over all sessions × √252); AEGIS numerator = CAGR, quantstats = annualized arithmetic mean. The AEGIS Sortino is therefore not comparable with its own Sharpe (arithmetic) and is `null` under one year |

Internal consistency finding (not fixed, decision to be made): AEGIS has three sets of metrics —
`discovery/backtest.js` (arithmetic Sharpe), `backtest.js` and `simulation/metrics.js` (geometric Sharpe
`(CAGR − rf) / volatilité`), CAGR-based Sortino everywhere. These are defensible variants, but a Sharpe from the
simulation and a Sharpe from discovery cannot be compared directly. Aligning the definitions would change published
figures: to be decided explicitly (ADR), not in passing.

## 2. HRP allocation ↔ PyPortfolioOpt 1.6.0 (MIT)

Source read: `pypfopt/hierarchical_portfolio.py` (`HRPOpt.optimize`, `_raw_hrp_allocation`). AEGIS:
`src/engine/portfolio.js` (`hierarchicalRiskParity`, `hierarchicalClusters`, `recursiveBisection`,
`covarianceFromReturns`).

Identical: distance √((1−ρ)/2), single linkage clustering. Different by design:

1. **Shrunk covariance** toward its diagonal (adaptive δ, at least 0.10) in AEGIS; sample covariance in
   PyPortfolioOpt.
2. **Bisection**: AEGIS follows the cluster tree (like the "hierarchical" HRP of Riskfolio-Lib);
   PyPortfolioOpt follows López de Prado's article (quasi-diagonalized list cut into two halves by position).
3. **Bounds**: each split is bounded to [5%; 95%] in AEGIS.

Measurement (3 synthetic factor data sets, 4 to 10 assets, 300 to 800 sessions): L1 gap between weight vectors of
0.052 to 0.174; maximum gap per asset of 2.6 to 5.2 points. These gaps are expected given the three differences
above; they reveal no computation error, but are a reminder that "HRP" here denotes a variant.

**Maintenance finding**: PyPortfolioOpt 1.6.0 (latest PyPI version) fails with SciPy 1.18
(`AttributeError: scipy.cluster.hierarchy has no attribute '_LINKAGE_METHODS'`, private attribute removed); the
measurement was made with SciPy 1.15.3 pinned. A further reason not to make it a dependency.

## 3. What these comparisons do not prove

They check formulas on synthetic series. They say nothing about the predictive quality of the
strategies or the relevance of a metric for an investment decision.
