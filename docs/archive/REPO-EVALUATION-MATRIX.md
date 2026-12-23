# Repository evaluation matrix — discovery engine

All rows were verified on **2026-12-03** via the GitHub REST API
(`GET /repos/{owner}/{repo}` for licence, stars, last push, archival status;
`GET /repos/{owner}/{repo}/license` for the text when the SPDX is
`NOASSERTION`). Stars and dates are those returned that day; they serve to gauge
maintenance, not to rank quality.

Context reminder: AEGIS runs on Node.js **with no external dependency**
(`dependencies: {}`). Any copied code would therefore have to be ported, tested
and justified line by line. The default decision is **independent
re-implementation of ideas**, after reading the sources, and not importing Python
packages.

## 1. Repositories already studied in the audit phase

| Repository | Licence | Stars | Last push | Modules reviewed | Decision | Reason / limit |
| --- | --- | ---: | --- | --- | --- | --- |
| `HKUDS/Vibe-Trading` (MIT) | MIT | 39,576 | 2026-12-03 | agent pipeline, backtest, execution | **Ideas only** (orchestration, agent journal) | Very close functionally, but Python + LLM dependencies; no code reuse, no order execution taken over |
| `TauricResearch/TradingAgents` (Apache-2.0) | Apache-2.0 | 124,613 | 2026-12-01 | agent roles, debates, memory | **Ideas only** (separation of proposal / critique) | Repository without tests at the time of the study; non-deterministic LLM agents, unsuited to reproducible statistical validation |
| `mementum/backtrader` (GPL-3.0) | GPL-3.0 | 23,857 | 2024-08-19 | event engine, slippage, commissions | **Rejected for code** | GPL-3.0 incompatible with the project licence; the event model was re-implemented as a vectorised loop |
| `quantopian/zipline` (Apache-2.0) | Apache-2.0 | 20,290 | 2024-02-13 | clock, ledger, costs, calendar | **Ideas only** | Low activity; ledger and calendar re-implemented without dependencies |
| `StockSharp/StockSharp` (proprietary EULA) | NOASSERTION (EULA) | 11,195 | 2026-11-29 | connectors, simulation | **Rejected** | Proprietary licence, C#, brokerage connectivity out of scope |
| `QuantConnect/Lean` (Apache-2.0) | Apache-2.0 | 22,858 | 2026-12-03 | replaceable handlers, data feed, brokerage model | **Ideas only** (cost configurability) | Massive C#/.NET stack; the principle “costs = explicit configuration” is retained, not the code |

## 2. New sources evaluated for the discovery layer

