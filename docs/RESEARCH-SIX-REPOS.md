# In-depth study of six reference repositories

- **Date**: 2026-12-02 (Phase 3 of the ten-phase plan; source-level rewrite
  after review — the first version stopped at a README matrix).
- **Method**: `--depth 50` clones in `/tmp/studies/` (ephemeral), reading of the
  **sources** (not only the READMEs), measured counts of files, lines and test
  files, last commit dates, licences verified in the repositories. The `LOC`
  counters = `wc -l` on the source files (comments and blank lines included);
  “test files” = names containing `test`.
- **Reuse principle**: no code copied (see `docs/LICENSE-ANALYSIS.md`). Adaptations
  are conceptual, except for purely statistical methods explicitly attributed (§8).

## 0. Measured quantitative inventory

| Repository | Source files | LOC | Test files | Last commit | Licence |
|---|---:|---:|---:|---|---|
| QuantConnect **LEAN** | 5,114 (cs/py/ts) | 834,764 | 850 | 2026-12-02 | Apache-2.0 |
| **Vibe-Trading** | 2,719 (py/ts) | 628,072 | 1,215 | 2026-12-02 | **MIT** (+NOTICE) |
| **StockSharp** | 1,940 (cs) | 479,484 | 250 | 2026-11-29 | **Proprietary EULA** |
| **Zipline** | 288 (py) | 114,070 | 88 | 2020-10-14 | Apache-2.0 |
| **Backtrader** | 345 (py) | 55,529 | 95 | 2023-04 | **GPL-3.0** |
| **TradingAgents** | 162 (ts) | 41,654 | **0** | 2026-11-25 (v1.0.1) | Apache-2.0 |
| *AEGIS (reference, 2026-12-03)* | *src: 19,262 LOC / tests: 8,152 LOC / scripts: 1,930 LOC* | — | *231 tests, 35 files* | — | *user decision* |

The six repositories represent ~2.1 M lines studied. AEGIS is two orders of
magnitude smaller: the study concerns **patterns** (architectural motifs,
measurement methods, proof disciplines), not code to transplant.

## 1. Vibe-Trading (MIT) — the repository closest functionally

Reading of `agent/backtest/` (regime, validation, metrics, run cards).

### Mechanisms read in the sources

- **`agent/backtest/validation.py` (649 lines) — permutation test**
  (`monte_carlo_test`, L34): shuffles the order of trade PnLs; null hypothesis
  “the observed result is no better than a random ordering of the same
  trades”; `p_value = count(sim ≥ observé) / n_simulations` (L98);
  1,000 draws, seed 42; p5/p25/p50/p75/p95 equity bands for a fan chart; memory
  guard `keep_paths = n_simulations × n_pnls ≤ 2 000 000` (L74).
  `_path_metrics` (L127) requires strictly positive equity at each step, otherwise
  `None` (never a silent partial result).
- **`validation.py` — bootstrap CI of Sharpe** (`bootstrap_sharpe_ci`, L152):
  1,000 resamples, percentile CI, argument validation (booleans rejected,
  `n_bootstrap ≥ 1`), explicit seed.
- **`validation.py` — consistency walk-forward** (`walk_forward_analysis`,
  L248): sequential non-overlapping windows; **boundary returns are included**
  (comment L305: a naive `pct_change` on the slice “silently discarded all
  boundary moves”); `consistency_rate` = profitable windows / total; the
  docstring **bounds the scope**: “consistency diagnostic of an existing backtest,
  not parameter training or OOS testing”.
- **`agent/backtest/regime.py` (246 lines) — edge density**
  (`compute_edge_density`, L24): fraction of asset pairs whose rolling |ρ|
  (60 bars) crosses 0.5 — a scalar gauge of “how merged the market is”; NaN during
  warm-up; “undefined pairs are missing evidence, not non-edges” (L50).
  **`detect_regimes` (L60)**: a state machine with **hysteresis (Schmitt trigger)**
  — entry at 0.65, exit at 0.45, anti-oscillation dead band; **causal** backward
  smoothing (“A centered window here silently reads the future”, L86).
- **`agent/backtest/frozen.py`**: experiment inputs **frozen and sha256-verified**,
  without network; path-escape check (`is_relative_to(root)`) against malicious
  snapshots.
