# Final report: quantitative discovery engine

Date: 2026-12-03. Branch: `arena/5e79fa4c`.
Scope: historical research, backtest, paper simulation. **No real
order was placed, no brokerage account was connected**, and the module
contains no order execution code.

This report only states what was executed. The figures refer to
`docs/BENCHMARKS.md` §8 and to
`docs/benchmarks/discovery-benchmark-2026-12-03.json` (fingerprint
`42a61e1795daa903`).

## 1. What was delivered

| Deliverable | Location | Status |
| --- | --- | --- |
| Discovery engine (16 modules, 6,796 lines) | `src/engine/discovery/` | implemented, tested |
| Reproducible study CLI | `scripts/discover.js` (`npm run discover`) | run end to end |
| Measurement benchmark | `scripts/benchmark-discovery.js` (`npm run benchmark:discovery`) | run, JSON results |
| Dedicated tests | `tests/73…77-discovery-*.test.js` (38 tests; **327 tests in total, 0 failed**) | passing |
| Repository evaluation matrix | `docs/REPO-EVALUATION-MATRIX.md` | licences verified on 2026-12-03 via the GitHub API |
| Design and guarantees | `docs/DISCOVERY-PLATFORM.md` | up to date |
| Measurements | `docs/BENCHMARKS.md` §8 | real figures |

Full chain verified by the CLI and the tests: ingestion → quality →
feature matrix → search (successive halving) → Pareto front →
independent validation → single holdout, with SQLite persistence and hashed
artefacts.

## 2. Measured results

### 2.1 Performance (2 cores, synthetic data)

| Measurement | Before | After |
| --- | ---: | ---: |
| 93 features on 8,000 bars | 15,414.7 ms | **136.0 ms** (×113.3) |
| Random forest 20 trees (6,000 × 10) | 12,607 ms | **157 ms** (×80) |
| Gradient boosting 20 trees | 5,286 ms | **113 ms** (×47) |
| Shared matrix vs recomputation (5 candidates) | 994.0 ms | **364.3 ms** (×2.73) |
| Evaluation of one candidate | — | 300.7 ms (mean), 199.6 candidates/min |
| Backtest 25 × 500 trading sessions | — | 54.9 ms (227,803 bars/s) |

Important points: these gains come from algorithms (O(n) windows, histogram
splits, separate caches), not from additional hardware or
parallelism. No measurement demonstrates any superiority over Qlib,
vectorbt or tsfresh.

### 2.2 Statistical quality

- **World without signal**: 8 runs (120 experiments), **0 validated candidates**,
  0 statistical detections.
- **Injected lag-2 signal, default configuration (horizon 5, long-only)**:
  4 statistical detections over 30 experiments, **1 validation over 2 runs**.
- **Lag-2 signal, aligned configuration (horizon 1, long-short, costs 3+1 bp)**:
  4 statistical detections, **2 validations over 2 runs**, 0 false positives over
  3 null runs.
- The target is aligned with execution (`close[t+1+h]/close[t+1]-1`) and
  validation uses a chronological window disjoint from research.
- The final holdout was consumed only once in the CLI demonstration
  trial; the second call raises an error. It was not used to
  choose a model.

### 2.3 What this does not prove

- 0/8 false positives does not prove a zero rate: the sample is too small.
- The detection rates rest on 2 signal seeds per block.
- The panels are synthetic; nothing generalizes to a real market.
- Detection depends on the horizon/portfolio pair: it is a property of the
  injected signal and of the protocol, not a guarantee of general robustness.

## 3. Defects found and fixed during this phase

| Defect | Evidence | Fix |
| --- | --- | --- |
| Features in O(n × window) with per-window allocations (`parkinson_126`: 2.3 s) | benchmark §8.2 | prefix sums, monotonic queues, incremental entropy, memoized series; numerical equivalence verified |
| Very slow forest/boosting (full sort per node, O(n²) `splice`) | CPU profile, 12.6 s / 5.3 s | quantile histograms + partial Fisher-Yates; 157 ms / 113 ms |
| Thrashed screening cache (common cap 256 < 93 features × 3 folds) | 300+ misses for 279 useful entries | distinct caps per cache type |
| Greedy correlation O(k² n log n) | CPU profile (10% + 10%) | ranks precomputed once per feature, allocation-free correlation |
| Panel fingerprint dependent on ingestion order | two permuted deliveries → two `dataset_id` | sort by (symbol, date) before hashing + invariance test |
| `mergedConfig` let `undefined` keys through | CLI failing on missing `modelTypes` | `undefined` keys ignored; explicit default `modelTypes: null` |
| `summary()` without `runId` returned `run: null` | integration test | lookup of the last run of the dataset |
| CLI report used the `run()` summary instead of the persisted run | `pareto_size` undefined | merge of persisted summary + fresh counters |
| Target `close[t+h]/close[t]` while execution is at `t+1` | the `t → t+1` move was counted before entry | target `close[t+1+h]/close[t+1]`, entry/exit metadata, purge on the real end |
| "Independent validation" replayed on the research dates | candidates had already influenced selection on those dates | disjoint chronological validation window (30% of development) |
| Validation DSR computed without the research trials | `trialCount` not passed, Sharpe dispersion missing | number of trials and Sharpes of all candidates (pruned included) injected into the DSR |
| Experiments deduplicated without the protocol | two runs with different costs/windows shared the same row | candidate + protocol fingerprint (costs, holdout, validation, folds) |

