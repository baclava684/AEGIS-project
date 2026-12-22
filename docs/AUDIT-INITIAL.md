# Initial audit of the AEGIS system

- **Date**: 2026-12-02 (Phase 1 of the ten-phase plan)
- **Scope**: `src/` (11,567 lines of JS), `tests/` (4,361 lines), `scripts/`, `migrations/`, documentation
- **Method**: full reading of the engine modules, cross-reference grep, benchmark and test suite run in their current state, Git history

## 1. Current state

| Axis | Finding |
|---|---|
| Tests | 82/82 green, `npm run verify:all` complete (lint, contracts, tests, build, smoke) |
| Dependencies | Zero runtime dependencies (`DEPENDENCIES.md`) — maintenance advantage confirmed |
| Architecture | Clean, tested 5-stage pipeline (ingest → context → analysis → forecast → decision) |
| Benchmark | Reproducible (seed 20261202), 846 forecasts + 41 allocation windows |

The audit therefore finds **no** blocking operational defects: the system runs, is tested and is
documented. The defects concern statistical rigour, modularity and observability.

## 2. Identified defects (ranked by severity)

### D1 — Benchmark DGP: dead volatility regimes (critical, fixed)

`scripts/benchmark-algorithm.js` built a three-regime `volatilityPath` (0.010 / 0.016 / 0.024)
that was **never used**: the market shock was multiplied by a `factorVolatility` independent of
the regime. The benchmark therefore never measured the model's ability to traverse volatility
regimes — the central use case of the project. *Fixed: `marketShock = volatilityPath[dayIndex] × t5`.*

### D2 — Volume stored, never analyzed (critical, fixed)

`quotes_daily.volume` is read by the pipeline (`SELECT … volume …`) but no engine module references
it: no anomaly, no trend, no liquidity regime. The mission requires statistical anomaly detection.
*Fixed: `detectVolumeAnomalies()` with a robust z-score (MAD).*

### D3 — `earnings` with LIMIT 1: fundamental trend impossible (critical, fixed)

The pipeline query retrieved only the latest publication (`LIMIT 1 .get()`), which made any
detection of "improving fundamentals" or price/fundamentals divergence structurally impossible.
*Fixed: `LIMIT 8 .all()` with the same point-in-time predicates, `latestEarn = history[0]`.*

### D4 — Duplicated EWMA, dead exports (major, fixed)

The EWMA computation with λ=0.965 was hard-coded in `forecasting.js` although `statistics.js`
exposes `ewmaVariance` (single source of truth). Five exports had no reference: `weightedVariance`,
`ewmaSeries`, `geometricMean` (statistics), `finiteOrNull`, `meanFinite` (calibration).
*Fixed: bit-for-bit deduplication proven by a pinning test; dead exports removed.*

### D5 — Scorecard without MAE/RMSE or stability (major, fixed)

`computeCalibrationScorecard` produced neither absolute/quadratic error on P50, nor a usable
directional rate, nor a stability measure between chronological halves — although the mission
requires these metrics. *Fixed on the benchmark side (`summarize`: MAE, RMSE, hit rate, half-sample
stability, coverage by regime); the production scorecard keeps its scope (see LIMITATIONS).*

### D6 — No divergence/contradiction detector (major, fixed)

No price/fundamentals divergence, no contradictory signs between layers, no possible
undervaluation, no event reaction — although the mission explicitly requires them.
*Fixed: `src/engine/diagnostics.js` (six diagnostics, ADR-010, strictly descriptive).*

### D7 — Incomplete allocation metrics (major, fixed)

The benchmark measured only volatility, drawdown and dispersion: no return, Sharpe, Sortino or
Calmar, although the mission lists these metrics and forbids selection on historical return alone.
*Fixed: the four metrics added to the four compared strategies.*

### D8 — Calibration that does not improve the benchmark (minor, documented)

All `CAL_TARGET`/`CAL_LOCATION_MULT`/`CAL_SCALE_MULT` variants tested (11 configurations) produce an
interval score **higher** than the uncalibrated model. The defaults are unchanged and the trade-off is
documented rather than hidden (see `docs/BENCHMARKS.md`).

### D9 — No root LICENSE (minor, documented)

No LICENSE file at the root although the project is distributed. Licence analysis of the six
repositories studied in `docs/LICENSE-ANALYSIS.md`; no compatibility requirement, since there are
zero runtime dependencies.

## 3. Risks that are not defects (confirmed healthy)

- **Temporal leakage**: predicates `date_publication <= ?` and
  `julianday(created) <= julianday(?)` everywhere, strict retrospective calibration — checked against the pipeline queries.
- **Survivorship**: the synthetic benchmark filters no company.
- **Validation**: walk-forward in the benchmark (profile rebuilt every 10 batches from resolved results prior to the evaluation date).
- **Security**: MCP scopes, hashed keys, honeypot, consent — outside the scope of the corrections, untouched.

## 4. Measurements before (frozen baseline)

- Benchmark seed 20261202, before the D1 fix: `/tmp/baseline-bench.json`
  (coverage 91.7% old vs 82.5% v2 on the old DGP — see `docs/BENCHMARKS.md` for the comparison after).
- Tests: 82/82 (`/tmp/baseline-test.log`).
- Timing: benchmark 12.2 s; `npm test` 41.1 s.

## 5. Phase verdict

No blocking critical defect remains at the end of the phase: D1–D7 are fixed and tested, D8–D9 are
documented. The next phase (progressive implementation) can proceed without unresolved critical debt.