| Repository | Licence | Stars | Last push | Modules studied | Decision | Reason / limit |
| --- | --- | ---: | --- | --- | --- | --- |
| `microsoft/qlib` | MIT | 50,823 | 2026-11-04 | `qlib/workflow` (task/R recorder), rolling `DataHandler`, expression engine | **Ideas, re-implemented**: point-in-time rolling tasks, run recording, variable expressions | The Alpha158 expression engine and the disk cache are tied to pandas/pyarrow; re-implemented in pure JS. No comparative performance test against Qlib (out of scope: no Python execution in this repository) |
| `polakowo/vectorbt` | **Apache-2.0 + Commons Clause** | 10,026 | 2026-11-28 | separation of signals/execution, `Portfolio.from_signals`, stats | **Ideas only**; **no code copied** | The Commons Clause prohibits resale and is not OSI; text verified via `/license`. The “scores → target weights → execution” separation was re-implemented |
| `blue-yonder/tsfresh` | MIT | 9,496 | 2026-11-30 | massive feature extraction, `FeatureSelector`, FDR, `calculate_relevance_table` | **Ideas, re-implemented**: relevance filtering + FDR before selection | The ~780 features and distributed acceleration rely on pandas/dask; here 93 deterministic definitions, tested for causality. No cross-benchmark (Python API unavailable in the runtime) |
| `optuna/optuna` | MIT | 15,135 | 2026-11-29 | samplers, pruners (`SuccessiveHalvingPruner`, `MedianPruner`), `Study` storage | **Ideas, re-implemented**: versioned space, successive halving, deduplication by fingerprint, resource promotion | Optuna’s relational storage and TPE samplers are not taken over; ours is SQLite and deterministic (seed → same sample) |
| `mlflow/mlflow` | Apache-2.0 | 29,070 | 2026-12-03 | tracking (runs, params, metrics, artifacts), lineage | **Ideas, re-implemented**: runs/experiments/artefacts with SHA-256 hash, statuses and events | No MLflow server or REST client; local SQLite database and JSON files, sufficient for the required traceability |
| `quantopian/alphalens` | Apache-2.0 | 4,536 | 2024-02-12 | `get_clean_factor_and_forward_returns`, IC by date, quantiles | **Ideas, re-implemented**: rank IC by date, ICIR, returns by quantile | Low activity since 2024; depends on pandas. The formulas are rewritten and tested (Newey-West, FDR) |
| `quantopian/pyfolio` | Apache-2.0 | 6,448 | 2023-12-23 | performance metrics, drawdown, turnover | **Ideas, re-implemented**: Sharpe, Sortino, drawdown, turnover, costs | Inactive; heavy dependencies. Metrics recomputed in `backtest.js` and verified by tests |
| `scikit-learn/scikit-learn` | BSD-3-Clause | 68,458 | 2026-12-03 | Ridge, ElasticNet, forests, boosting, KFold | **Behavioural reference**, code not copied | The models are rewritten in JS (ridge solved by normal equations, trees by histograms). Quality tests: forest/boosting > ridge on a non-linear relationship; ridge ≈ OLS on a linear one |
| `statsmodels/statsmodels` | BSD-3-Clause | 11,783 | 2026-12-03 | HAC Newey-West, multiple tests | **Behavioural reference** | HAC formulas and Benjamini-Hochberg/Yekutieli rewritten and tested on analytical cases (zero mean, trend) |
| `TA-Lib/ta-lib-python` | BSD-2-Clause | 12,457 | 2026-11-28 | RSI, ATR, volatility | **Rejected** (C/Cython API) | Requires the C library; the indicators used (incremental RSI, Parkinson, Amihud) are re-implemented and checked by numerical equivalence |
| `skfolio/skfolio` | BSD-3-Clause | 2,695 | 2026-12-02 | portfolio optimisation, constraints | **Not integrated** | Covers advanced allocation, off the critical path of discovery; candidate for a later phase (risk constraints) |
| `dcajasn/Riskfolio-Lib` | BSD-3-Clause | 4,639 | 2026-11-04 | CVaR, HRP, constraints | **Not integrated** | Heavy dependencies (C++/cvxpy); HRP already exists in `src/engine/portfolio.js` |
| `trevorstephens/gplearn` | BSD-3-Clause | 1,901 | 2026-08-14 | symbolic genetic programming, protected operators, parsimony | **Ideas, re-implemented** | The GP is rewritten in pure JS with protected operators, algebraic simplification and a size/quality Pareto front |
| `deap/deap` | **LGPL-3.0** | 6,466 | 2026-04-17 | `creator`, `toolbox`, NSGA-II selection | **Rejected for code** | LGPL-3.0: copying and derivation incompatible with the repository’s policy; NSGA-II re-implemented (non-dominated sorting + crowding) |

## 3. Summary of decisions

- **Copied code: none.** No file from these repositories was copied; only
  architectural ideas and public mathematical definitions were re-implemented
  and tested.
- **Blocking licences**: GPL-3.0 (backtrader), LGPL-3.0 (deap), Commons
  Clause (vectorbt), EULA (StockSharp).
- **Permissive licences but incompatible stack**: Qlib, tsfresh, Optuna,
  MLflow, alphalens, pyfolio, scikit-learn, statsmodels, TA-Lib, gplearn —
  Python/pandas/Cython against a dependency-free Node runtime.
- **Set aside for now, not ruled out**: skfolio, Riskfolio-Lib
  (advanced allocation); they would become relevant if the scope extends to
  constrained portfolio optimisation.

## 4. What this matrix does not prove

- No performance comparison has been made between our modules and these
  repositories: running them would require installing Python, pandas and their
  dependencies, which are not part of the current Node runtime. This integration choice is not a technical impossibility of evaluating Python separately.
- Star counts measure neither code quality nor the statistical validity of methods.
- The ideas taken over (successive halving, NSGA-II, FDR, HAC, PBO) are
  published methods; the implementations are independent and tested, but they
  do not benefit from these projects’ code review.

## 5. Source-level verification (shallow clones, 2026-12-03)

The eight repositories below were cloned with `git clone --depth 1` into a
temporary directory, **without installation, without executing their code and
without copying into the repository**. The source files were opened directly. The
commits are those of the clones; the API push dates in the table above may
differ (other branches).