- **`agent/backtest/run_card.py`**: “trust layer” — JSON + Markdown run card per
  execution: model provenance, file hashes, artefact inventory, scalar metrics
  kept separate from structured ones.
- **`agent/backtest/metrics.py`**: stats by exit reason, turnover series
  (positions / trades / executions), `_tail_shape_metrics` (distribution tail),
  `effective_bars_per_year` derived from the actual index.

### What AEGIS takes from it

| Vibe mechanism | Status in AEGIS |
|---|---|
| Permutation test + bootstrap CI | **Adopted in the bench** (§8, `scripts/benchmark-algorithm.js`); was still noted as a “candidate” in the roadmap |
| Walk-forward, boundary returns included | **Adopted in the bench**: 5 chronological windows + consistency rate (`walk_forward` in the JSON, §8); half-sample stability remains as a complement |
| Edge-density hysteresis | **Adopted in code** (§8): Schmitt trigger on the volatility path in `detectMarketRegime` (`src/engine/forecasting.js`) |
| Omega, inverse volatility, ERC, diversification ratio, turnover | **Adopted in code** (§8): `statistics.js`, `portfolio.js`, `backtest.js`, bench |
| Frozen sha256 inputs | Partial: deterministic seed 20261202 + frozen DGP; hashed snapshots = roadmap item |
| Provenance run card | Partial: `correlation_id` + pipeline `stages.*` artefacts; dedicated run card = roadmap item |
| Docstring bounding the scope (“no OOS”) | Discipline adopted: no bench figure is presented as real OOS (`docs/BENCHMARKS.md` §6) |

## 2. TradingAgents (Apache-2.0) — 162 files, **zero tests**

### Mechanisms read in the sources

- **`src/agents/budget.ts` — context budget**: estimate at 2 characters/token,
  deliberately conservative (“market data tokenizes densely: digits and tables”);
  when it no longer fits, the **oldest results are pruned first**, replaced by a
  reusable id pointer; **never** agent reports, loaded skills, or results the model
  has not yet seen (L47 `elidable`).
- **`src/agents/loop.ts` — caps**: `timeMs` / `turnTokens` ceilings;
  `capReached` → status `capped` + **forced `WRAP_UP`** (final answer from what is
  available, stating what is missing); grace period `reserveMs` to allow that answer.
- **`src/agents/prompts.ts`**: **citation by id** discipline (`[e7]`, L15);
  `DATA_NOT_INSTRUCTIONS` (tool results are data, not orders);
  `COMPACTION_INSTRUCTIONS` (L105): the summary keeps instruments/dates, figures +
  tool + date, conclusions **with what they rested on**, inferences marked as
  inferences, open questions; `LESSON_SYSTEM` (L127): review a decision “without
  hindsight claims”.
- **Measurement**: 162 TypeScript files, 41,654 lines, **0 test files**
  (`find -name '*test*'` → 0). An untested LLM agent, with unbounded cost.

### What AEGIS takes from it

- The **`epistemic`** block (facts / estimates / hypotheses,
  `src/engine/pipeline.js` L492) takes up the flow “independent hypotheses →
  contradiction → traced synthesis” without an LLM: the cross-layer contradiction
  diagnostic (`src/engine/diagnostics.js` L142) materialises the debate, and the
  FACT/ESTIMATE/HYPOTHESIS labelling of the weekly report takes up the rule
  “inference marked as inference”.
- The lesson **without retrospective claims** corresponds to the `learning.js`
  loop (lesson = verified observation, bounded penalty, never a rewrite of history).
- **Rejected**: multiple LLM agents (runtime dependency, cost, 0 tests) —
  incompatible with “zero dependencies” and “no model change without validation”.

## 3. Backtrader (GPL-3.0) — decoupled analysis layer, GPL contagion

### Mechanisms read in the sources

- **`backtrader/analyzer.py` L89 — base class `Analyzer`**: binds the analyser to
  the strategy (`self.datas`, `notify_trade/order/cashvalue`), cycle
  `start/stop/next/prenext`, and imposes a single contract: **`get_analysis()`
  returns a dict-like**. The usage pattern is free (“The mode of operation is open
  and no pattern is preferred”).
- **`backtrader/cerebro.py` L643**: `addanalyzer` / `addobserver` /
  `addstrategy` — declarative composition.
