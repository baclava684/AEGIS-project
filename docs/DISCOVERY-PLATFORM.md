# Discovery engine: design, guarantees, measurements

This document describes what is actually implemented in
`src/engine/discovery/` (its tests: §9), the
invariants that are held, and the measurements made. It does not describe an intention:
every guarantee listed is covered by a test or by the benchmark
`scripts/benchmark-discovery.js`.

Scope: historical research, backtest, paper simulation. **No real
order, no broker connection, no live execution**: there is no order
code in this module.

## 1. Module map

| Module | Lines | Role |
| --- | ---: | --- |
| `canonical.js` | 190 | canonical serialization, SHA-256, stable identifiers, seeded RNG, average ranks, correlations, quantiles |
| `data.js` | 343 | bar normalization, duplicates, quality, panel fingerprint, calendar coverage, forward labels aligned with execution, temporal availability |
| `ingest.js` | 166 | CSV/JSON/SQLite to bars, provenance, parsing errors |
| `features.js` | 831 | sealed registry of 93 versioned features, causal computation, LRU cache, cross-sectional matrices and interactions |
| `featureSelection.js` | 428 | IC per date, Newey-West, FDR, redundancy, stability selection, PCA, permutation importance |
| `models.js` | 645 | mean, ridge, elastic net, logistic, random forest (histograms), boosting, symbolic tree |
| `symbolic.js` | 372 | expressions, protected operators, simplification, Pareto genetic programming |
| `validation.js` | 327 | final holdout, disjoint validation window, purged/embargoed walk-forward, integrity check, holdout vault |
| `statistics.js` | 397 | Newey-West HAC, BH/BY, PSR, DSR, expected maximum Sharpe, PBO, White reality check; statistical core shared with `research/` (P4-12) |
| `backtest.js` | 403 | target weights, constraints, lagged execution, costs, slippage, impact, cost scenarios |
| `search.js` | 496 | versioned search space, sampling, mutation, successive halving, NSGA-II, random search |
| `store.js` | 429 | SQLite: datasets, features, hypotheses, experiments, events, runs, checkpoints, artefacts, holdout |
| `evaluator.js` | 576 | folds, train-only selection, models, forecasts, portfolio, objectives, multi-trial DSR, cost stress |
| `engine.js` | 1013 | orchestration: preparation, research/validation/holdout windows, generation, search, Pareto, validation, multi-trial DSR, summary |
| `agents.js` | 129 | research agents: proposal and analysis, without validation privilege |
| `synthetic.js` | 70 | deterministic synthetic panels; configurable lag signal (lag 2 by default, exploitable at the next close) |

## 2. Life cycle and distinct counters

Each candidate follows: `generated → launched → completed | pruned | failed`,
then, for finalists, `independent → validated | rejected`, and finally
`holdout` (only once). These states are distinct rows in
`experiments`, not in-memory counters.

`engine.summary()` exposes separately:

- `generated_candidates` (distinct candidates generated),
- `experiments_total` and `status_counts` (experiments actually recorded,
  pruned, failed, rejected, completed),
- `initial_screen_passes` (passes of the research screen),
- `independently_validated` (passes of independent validation),
- `holdout_locked` (holdout consumed or not).

An integration test checks that the sum of the statuses equals
`experiments_total`, and that a generated candidate is never counted as an
evaluated experiment. Failures are never deleted: `status='failed'`
stays in the history with its error message.

## 3. Data integrity

- **Duplicates**: explicit policy (`last`, `first`, `error`). Counted and
  reported (`quality.duplicate_rows`), never removed silently.
- **Strict civil dates**: `2023-02-29` is rejected (dedicated test).
- **Fingerprint**: SHA-256 of the panel sorted by (symbol, date) and of the metadata;
  ingestion order does not change the identity of the dataset.
- **Availability**: `available_at` makes it possible to read only the information
  published at the simulated instant; `extra` fields are excluded from the fingerprint.
- **Quality flagged, not corrected**: split-like jumps and frozen series are
  reported (`split_like_jumps`, `stale_symbols`) without any invented adjustment.

## 4. Feature causality