| Repository | Cloned commit | Source files inspected | Finding |
| --- | --- | --- | --- |
| `microsoft/qlib` | `5435523` (2026-10-08) | `qlib/workflow/task/gen.py` (`RollingGen`, `task_generator`), `qlib/data/dataset/handler.py` (`DataHandler`), `qlib/data/ops.py` (`Rolling`, `Ref`), `examples/benchmarks/LightGBM/workflow_config_lightgbm_Alpha158.yaml` | MIT confirmed. The workflows indeed use the target `Ref($close, -2) / Ref($close, -1) - 1`, which excludes the move already realised before execution: this is the same alignment as our `executionLag = 1`. Rolling and recorder confirm the value of separating tasks from runs, without reusing code. |
| `polakowo/vectorbt` | `16eae93` (2026-11-28) | `LICENSE.md`, `vectorbt/portfolio/base.py` (`Portfolio`, `from_signals`) | **Apache-2.0 + Commons Clause** licence confirmed in the text (“right to Sell” excluded). Signals/portfolio separation confirmed; non-OSI, so ideas only. |
| `blue-yonder/tsfresh` | `655cddf` (2026-11-30) | `tsfresh/feature_selection/relevance.py` (`calculate_relevance_table`, `fdr_bh`/`fdr_by`), `selection.py`, `transformers/feature_selector.py` | MIT confirmed. Selection indeed relies on relevance p-values then Benjamini-Hochberg/Yekutieli; our IC/HAC → FDR pipeline follows the same logic, without the pandas extractors. |
| `optuna/optuna` | `a2b99b2` (2026-11-30) | `optuna/pruners/_successive_halving.py`, `optuna/pruners/_median.py`, `optuna/study/study.py` (`Study.optimize`), `optuna/storages/_rdb/models.py` | MIT confirmed. Successive halving and relational storage confirmed. Our implementation remains deterministic and SQLite, without taking over TPE or the async code. |
| `mlflow/mlflow` | `6e9bca3` (2026-12-03) | `mlflow/store/artifact/artifact_repo.py`, `mlflow/store/artifact/cli.py`, `mlflow/server/auth/sqlalchemy_store.py` | Apache-2.0 confirmed. The runs/params/metrics/artefacts model and the SQL store confirm the choice of a local registry; no MLflow server or client is needed here. |
| `trevorstephens/gplearn` | `0390aea` (2026-01-11) | `gplearn/_program.py` (fitness, `parsimony_coefficient`), `gplearn/functions.py` (protected operators), `gplearn/tests/test_functions.py` | BSD-3-Clause confirmed. Protected operators and parsimony penalty confirmed; our GP takes over these principles with simplification and a Pareto front, without copied code. |
| `HKUDS/Vibe-Trading` | `b997a1d` (2026-12-03) | `agent/backtest/`, `agent/cli/commands/execution.py`, `live.py`, `paper_trade.py`, `agent/tests/` | MIT confirmed. The repository contains a live/paper execution chain and connectors; these paths are explicitly out of scope here. Only the ideas of logging and of proposal/evaluation separation are retained. |
| `TauricResearch/TradingAgents` | `121265d` (2026-11-25) | `src/agents/`, `src/engine/`, `src/tools/`, `specs/agents/`; search for tests | Apache-2.0 confirmed. No test file found in the clone; non-deterministic role/debate architecture, unsuited to reproducible statistical validation without an additional harness. |

Scope of this verification: six repositories were subject to a targeted reading
of source files; for Vibe-Trading and TradingAgents, the additional evidence
above concerns licences and directory layout, not a full review of their
implementations. The other entries remain a documentary/metadata
pre-selection and do not constitute an exhaustive source review of all the
candidates requested. The most useful point for this repository is Qlib’s target
convention, which directly motivated the `executionLag` alignment correction in `data.js`,
`features.js` and the purge folds.

## 3. OPERATION OVERDRIVE — 2026-12-21

47 repositories proposed and evaluated; structured source of truth: `docs/oss/evaluation-2026-12-21.json`
(published to the vault: one `DEPOT--*` note per repository in `16_Technique`). Code read at the commit
indicated for 12 of them (shallow clones). Lean is now **ported** (statistics), and
no longer “ideas only”; Qlib moves from ideas to **porting** of Alpha158.

| Decision | Repositories |
|---|---|
| Integrated | lightweight-charts (vendored), shellcheck, actionlint, zizmor, gitleaks, OSV-Scanner, Trivy, Semgrep (audit), Dependabot |
| Ported with attribution | Qlib (Alpha158, IC analytics), Lean (portfolio and transaction statistics), yfinance (history quality) |
| Ideas re-implemented | backtesting.py, vectorbt (formulas only: AGPL / Commons Clause), litellm (LLM router), OpenBB (API inventory, AGPL), public-apis, Scorecard (CI criteria), Syft (SBOM), Playwright (browser checks) |
| Set aside (reason in the JSON) | FinRL, ECharts, Plotly, visx, AOS, Motion/Framer Motion, GSAP, react-three-fiber, drei, shadcn/ui, Tailwind, axios, FastAPI, Supabase, sh, detect-secrets, Grype, Checkov, Ruff, Bandit, mypy, pytest, pre-commit, SonarQube, Commitizen, semantic-release |