These defects were found by execution (tests, CLI, profiling), not by
rereading.

## 4. Rejected components and reasons

| Component | Reason for rejection |
| --- | --- |
| backtrader (GPL-3.0) | incompatible licence; event-driven model not needed |
| deap (LGPL-3.0) | incompatible licence; NSGA-II reimplemented |
| vectorbt (Apache-2.0 + Commons Clause) | non-OSI clause; no code copied, ideas only |
| StockSharp (EULA) | proprietary, broker connectivity out of scope |
| TA-Lib (C/Cython) | native dependency; indicators reimplemented and tested |
| Qlib, tsfresh, Optuna, MLflow, alphalens, pyfolio, scikit-learn, statsmodels | Python/pandas stacks; ideas taken, code rewritten and tested here |
| skfolio, Riskfolio-Lib | off the critical path (advanced allocation); can be re-evaluated later |

Full detail, with URLs, licences, stars and verification dates:
`docs/REPO-EVALUATION-MATRIX.md`.

## 4 bis. Duplication with `src/engine/research/` (merge of `main`)

During this branch, `main` merged a distinct research laboratory
(`src/engine/research/`, migration 007, API and opt-in job). The two layers
implement neighbouring ideas (FDR, DSR, PBO, walk-forward) with different
contracts: `research/` is integrated into the HTTP service and rate
limited; `discovery/` is a campaign layer outside requests, with a causal
feature registry, holdout vault, NSGA-II/GP and full execution
simulation.

Neither engine was removed: doing so without measurement would amount to
replacing a proven component with another one not measured in the context of
the other. The statistical consolidation (P4-12) is described in §4 ter:
`discovery/` is now the statistical core and `research/statistics.js`
a facade that delegates to it. The walk-forward and search engines remain
distinct.

## 4 ter. P4-12: consolidation

**Method (measure first).** `scripts/compare-statistics.js` feeds both
implementations with identical, deterministic inputs: 5 seeds
(1, 7, 42, 2024, 31337), Gaussian, AR(1), skewed and null series, and
edge cases (ties, NaN/null/±Inf, p-values outside [0, 1], n = 3/4/5,
all p-values equal, zero variance, odd N). Full output, before and
after: `docs/experiments/P4-12-statistics-comparison.json` (`runs.before`,
`runs.after`). Test: `tests/65-statistics-consolidation.test.js`.

**Gaps measured before consolidation** (maximum absolute gap; in
parentheses, cases where only one implementation returns `null`):

| Quantity | research/ ↔ discovery/ | Nature of the gap |
| --- | --- | --- |
| BH and BY q-values (1,134 values each) | 0 (0), 0 diverging decisions at α = 0.05 | identical; c(m) = Σ 1/i on both sides |
| Pearson, standard deviation ddof=1 | 0 | identical |
| Φ⁻¹ (Acklam) | 0 | identical |
| Φ | 6.95e-8 | research/: Abramowitz–Stegun 7.1.26; core: `quant/linalg.normalCdf` (machine precision) |
| PSR: Sharpe / skewness / kurtosis | 0 / 5.3e-15 / 2.5e-14 (6) | same formula; n = 3 accepted by research/ only; constant series (see defect 1) |
| PSR: probability | 6.94e-8 (6) | only the precision of Φ |
| E[max SR] at equal variance | 4.4e-16 | same Bailey & López de Prado formula |
| DSR at equal variance | 6.93e-8 (10) | precision of Φ; n = 3 |
| Newey–West: mean / standard error / p-value | 0 / 4.3e-4 / 5.6e-2 (4 to 8) | same Bartlett kernel; guard conventions (n ≥ 3 vs n ≥ 4, lag capped at n−1 vs n−2, floor variance 0 vs 1e-24): gaps only for n ≤ 4 or a constant series |
| PBO CSCV | **0.5** (core vs research/) | defect 2 + ranking conventions |
| mean | 0.5 | research/ converted `null` to 0 (`Number(null)`), the core ignores it: fixed (defect 3) |