The standard registry contains 93 versioned definitions (`1.0.0`), sealed
after construction. Each definition declares family, inputs, `lookback`,
parameters, formula and cost.

Key test: for each feature in a selection (momentum, SMA, volatility,
RSI, spectral entropy…), the value at time `t` computed on a panel
truncated at `t` is identical to the one computed on the full panel (tolerance
`1e-12`). This is a no-look-ahead test, not a code review.

Targets follow the same convention as the backtest. With `executionLag = 1`,
a decision taken at close `t` is executed at close `t+1`; the target
is therefore `close[t+1+h] / close[t+1] - 1`, and not `close[t+h] / close[t] - 1`.
The latter would include the `t → t+1` move, already realized before entry, and
would manufacture a signal that cannot be captured. `buildFeatureDataset` propagates this lag into
each label (`entry_index`, `end_index`, `execution_lag`) and the purge of the
folds uses the real end date of the executable target.

Measured optimization: rolling windows are O(n) (prefix sums,
monotonic queues) and derived series (closes, returns, volumes, Parkinson
terms) are memoized per symbol. Numerical equivalence verified against
the naive implementations (max gap < 1e-9, no shift in `null`).

## 5. Validation protocol (not modifiable by agents)

1. **Final holdout**: the last `fraction` of dates (20% by default) is
   removed *before* any search. No holdout row enters a
   research or validation fold (integrity test on each fold).
2. **Disjoint validation window**: 30% of the development dates are
   reserved after research (`validation.windowFraction`). Research
   folds stop before this window; validation folds only
   test later dates there. A "validation" that replayed
   other folds on the research dates would remain conditioned by the
   selection: that is no longer the default protocol.
3. **Purged and embargoed walk-forward**: chronological folds, purge of
   labels whose real end (execution lag included) overlaps the test,
   configurable embargo. `assertSplitIntegrity` checks the absence of sharing,
   the absence of future data in the train and label overlap, for
   research as for validation. The rows of a test whose return ends in the window kept
   for later are left out as well (up to 11 % of the validation at ten days, before 26/12/2026).
4. **Selection on train only**: coverage, variance, HAC IC, FDR
   (BH), redundancy (rank correlation on the train).
5. **Independent validation**: window never used by research,
   other folds, other resources, same rules. Candidates are frozen
   before this step.
6. **Correction for the number of trials**: the validation DSR receives
   `countSearchTrials` (all distinct candidates, pruned ones included) and the
   dispersion of the Sharpes of all research trials. A DSR computed with
   only the finalist would underestimate the expected maximum under the null hypothesis.
   BY FDR on the validation p-values; `minDsr` threshold distinct from `minPsr`.
   The Sharpe ratios of the trials are brought back to one day before they are compared: horizons go from one to ten days.
   **Returns that overlap**: with one return of ten days for each day, neighbours share nine days. The p-value of the IC, PSR and DSR then use the
   variance of `overlappingVariance` (projection on the first cosines, Student: Lazarus, Lewis, Stock and Watson, 2018). On noise, 120 days and 16 stocks, tests that pass
   at 10 %:

   | Horizon | IC before | IC after | PSR ≥ 0.9 before | PSR ≥ 0.9 after | Reality check before | after |
   |---|---|---|---|---|---|---|
   | 1 day | 10.5 % | 10.5 % | 13.0 % | 13.0 % | 12.7 % | 12.7 % |
   | 5 days | 15.5 % | 9.0 % | 21.8 % | 7.0 % | 18.0 % | 16.7 % |
   | 10 days | 19.7 % | 11.3 % | 28.7 % | 8.7 % | 23.3 % | 16.3 % |
7. **PBO**: probability of backtest overfitting by block recombination
   (4 partitions), interpreted as `risque_non_dominant` below 0.5.
8. **White reality check**: block bootstrap on the best candidate
   against the distribution of candidates, with blocks at least twice as long as the returns. It stays a little too kind on short windows (table above): it is one check among
   several, never alone.
9. **Sealed holdout**: `HoldoutVault` reserves access in the database; a failure
   during evaluation still consumes the single access. A second call
   raises an error.

### Portfolio of a candidate