- **`analyzers/`: 16 analysers**, including `sharpe.py` (risk-free rate conversion
  Days 252 / Weeks 52 / Months 12 / Years 1, option `devstd_sample`), `sqn.py` L78:
  `SQN = √n × moyenne / écart-type` with the explicit caveat **“reliable when
  the number of trades ≥ 30”**, `calmar`, `drawdown`, `tradeanalyzer`, `pyfolio`.
- **`linebuffer.py`**: `LineBuffer` with a dual `next()` / `once()` mode —
  event-driven or vectorised execution on the same semantics.
- **49 indicators**, 95 test files, last commit 2023-04 (frozen).

### What AEGIS takes from it

- **Concept only (GPL is incompatible with zero dependencies)**: metrics live in a
  layer **decoupled from the decision** — exactly the rule applied: Sharpe/Sortino/Calmar,
  MAE/RMSE, hit rate and stability are produced by `scripts/benchmark-algorithm.js`,
  never by `src/engine/`.
- The SQN example (reliability only at n ≥ 30) **intersects the recalibration rule**
  of AEGIS (`src/engine/recalibration.js` L68: no change if n < 30 in the regime) —
  convergent, but not copied.
- **No GPL code incorporated.**

## 4. Zipline (Apache-2.0) — clock, costs, ledger

### Mechanisms read in the sources

- **`zipline/gens/sim_engine.pyx` L26**: event clock
  `BAR / SESSION_START / SESSION_END / BEFORE_TRADING_START_BAR`;
  `MinuteSimulationClock` yields (timestamp, type) — the simulation never depends
  on the wall clock.
- **`gens/tradesimulation.py`**: `AlgorithmSimulator.transform` — per bar: order
  execution → transactions → commissions → `metrics_tracker`; `once_a_day` hooks;
  explicit order-cancellation policies.
- **`finance/slippage.py` L247 — `VolumeShareSlippage`**: **quadratic** impact
  `prix × (1 ± price_impact × volume_share²)`, `volume_limit` 2.5 % of the bar's
  volume by default, `price_impact` 0.1; a `LiquidityExceeded` exception rather
  than a silent partial fill. Abstract base `SlippageModel` + interchangeable
  `NoSlippage` / `FixedSlippage` / `MarketImpactBase`.
- **`finance/commission.py`**: abstract `CommissionModel`; `PerShare`,
  `PerContract`, `PerTrade`, `NoCommission`.
- **`finance/ledger.py` L41 — `PositionTracker`**: `execute_transaction`,
  `handle_commission`, splits/dividends; stats **cached on a dirty flag** (L288);
  `PeriodStats = (net_liquidation, gross_leverage, net_leverage)`.

### What AEGIS takes from it

- **Modular cost model**: `backtest.js` applies a flat `transactionCostBps` cost and
  **honestly documents what it does not cover** (L187: “covers neither spread, nor
  slippage, nor market impact”). A Zipline-style quadratic slippage remains a
  candidate, but would require real volume series — outside the current
  zero-dependency scope.
- The **separation clock / execution / ledger** corresponds to the AEGIS pipeline
  stages (`ingest → context → analysis → forecast → decision → persist`, artefacts
  `stages.*`).

## 5. StockSharp (proprietary EULA) — study only, no code

### Mechanisms read in the sources

- **`Algo.Testing/Emulation/MarketEmulator.cs` L7**: “Market emulator v2 with
  modular architecture” — wraps `MatchingEngineAdapter` and adds random volumes,
  tick/L1 → order book conversion, candle matching, commissions, price limits.
  Emulation is an **adapter that wraps** the real adapter (decorator), not a parallel mode.
- **`Algo.Testing/EmulationMessageAdapter.cs`**: `MessageAdapterWrapper` wrapper —
  the whole backtest is a **message reduction** (generator → adapter → portfolio).
- **`Algo.Testing/Generation/`**: `MarketDataGenerator`, `MarketDepthGenerator`,
  `OrderLogGenerator`, `TradeGenerator` — synthetic data per observability layer.
- **Scale**: 1,940 C# files, 479,484 lines, 250 test files, 381 indicator files.

### What AEGIS takes from it

- **No code**: EULA licence, usage studied only (see `docs/LICENSE-ANALYSIS.md`).
- **Documentary inspiration**: the “emulator = message reduction” pattern confirms
  that the AEGIS synthetic bench must remain an instrumentation layer distinct from
  the decision engine (choice already applied: the DGP lives in `scripts/`, not in
  `src/engine/`).

