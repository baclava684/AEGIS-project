# Prioritized plan

- **Date**: 2026-12-02 (Phase 5 of the ten-phase plan)
- **Criterion**: defect criticality × business value × risk; quality > speed,
  small demonstrated improvement > superficial transformation.

## P0 — Critical defects (distort measurements or decisions)

| # | Defect | Action | Status |
|---|---|---|---|
| P0-1 | Bench DGP: `volatilityPath` dead, regimes never injected | Wire `marketShock = volatilityPath[dayIndex] × t5`, remove `factorVolatility` | ✅ done, tested |
| P0-2 | `earnings LIMIT 1`: no fundamental trend possible | Point-in-time `LIMIT 8`, `latestEarn = history[0]` | ✅ done, tested |
| P0-3 | Volume never analyzed | `detectVolumeAnomalies()` (robust MAD z) | ✅ done, tested |

## P1 — Metrics required by the mission (objective before/after)

| # | Gap | Action | Status |
|---|---|---|---|
| P1-1 | No MAE/RMSE on P50 | `scoreInterval` + `summarize`: `mae_pct`, `rmse_pct` | ✅ done |
| P1-2 | No directional rate | `direction_correct` (null if P50 = reference) + `hit_rate_pct` | ✅ done |
| P1-3 | No temporal stability | Half-sample stability (1st/2nd half coverage, gap) | ✅ done |
| P1-4 | No Sharpe/Sortino/Calmar | `realized()` + `summarizeAllocation`: 4 metrics × 4 strategies | ✅ done |
| P1-5 | No measurement by regime | `regimeOf()` → `by_regime` (calm/moderate/stress) | ✅ done |

## P2 — Intelligence detection (explicit mission)

| # | Gap | Action | Status |
|---|---|---|---|
| P2-1 | No detector (anomalies, divergences, contradictions) | `src/engine/diagnostics.js`: 6 diagnostics, strictly descriptive (ADR-010) | ✅ done, 9 tests |
| P2-2 | Exposure of diagnostics | artifacts + `epistemic` + `model_json.diagnostic_flags` | ✅ done, tested |
| P2-3 | Duplicated EWMA + 5 dead exports | Deduplication (bit-for-bit pinning) + removal | ✅ done |
| P2-4 | Calibration target not adjustable | `targetCoverage` option (bounded 0.5–0.98) + `intervalOptions` | ✅ done, tested |

## P3 — Documentation and verification (mission deliverables)

| # | Deliverable | Status |
|---|---|---|
| P3-1 | Initial audit | ✅ `docs/AUDIT-INITIAL.md` |
| P3-2 | Study of six repositories | ✅ `docs/RESEARCH-SIX-REPOS.md` |
| P3-3 | Licence analysis | ✅ `docs/LICENSE-ANALYSIS.md` |
| P3-4 | Target architecture | ✅ `docs/TARGET-ARCHITECTURE.md` |
| P3-5 | Before/after benchmarks | ✅ `docs/BENCHMARKS.md` |
| P3-6 | Maintenance guide | ✅ `docs/MAINTENANCE.md` |
| P3-7 | Limits + roadmap | ✅ `docs/LIMITATIONS-ROADMAP.md` |
| P3-8 | Diagnostics ADR + ALGORITHM §9 refresh | ✅ `adr/010`, `ALGORITHM.md` |
| P3-9 | `verify:all` green + commit | ✅ 91/91 tests |

## Discarded (deliberately) and reasons

| Item | Reason |
|---|---|
| MAE/RMSE in the production scorecard (`learning.js`) | Extending the scorecard changes a measurement artifact already consumed by 3 tests; the bench demonstrates the metrics first, the extension will be subject to a separate validation (rule: no production change without validation) |
| Dedicated SQL migration for diagnostics | `epistemic_json` + `model_json` are enough; a migration would add risk without value |
| "Forced" calibration to improve the bench | All 11 configurations tested degrade the interval score vs uncalibrated — forcing would be lying; defaults unchanged, trade-off documented |
| Integrating code from the 6 repositories | Licences (GPL/EULA) or zero-dependency imposed; conceptual adaptations only — **later exception**: nine MIT methods from Vibe-Trading reimplemented and attributed (2026-12-03, `LICENSE-ANALYSIS.md` §4), zero runtime dependencies maintained |
| Model ensembles / stacking | Requires multiple real data sets and an independent OOS validation — roadmap, no fake demonstration |
| Real orders / trading connectors | Forbidden by the mission |

## P4 — Discovery platform (phase of 2026-12-03)

| # | Gap | Action | Status |
|---|---|---|---|
| P4-1 | No massive generation of variables | Sealed registry of 93 causal variables + cross-sectional transformations | ✅ done, tested (no look-ahead) |
| P4-2 | No statistical screening | Per-date IC, Newey-West HAC, FDR BH/BY, redundancy, stability | ✅ done, tested |
| P4-3 | No research / validation separation | Purged/embargoed walk-forward, single-use sealed holdout, PBO, reality check | ✅ done, tested |
| P4-4 | No multi-objective search | Successive halving, NSGA-II, deduplication, checkpoints, Pareto | ✅ done, tested |
| P4-5 | No traceability of trials | SQLite database (runs, experiments, events, SHA-256 artifacts), failures kept | ✅ done, tested |
| P4-6 | No realistic execution simulation | Constrained target weights, execution lag, commission/slippage/impact, cost scenarios | ✅ done, tested |
| P4-7 | Agents without a permission framework | Proposal/analysis only; validation and holdout forbidden (tested) | ✅ done, tested |
| P4-8 | Insufficient performance | O(n) windows, histogram trees, separate caches — measured (§8 of the benchmarks) | ✅ done, measured |
| P4-9 | Million-experiment scale | Worker parallelization + batch screening + campaign on real data | 🟡 partial: deterministic parallel evaluation delivered (`search.workers`), ×1.20 (2 workers) and ×1.30 (3 workers) measured on 4 cores (previous series not recorded: ×1.23 / ×1.43) (`docs/experiments/P4-9-parallel-search.json`); experiment order made independent of the clock; batch screening and campaign on real data open |
| P4-10 | False positive rate with CI | 300 null runs per configuration: default 5/300 = 1.67% [0.54%; 3.85%], "matched" 9/300 = 3.00% [1.38%; 5.62%] then 23/1,000 = 2.30% [1.46%; 3.43%] (95% Clopper-Pearson CI); strict validation without measurable effect over 1,300 paired runs — `docs/experiments/P4-10-null-fpr.md` | ✅ measured (synthetic) |
| P4-11 | Resume after interruption mid-run | Real SIGKILL test in the middle of a search then resume: no duplication, no re-evaluation (`started_at` unchanged), result identical to the uninterrupted run (`tests/60-discovery-resume.test.js`, 3/3 repetitions) | ✅ done, tested |
| P4-12 | Duplication `engine/research/` (main) ↔ `engine/discovery/` | Compare FDR/DSR/PBO on the same series, make `discovery/` the statistical core and `research/` the API facade | 🟡 statistics done: measured comparison (`scripts/compare-statistics.js`, `docs/experiments/P4-12-statistics-comparison.json`), FDR/HAC/PSR/DSR/PBO/Φ/Pearson of `research/` delegate to the core, core PBO fixed (all C(S,S/2) combinations), test 65; remaining: the `mean`/`sampleVariance` helpers of `research/` (null→0 coercion) and the walk-forward/search merge |

Detail: `docs/DISCOVERY-PLATFORM.md` and `docs/DISCOVERY-REPORT.md`.