**Defects found and fixed.**

1. *research/: constant series (PSR/DSR).* For 30 returns equal to 0.001,
   the "zero" variance left a floating-point residue (~1e-38): before,
   SR ≈ 1.5e15, skewness −1, kurtosis −2, **PSR = 1**; after, `probability:
   null`, `reason: 'zero_variance'` (core guard: standard deviation ≤ 1e-18).
2. *discovery/: PBO on half of the combinations.* The core fixed block 0
   on the train side (C(S−1, S/2−1) combinations) on the grounds that a combination and its
   complement "carry the same information". This is false from N ≥ 4: the
   train/test roles swap, the IS winner changes. The definition of Bailey,
   Borwein, López de Prado & Zhu (2017) enumerates the C(S, S/2) combinations.
   Hand-computed example (4 candidates × 4 blocks, test 65): before 2/3
   (3 combinations), after 5/6 (6 combinations). On the fixtures, the gap
   reached 0.5; after the fix, core = independent reference
   implementation (gap 0 on 66 cases). The `benchmark-discovery --quick` benchmark
   gives the same PBOs and the same validations before/after (engine with
   N ≤ 3 finalists, a case where both enumerations coincide).

**What is unified** (single source in `src/engine/discovery/statistics.js`,
public API of `research/statistics.js` unchanged):

- BH/BY FDR: `benjaminiHochberg`/`benjaminiYekutieli` call
  `falseDiscoveryRate` (research/ contract preserved: missing p ≠ p = 0);
- Newey–West: `neweyWestLongRunVariance` kernel, shared by `neweyWestTest`
  and `hacMeanTest` (which keeps its automatic bandwidth floor(4·(n/100)^(2/9)));
- PSR and moments: `returnMoments` / `probabilisticSharpeRatio`
  (`minObservations: 3` on the research/ side);
- E[max SR]: `expectedMaxSharpeFromVariance`;
- PBO: the core's `probabilityOfBacktestOverfitting`, with the historical
  conventions of research/ passed as options (`ranking: 'ordinal'`,
  `overfitRule: 'lambda_lt_0'`, `undefinedSharpe: -Infinity`);
- Φ: `quant/linalg.normalCdf`; Φ⁻¹: `statistics.normalQuantile`;
  Pearson: `canonical.pearson`.

After consolidation: q-values, PSR, Φ, Pearson at 0 gap, DSR at equal
variance ≤ 2.2e-16, core PBO = reference. Non-regression of the facade against a
snapshot taken before delegation (`tests/fixtures/p4-12-research-baseline.json`):
FDR, PBO and Pearson identical bit for bit; p-values and probabilities moved
by at most 1.4e-7 (precision of Φ); the only change in kind: defect 1.
No engine threshold or default modified (`maxPbo = 0,5`, research/ PBO
threshold ≤ 0.5, BY FDR, PSR ≥ 0.9 unchanged).

**Conventions kept and documented (not defects).**

- *E[max SR]*: research/ does not have the trials' Sharpes and uses the
  theoretical variance under H0, 1/(T−1); the core uses their empirical
  dispersion. On simulated null trials, the two E[max SR] stay close
  (e.g. T = 250, N = 2,000: 0.2185 against 0.2182 to 0.2223).
- *PBO*: research/ counts a split as overfit if λ < 0 and breaks
  ties by index; the core counts λ ≤ 0 (median rank included, more
  conservative) with average ranks. Zero gap for even N without ties;
  up to 0.17 for N = 5 (fixture `odd_N5_T60`).
- *Newey–West*: different guards for n ≤ 4 and constant series (see
  table).

**Fixed afterwards (defect 3).** The descriptive helpers of research/
(`finiteValues`, hence `mean`, `sampleVariance`, `hacMeanTest`, DSR)
converted `null`, `undefined`, `''` and booleans into numbers
(`Number(null) = 0`): a missing data point counted as a zero return,
contrary to the invariant "null is never 0". They now ignore them; numeric
strings remain accepted. Test 65 (fails on the old code).
The non-regression snapshot contained no missing value and remains
identical.