## 6. QuantConnect LEAN (Apache-2.0) — handlers replaceable by configuration

### Mechanisms read in the sources

- **`Engine/LeanEngineAlgorithmHandlers.cs` L37**: container of **13
  interfaces** — `IResultHandler`, `ISetupHandler`, `IDataFeed`,
  `ITransactionHandler`, `IRealTimeHandler`, `IMapFileProvider`,
  `IFactorFileProvider`, `IDataProvider`, `IDataCacheProvider`,
  `IObjectStore`, `IDataPermissionManager`, `IDataMonitor`…
- **`FromConfiguration` (L229)**: each handler is resolved **by type name in
  configuration** (`Config.Get("setup-handler", "ConsoleSetupHandler")`
  → `composer.GetExportedValueByTypeName<T>`): replacing backtest execution with live
  execution = changing one configuration line.
- **`Engine/LeanEngineSystemHandlers.cs`**: `IApi`, `IMessagingHandler`,
  `IJobQueueHandler`, `ILeanManager` — separated from the algorithm handlers.
- **`Engine/DataFeeds/`**: `AggregationManager : IDataAggregator`, symbol-chain
  providers **with a decorator cache** (`CachingFutureChainProvider`);
  **`Engine/TransactionHandlers/`**: `ITransactionHandler` with `Backtesting` and
  `Brokerage` implementations.
- **Scale**: 5,114 files, 834,764 lines, 850 test files, active on the day of the study.

### What AEGIS takes from it

- **Plugin architecture confirmed**: the ingestion / analysis / forecast / decision /
  persistence granularity of AEGIS is the right one — the diagnostics added (ADR-010)
  are a descriptive “handler” that **does not feed the scoring**, in the same way that
  a replaceable `IDataFeed` does not decide the strategy.
- **Rejected**: porting the full framework (4,574 C# + Python files for a need covered
  by `pipeline.js` + scheduler).

## 7. Traceability table (study → AEGIS location)

| # | Mechanism studied | Repository (file) | Status | AEGIS location |
|---|---|---|---|---|
| 1 | Permutation test + bootstrap CI | Vibe `validation.py` L34/L152 | **Adopted (bench)** | `scripts/benchmark-algorithm.js` §significance |
| 2 | Walk-forward, boundaries included | Vibe `validation.py` L248 | **Adopted (bench)** | `benchmark-algorithm.js` `walkForwardConsistency` (5 windows + consistency) |
| 3 | Schmitt hysteresis of regime | Vibe `regime.py` L60 | **Adopted (code)** | `src/engine/forecasting.js` `detectMarketRegime` (band 30–38 %) |
| 3b | Omega ratio | Vibe `metrics.py` L638 | **Adopted (code)** | `src/engine/statistics.js` `omegaRatio`; `backtest.js` `risk_metrics.omega_ratio` |
| 3c | Inverse volatility + ERC | Vibe `optimizers/equal_volatility.py`, `risk_parity.py` | **Adopted (code)** | `src/engine/portfolio.js` `equalVolatilityWeights`, `equalRiskContributionWeights` |
| 3d | Diversification ratio | Vibe `risk_xray.py` L380 `_diversification` | **Adopted (code)** | `src/engine/portfolio.js` `diversificationRatio` (HRP diagnostics) |
| 3e | Turnover `0.5 × Σ|Δw|` | Vibe `metrics.py` L501 `calc_turnover_series` | **Adopted (bench)** | `benchmark-algorithm.js` `turnoverBetweenWindows` |
| 4 | Frozen sha256 inputs / run card | Vibe `frozen.py`, `run_card.py` | Partial | seed 20261202, `correlation_id`, `stages.*` |
| 5 | Epistemic labelling, citation by id | TradingAgents `prompts.ts` | Adopted (concept) | `pipeline.js` L492 `epistemic`; `weeklyReport.js` labels |
| 6 | Lesson without hindsight | TradingAgents `LESSON_SYSTEM` | Adopted (concept) | `learning.js` (verified lesson, penalty min(0.12; 3×)) |
| 7 | Caps + forced synthesis | TradingAgents `loop.ts` | Rejected (LLM) | — |
| 8 | Metrics decoupled from the decision | Backtrader `analyzer.py` | Adopted (principle) | `scripts/benchmark-algorithm.js` only |
| 9 | Reliability caveats at n ≥ 30 | Backtrader `sqn.py` L46 | Convergent | `recalibration.js` L68 (rule n < 30) |
| 10 | Event clock / ledger | Zipline `sim_engine.pyx` L26 | Adopted (structure) | pipeline `stages.*` stages |
| 11 | Quadratic volume slippage | Zipline `slippage.py` L247 | Not adopted (data) | `backtest.js` L187 documents the gap |
| 12 | Emulator = message reduction | StockSharp `MarketEmulator.cs` | Inspiration | DGP isolated in `scripts/` |
| 13 | Handlers replaceable by config | LEAN `FromConfiguration` L229 | Adopted (principle) | 6 pipeline stages, unscored diagnostics |

