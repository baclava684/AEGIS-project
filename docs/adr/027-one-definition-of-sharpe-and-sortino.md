# ADR-027 — One definition of Sharpe and Sortino

- **Date**: 2026-12-23
- **Status**: accepted
- **Affects**: strategies, simulation, validation study, research laboratory

## Context

The same word named different figures, depending on the page.

| Where | Sharpe before | Sortino before |
|---|---|---|
| Strategies (`backtest.js`), simulation and validation study (`simulation/metrics.js`) | (CAGR − rate) / volatility | CAGR / downside, **rate ignored** |
| Laboratory (`discovery/backtest.js`) | mean / deviation | (CAGR − rate) / downside |
| Sweep, detailed statistics (`portfolioStats.js`) | mean / deviation | mean / downside |

The two Sharpe formulas do not give the same value. The compounded return (CAGR) is lower than the mean return by about half the variance, so the
gap between the ratios is close to **half the annual volatility**: 0.07 at 14%, 0.10 at 20%.

## Decision

1. **Sharpe** = (mean daily return − daily rate) / sample standard deviation (ddof = 1) × √252.
2. **Sortino** = same numerator × 252 / (downside deviation × √252). Downside: returns below the daily rate, squared, averaged over **all** sessions.
3. **Rate**: annual, compounded: (1 + rate)^(1/252) − 1.
4. **An unknown rate is not a zero rate.** A strategy or a simulation without a rate shows neither ratio. The sweep and the laboratory compare
   configurations with each other: they use 0 by default, and the result gives the rate used.
5. **Existing safeguards stay**: at least 20 returns, a regular series, and one year of history for strategies and simulations.
6. **The definition travels with the figure** (`ratio_definition`). A result without it comes from the earlier formula, and the Models page says so.

One implementation: `annualizedSharpe` and `annualizedSortino` in `src/engine/statistics.js`. It gives the same values as quantstats, an independent
library, to 1e-9.

## Why the arithmetic mean

- It is the usual definition (Sharpe, 1994).
- The statistical tests of AEGIS assume it: probabilistic and deflated Sharpe, paired bootstrap. A figure based on the CAGR could not be compared with
  its own test.
- The CAGR everywhere would have changed the sweep and the laboratory instead, and moved them away from their tests.

**The cost:** ratios look better without any strategy being better. An arithmetic Sharpe can also be positive while the compounded return is negative; it
happens below. The pages show the annual return beside the ratio, and a note says this.

## What changes, old and new figures

**Demo, Strategies page** (fictitious prices, rate 2.75%):

| Strategy | Annual return | Sharpe before | Sharpe now |
|---|---:|---:|---:|
| `asymetrie-industrie-energie` | −0.72% | −0.17 | −0.07 |
| `dividendes-couverts-4pct` | −4.54% | −0.45 | −0.37 |
| `qualite-fcf-europe` | −4.57% | −0.42 | −0.33 |

**Synthetic simulation benchmark** (`docs/BENCHMARKS.md` §7.11, rate 0):

| Strategy | Sharpe | Sortino | Out-of-sample return | Out-of-sample Sharpe |
|---|---|---|---:|---|
| Equal-weight buy-and-hold | 0.253 → 0.358 | 0.380 → 0.538 | −2.32% | −0.067 → 0.081 |
| Monthly equal weighting | 0.259 → 0.363 | 0.390 → 0.546 | −2.41% | −0.070 → 0.078 |
| 63 d momentum top 2 absolute | 0.796 → 0.818 | 1.205 → 1.238 | 17.47% | 0.558 → 0.621 |
| 63 d inverse volatility | 0.199 → 0.298 | 0.300 → 0.448 | −1.40% | −0.044 → 0.098 |

**Laboratory**: Sharpe unchanged, Sortino changes. On a fixture of 1,500 sessions, 4.07 → 3.54 without a rate, 3.79 → 3.23 at 2.4%.

**Published validation study (real prices): figures not recomputed.** The prices are not in the repository. The published figures stay, with a note. On an
installation with real data, the next weekly study uses the new formula: expect about 0.07 to 0.10 more, half of each volatility.

Nothing else changes. A snapshot of a study, decisions, risk, the demo and the laboratory was compared field by field: only `sharpe`, `sortino`,
`sharpe_gain`, the new labels and the version of the study differ.

## Effect on the validation gate

Protection methods must have a **Sharpe gain** of at least 0 over the benchmark. The gate uses this ratio, so the definition matters. The threshold does
not change.

- The gain moves by half the difference between the two volatilities. A protection method is normally **less** volatile than the benchmark, so its gain goes
  **down**: the gate becomes slightly stricter. Measured on the published monthly curves, the gain falls for the five protection methods, by 0.01 to
  0.03.
- A protection method **more** volatile than the benchmark would gain a little. None of those studied is.
- No published verdict can change: the five methods also fail another criterion, tested in `tests/142`.
- The version of the study becomes `aegis-study-2.1.0`. Results of both formulas are never mixed: recording a new study retires the earlier version.

## Shared helpers

A mean, a median, a quantile or a deviation was copied in fourteen files. Copies proven identical **bit for bit** now use `src/engine/statistics.js`
(`tests/141`). What behaves differently keeps an explicit name:

| Function | Difference |
|---|---|
| `mean` | skips missing values |
| `arithmeticMean` | a missing value gives NaN: risk, regime and allocation must not hide a hole |
| `quantile`, `quantileLerp` | same mathematics, last digit can differ; recorded studies depend on it |
| `standardDeviationDdof` (laboratory) | with ddof = 0, one value gives 0, not `null` |
| `numericMean` (research API) | accepts numbers written as text |

Kept as they are: `annualized_net_sharpe` (returns over several sessions), `tradeSharpe` (per trade), and `scripts/benchmark-algorithm.js`, whose
arithmetic Sharpe divides by n and not n − 1. The volatility shown for a strategy also divides by n: 0.07% of its value over three years.