- **Days of the market**: those on which at least half of the stocks alive that day are quoted. The days shared by *all* the stocks were used before 26/12/2026: one stock that had stopped, or
  arrived late, took them away, and every candidate was rejected without a word (527 stocks of Paris over ten years share no day at all).
- A stock that is not quoted keeps its last price and its place; it is neither bought nor sold. A delisting is therefore neither a loss nor a gain.
- Every row of a test gets a forecast, also when its result will never be known: a stock without one was sold some days before its last quote, as if its end were known. A stock held
  and absent for a day keeps its last score.
- `long_short` really sells short. Its sales were wiped out before, and only its purchases were measured.
- Equal scores share the places. The constant forecast, the reference of the study, bought the first names of the alphabet before.
- The reference "equal weight, buy and hold" is bought once. It was put back to equal weights every day before, without any cost.
- A second run on the same research base takes up the validations already done, with the number of trials of the day.

## 6. Multi-objective search and resource management

- **Versioned and hashed** search space (`SearchSpace`), reproducible
  sampling with a fixed seed, strict normalization (out-of-bounds values
  refused).
- **Deduplication** by canonical fingerprint of the candidate **and of the protocol**
  (costs, holdout, validation, folds); an already existing experiment is
  resumed (`resumed`) instead of being rerun. Two different protocols do not
  silently share the same measurement.
- **Successive halving**: resources 1 → max, `reductionFactor`, pruning
  recorded (`pruned`) with its reason.
- **NSGA-II**: non-dominated sorting + crowding distance on the objectives
  (rank IC, portfolio Sharpe after costs, drawdown, turnover, complexity,
  sign stability).
- **Checkpoints** per candidate and per stage (`dataset`, `search`,
  `independent_validation`, `summary`): a resume does not re-evaluate what is
  already finished.
  **Verified (P4-11, December 15, 2026)**: a process killed with SIGKILL after
  a few experiments, then restarted on the same database, duplicates no
  experiment, reruns no finished evaluation (`started_at` unchanged;
  `ended_at` only moves with a legitimate rung pruning) and produces
  exactly the same statuses and metrics as an uninterrupted run
  (`tests/60-discovery-resume.test.js`). The final holdout was not enabled
  in this scenario: an interruption during its evaluation is not covered.
- **Multi-trial DSR**: validation receives the number of research trials
  and the Sharpes of all candidates (pruned ones included) to estimate the
  expected maximum under the null hypothesis; the finalist's Sharpe alone is
  not a multiplicity correction.
- JSON **artefacts** per experiment, hashed with SHA-256 and recorded in the database.

## 7. Execution simulation

- Target weights built from the scores (top-k, long-short, rank,
  proportional), with max weight, gross leverage and long-only constraints.
- **Lagged** execution (`executionLag`, 1 trading session by default): the weight
  decided at `t` applies at `t+1`, and the training/validation targets
  are computed on the same window `t+1 → t+1+h` (see §4).
- Explicit costs: commission in bp, slippage in bp, impact proportional to
  participation in average volume (`advWindow`), turnover cap.
- Cost scenarios (`costScenarios`): multipliers 0/1/2/5 to show
  sensitivity, not to pick the best one.

## 8. Research agents

`ResearchAgent` can propose candidates and analyze results. It
cannot: modify the validation rules, certify a discovery, or
access the holdout. These three operations raise `Privilege denied`, tested.

## 9. Test coverage

| File | What is pinned |
| --- | --- |
| `tests/73-discovery-data-features.test.js` | canonicalization, duplicates/dates, labels, **target aligned with execution lag**, coverage, sealed registry, **no look-ahead**, cross-sectional matrix |
| `tests/74-discovery-statistics-validation.test.js` | HAC, BH/BY, PSR/DSR, PBO, reality check, purge/embargo, single-use holdout, models |
| `tests/75-discovery-search-symbolic-store.test.js` | space/seeds, successive halving, NSGA-II, random search, expressions/GP, store (dedup, failures, checkpoints), agent permissions |
| `tests/76-discovery-engine-integration.test.js` | null-world/signal calibration, single holdout, distinct counters, lineage, reproducibility, permutation invariance, **target/purge aligned with execution**, **protocol identity**, **disjoint validation window**, no holdout in the folds, agents |
| `tests/77-discovery-cli.test.js` | end-to-end CLI study, database/report consistency, dry run without artefact |