## 8. Methods adopted in code (this iteration)

**Nine methods from Vibe-Trading (MIT licence, generic statistical methods)**
were adapted and coded in AEGIS. Two distinct layers:

**Measurement layer** — `scripts/benchmark-algorithm.js`, no decision behaviour
modified, **additive** fields in the JSON (neutral control: 0 removed, 0 modified
on existing metrics):

1. **Paired permutation test** (two-sided, signs) on the differences in interval
   score / pinball / MAE / coverage between the old rule and v2.
2. **95 % percentile bootstrap CI** of the mean Sharpe per strategy
   (windows resampled with replacement).
3. **5-window chronological walk-forward**: coverage per window +
   consistency rate (windows whose coverage holds the target − 10 pts).
4. **Turnover between windows** `0.5 × Σ|Δw|` per strategy — rebalancing churn
   becomes measurable (greedy 0.138; HRP 0.082; inv-vol 0.005).

**Algorithm layer** — `src/engine/`, tested in
`tests/20-algorithm-core.test.js` (test “Prédation Vibe-Trading”):

5. **Omega ratio** (`omegaRatio`, threshold gain 0): exposed in
   `risk_metrics.omega_ratio` of the backtest.
6. **Inverse-volatility weighting** (`equalVolatilityWeights`): reference rule in the
   bench + component already used in the 85/15 HRP blend.
7. **Equal risk contribution** (`equalRiskContributionWeights`): multiplicative
   iteration without dependency (scipy SLSQP replaced), inverse-volatility fallback
   assumed on a degenerate covariance.
8. **Diversification ratio** (`diversificationRatio`): added to the HRP diagnostics
   (descriptive, never scored — ADR-010).
9. **Schmitt trigger** in `detectMarketRegime`: 30–38 % dead band on the backward
   volatility path — removes threshold flip-flopping; point threshold and drawdown preserved.

Deterministic draws (seed 20261202, `mulberry32`). Full attribution: header
comments in each file + attribution table in `docs/LICENSE-ANALYSIS.md` §4.

## 9. Rejected choices and reasons

| Element | Repository | Reason for rejection |
|---|---|---|
| Full event-driven framework | Backtrader, Zipline | Redundant with the 6-stage pipeline; useless re-implementation |
| StockSharp code | StockSharp | Proprietary EULA — no reuse possible |
| Backtrader code | Backtrader | GPL-3.0 — contagion incompatible with zero dependencies |
| Multiple LLM agents, caps, compaction | TradingAgents | Runtime LLM dependency, unbounded cost, **0 tests** on their side |
| Full LEAN clock/ledger | LEAN | 834k lines for a need covered by `pipeline.js` + scheduler |
| Quadratic slippage | Zipline | Requires real volumes; `transactionCostBps` + honest documentation suffice for the current scope |
| Message-based emulator | StockSharp | Documentary inspiration only (licensing) |

## 10. Compatibility and licence

See `docs/LICENSE-ANALYSIS.md` §4: **nine methods** were adapted into code (§8), all
taken solely from the **Vibe-Trading (MIT)** repository and all attributed
(header comments + attribution table). The other repositories remain conceptual:
LEAN (Apache-2.0) and Zipline (Apache-2.0) are studied without code copying,
StockSharp (EULA) and backtrader (GPL-3.0) are studied without any reuse,
TradingAgents is ignored for lack of tests and of a usable licence. No GPL or
proprietary code is incorporated.