**What remains.** The walk-forward, search and persistence engines
of the two layers remain separate: their contracts differ
(§12 of `docs/DISCOVERY-PLATFORM.md`) and no measurement yet justifies
merging them.

## 5. Limits

1. **Scale**: ~200–570 candidates/min on 2 cores. A million experiments
   is not reached and would not be scientifically useful as things stand: the
   bottleneck is screening and validation, not generation.
2. **Partial parallelism** (P4-9, 15/12/2026): `search.workers` spreads the
   research evaluations over a `worker_threads` pool (writes in the main
   thread, order preserved); results identical to sequential (tests 68;
   9 benchmark runs identical field by field). Gain measured on 4 cores, full
   run of 66 experiments, median of 3: 19.6 s (1) → 16.2 s (2, ×1.20) →
   15.1 s (3, ×1.30); an earlier unrecorded series gave ×1.23 / ×1.43,
   the gap between series is of the same order as the gain; validation and report remain sequential
   (`scripts/benchmark-parallel-search.js`, `docs/experiments/P4-9-parallel-search.json`).
   Defect found by this benchmark and fixed: the order of experiments depended on
   the clock (same millisecond ⇒ sorting by hashed identifier). Resume
   after interruption is tested (P4-11).
3. **Data**: the trials bear on synthetic panels and, via the CLI,
   on files provided by the user. No campaign on real market
   data is included in this report.
4. **Models**: trees approximated by bins (no exact splits), ridge without
   internal hyperparameter search, symbolic GP limited to small
   populations.
5. **Costs**: parametric commission + slippage + impact, without an order
   book, without latency, without intraday liquidity constraint.
6. **Validation**: PBO and reality check disabled below 8 aligned dates;
   the thresholds (PSR ≥ 0.9, sign consistency ≥ 0.6) are conservative
   choices not optimized empirically.
7. **Generalization**: the calibration results come from synthetic
   runs. Update of December 15, 2026 (P4-10): over 300 null worlds,
   5 runs (1.67%, 95% CI [0.54%; 3.85%]) validate a false positive in
   the default configuration, 9 (3.00%, [1.38%; 5.62%]) in "matched": the
   "0/8" of §2.2 did not mean a zero rate. See
   `docs/experiments/P4-10-null-fpr.md`.

## 6. Risks

| Risk | Impact | Current mitigation | Still to do |
| --- | --- | --- | --- |
| Overfitting through massive search | non-reproducible discoveries | single holdout, BY FDR, DSR with number of trials, PBO | track the out-of-sample validation rate per campaign |
| Temporal leakage in a new feature | invalid results | truncation test on each selected feature | apply the test to any new definition before registration |
| Selection bias in imported data | non-generalizable results | coverage report, gaps flagged, splits not corrected | require documented point-in-time sources |
| Underestimated costs | unrealistic Sharpe | 0/1/2/5× scenarios, "Sharpe after costs > 0" check | add a volatility-dependent impact model |
| Dependence on experimental SQLite (`node:sqlite`) | breakage on a Node version upgrade | Node version pinned `>=22.16` | watch for API changes |
| Agents used as certification | governance bypassed | permissions tested (propose/analyze only) | log every refused attempt |
| Two research engines (`research/` and `discovery/`) | double maintenance of walk-forward and search | statistics consolidated in the `discovery/` core (P4-12, §4 ter), non-regression test 65 | merge walk-forward/search if a measurement justifies it |

## 7. Next tasks (in order)

1. **Campaign on real data**: import a point-in-time multi-symbol
   history, run `npm run discover`, publish the counters and the
   validation rates, without changing the thresholds afterwards.
2. **Parallelization of evaluations**: `node:worker_threads` workers on
   independent folds, with checkpoints already in place; measure the real gain
   rather than extrapolating it.
3. **Batch screening**: vectorize the univariate tests over all the
   features of a fold (ranks per date cached), target < 30 ms per candidate
   with a large pool.
4. **Validation robustness**: estimate the false positive rate over
   ≥ 100 null runs and publish a confidence interval, not a point
   percentage.
5. **Diversification of discoveries**: add novelty objectives
   (correlation between candidates of the front) to avoid a Pareto front
   made of near-identical variants.
6. **Extensible feature registry**: allow registering
   new definitions with a mandatory truncation test at registration.
7. **Campaign resume**: explicitly test interruption during
   search then resume from the checkpoints (today the mechanism
   exists but is only covered by the store, not by an interrupted run).
8. **`research/` ↔ `discovery/` consolidation** (P4-12): statistics
   and descriptive helpers done (§4 ter); walk-forward remains, without
   deleting any test.