## 10. Measurements

See `docs/BENCHMARKS.md` §8 and the JSON
`docs/benchmarks/discovery-benchmark-2026-12-03.json`. The figures are
produced by `npm run benchmark:discovery` on the execution machine, with
hardware, seeds and duration recorded. They measure compute costs and a
calibration rate, not market performance.

Latest run (2 cores, Node v22.22.3): 93 features on 8,000 bars in
136.0 ms (58,815 bars/s); average evaluation 300.7 ms/candidate
(199.6 candidates/min); backtest 54.9 ms for 12,500 bars. Calibration with
executable target and disjoint validation window: 0 false positives over 8 null
runs; validated detection 1/2 runs at horizon 5 long-only and 2/2 at horizon 1
long-short. These rates rest on 2 signal seeds and are not evidence
of general power.

## 11. Accepted limits

- **Scale**: the measured throughput (see §8 of the benchmarks) allows thousands
  of evaluations per hour on a panel of a few dozen symbols, not a
  million experiments. The million remains a goal conditional on
  parallelization and statistical relevance, not a claim.
- **Windows**: with the defaults, 20% of the dates are reserved for the holdout,
  30% of development for validation and the rest for research. This
  separation shortens the research history; `windowFraction: 0` restores
  the old behavior but is no longer an independent validation.
- **Only one real test asset**: imported real panels depend on the
  available data; synthetic panels prove nothing about
  markets.
- **Models**: histogram trees (quantile bins) instead of exact
  splits; ridge without internal cross-validation of hyperparameters.
- **Costs**: simple parametric models (commission + slippage + impact),
  no order book or latency.
- **PBO/reality check**: computed on the validation finalists, not on
  all research artefacts; dependent on the number of candidates
  and the length of the series; below 8 aligned dates they are disabled
  rather than simulated.
- **No generalized nested CV**: the research/validation/holdout separation
  is chronological and single; hyperparameters are not re-optimized
  in an inner loop per outer fold.
- **No cross-comparison** with Qlib/vectorbt/tsfresh: impossible without
  running Python, outside the scope of the runtime.

## 12. Relationship with the `src/engine/research/` laboratory

The merge of `main` brought in a distinct **research laboratory**
(`src/engine/research/`, migration `007_quantitative_research`, API and opt-in
autonomous job). The two layers share intentions but not the same
contract:

| Aspect | `engine/research/` (main) | `engine/discovery/` (this branch) |
| --- | --- | --- |
| use | HTTP service + scheduled job, 250 candidates/call, 4 launches/h | CLI and module, long campaigns outside requests |
| features | OHLCV catalogue + closed expression DSL | 93 versioned definitions, systematic truncation test |
| search | random, discrete TPE, mutations, successive halving | + NSGA-II, Pareto symbolic GP |
| validation | walk-forward, locked test, BY FDR, DSR, PBO | + single-use holdout vault, reality check, purge/embargo verified fold by fold |
| execution | factor returns, turnover costs | full portfolio: constrained weights, lag, slippage, impact, turnover |
| persistence | 007 tables + trial register | separate research database, SHA-256 artefacts, checkpoints |

**This is a duplication to deal with, not an asset.** Two engines that
implement FDR/DSR/PBO separately can diverge. Immediate decision:
neither one is removed without measurement; consolidation is recorded
as task P4-12 in `docs/archive/PLAN-PRIORISE.md`. Preferred path: make
`discovery/` the statistical core (causal features, holdout, costs) and
`research/` the application facade (API, scheduler, application SQLite registry),
removing the redundant implementations after non-regression tests.

**P4-12 status:** the statistics are consolidated: `research/statistics.js`
delegates FDR, the HAC kernel, PSR/DSR, PBO, Φ and Pearson to this module, with its
documented conventions. Measurements and defects fixed:
`docs/archive/DISCOVERY-REPORT.md` §4 ter.
