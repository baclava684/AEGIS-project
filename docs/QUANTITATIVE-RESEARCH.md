# Quantitative research laboratory

**Status:** experimental foundation integrated, with no claim of predictive performance.
**Version:** `aegis-research-engine-1.1.0` · **Date:** 2026-12-26.

## 1. Purpose and safety boundary

The engine generates, samples, tests, compares and stores research factors. It places no orders, does not write into production forecasts, does not retrain the forecasting engine and never promotes a factor automatically. A positive decision only means **candidate for human review**.

The engine is deliberately bounded. It provides a deterministic symbolic generator, a multi-fidelity search, search methods for discrete configurations and a durable SQLite registry. It is not yet a distributed computing cluster, nor an optimizer able to run millions of backtests in a single call.

## 2. Data and feature space

Modules: `src/engine/research/featureCatalog.js`, `expressions.js` and `validation.js`.

### Daily features

`buildMarketFeatureMatrix()` validates dates and closes, neutralizes inconsistent OHLC without inventing missing values, imposes a cutoff date and returns missing data as `NaN` (never as zero). The catalog describes each feature: formula, sources, availability, lookback, unit and temporal assumptions.

Among the variables computed at close `t`:

- simple return `C_t/C_(t-1)-1` and log return `ln(C_t/C_(t-1))`;
- momentum `C_t/C_(t-w)-1` for the configured windows;
- realized volatility, sample standard deviation of log returns over `w` sessions, not annualized;
- z-score of the log price, drawdown from the rolling high, simple 14-session RSI;
- z-score of log volume and log turnover, volume change and `C × V`;
- OHLC range `(H-L)/C` (range proxy, **not** a quoted spread), ATR/close and 5/20 volatility ratio.

The windows are explicit, but generation is not limited to these indicators: AST expressions compose the available features into new transformations and interactions.

### Cross-asset relationships and event data

`buildCrossSectionalFeatureMatrix()` aligns returns by date and produces relative return, cross-sectional rank and rolling correlation to peers. It refuses to fill a missing observation through look-ahead. A cross-sectional conclusion requires, however, a complete historical universe without survivorship bias, which is absent from the project's current data.

`alignPointInTimeEvents()` carries a published value forward to subsequent sessions. A publication date without a time is excluded on that same day; an event/period date does not count as an availability date. Historical earnings events can be included on request with `include_point_in_time_events=true`, but revisions/vintages are not stored: these features are therefore marked **not vintage-safe** and cannot receive the positive review decision. The macro periods of the current table are not used as publication dates. There is no reliable order book; no microstructure signal is invented.

## 3. Symbolic construction

`expressions.js` accepts a closed AST (no `eval`, user code, network or arbitrary operator): `neg`, `abs`, `signed_log`, `tanh`, `rolling_zscore`, `lag`, `delta`, `add`, `sub`, `mul`, `safe_div`, `min`, `max`. Trees are canonicalized, hashed and evaluated on aligned series; a division by a near-zero produces a missing value.

`generateExpressionCandidates()` starts with the base features, samples transformations and interactions reproducibly, then optionally builds nested expressions. The generator does not materialize the Cartesian space. `estimateExpressionSpaceSize()` provides an approximation of the syntactic size, which may count equivalent formulas and **does not mean** that every formula has been evaluated.

## 4. Search and compute allocation

Modules: `search.js`, `tpe.js`, `engine.js`.

- lazy Cartesian grid and deterministic random search as reference;
- TPE-like proposal for **discrete** axes: smoothed model `p(x|good)/p(x|bad)`; this is not a general continuous Bayesian optimizer;
- evolutionary mutation generator for selected parents;
- successive halving with budgets of 25%, 50%, 100%, `eta=3`, and in-depth evaluation of the retained candidates only;
- exact deduplication of configurations and elimination of near-identical signals by correlation of features and outputs.

The API caps one call at 250 candidates and four launches per hour per administrator. The service loads only the 10,000 most recent observations per ticker. The autonomous job (128 candidates, a single stock per pass) is **opt-in** through `ENABLE_RESEARCH_AUTORUN=true`, on Sunday at 10 pm, and only works with at least 301 closes declared attested. The local API allows up to 1,000 candidates in the service; the symbolic generator is bounded at 1,000,000 items, but that does not make this volume computable at reasonable cost.

## 5. Scientific validation and protections

The reference factor is a standardized univariate signal whose direction is determined **on the training history only**. This minimal model serves to test a factor's information; it does not constitute a portfolio architecture.

- Non-overlapping target returns (`stride = horizon`) and chronological cutoff; labels whose end reaches the test are purged.
- Default split: 50% initial training, 30% walk-forward development with expanding windows and 20% locked final test. Successive halving budgets only change the share of the development set that is evaluated.
- Configurable turnover cost in basis points, 1×/2×/5× sensitivity, comparison with cash, buy-and-hold and simple momentum.
- Report by fold and by market regime: one trend (window nearest a quarter) and one volatility (nearest a month), four regimes, and `unknown` where the history is too short for one of the two; factor correlation, turnover, fold stability and incremental comparison against the momentum baseline.
- Benjamini–Yekutieli FDR correction (conservative under arbitrary dependence) of the screening tests and finalists. Every candidate counts in the screening, each with its test over the whole development, whatever the stage where it was left; these tests look for a gain only, since a proven loss is no proof of a gain; Deflated Sharpe Ratio through probabilistic Sharpe and approximate expected maximum; PBO through CSCV when the sample size and number of finalists allow it.
- In the final test, a signal must also do better than holding the stock all along in the same mean proportion (`timing`): a stock that rises by itself makes any signal that mostly buys look good. The harder of the two proofs enters the correction. The choices must be spread over twenty periods at least: a signal that is fully invested but once proves nothing.
- Stability counts all the folds: one that could not be trained has proved nothing. The PBO needs two finalists at least, that is ten candidates or more.
- The HAC Newey–West test uses an asymptotic normal reference: it is a diagnostic, not a perfect small-sample inference. The DSR and PBO do not replace replication on truly independent data.

A candidate can be a "candidate for human review" only if its features are point-in-time-safe, if the screening and locked-test thresholds are met, and if net Sharpe, stability, DSR, PBO and the incremental test against momentum are acceptable. Each finalist that is refused keeps the names of all the conditions it does not meet (`rejection_reasons`). Failures stay in the registry. Reusing the same final test across several experiments contaminates it; the engine flags this, but cannot create a new market period.

**What to expect from it**, measured on made-up series of ten years (volatility in waves, horizon of 5 sessions, 32 candidates, costs of 10 basis points):

| Series | Kept |
|---|---|
| no signal | 0 of 700 |
| no signal, a stock that rises by 0.05, 0.1 or 0.2 % at each session | 0 of 900 |
| no signal, 0.3 or 0.4 % at each session, more than doubling every year | 0 of 1,800 |
| each session takes back the mean of the last five (correlation of 0.34 with the next five, far above anything published) | 30 of 100 |
| the same, 1.6 times stronger | 68 of 100 |
| each session continues 90 % of the mean of the last twenty | 26 of 100 |

One stock gives about a hundred independent returns to the final test: only a very strong signal can be told from luck. "No candidate passed" is the normal answer.
Version 1.0.0 kept nothing at all: the PBO was read at the wrong place, always missing, and required.

## 6. Permanent registry

Migration `007_quantitative_research` creates:

- `research_experiments`: ID, ticker, hypothesis, status, SHA-256 version of the dataset, cutoff, configurations and feature definitions used, model/hyperparameters, training and validation methods, benchmarks, statistics, cost, decision, reproducibility, error and author;
- `research_feature_catalog`: current catalog of mathematical definitions and temporal requirements;
- `research_candidate_results`: exact expression and definition per experiment, fidelity stages, development/OOS metrics and decision;
- `research_feature_evaluations`: history of each feature per experiment.

No experiment or negative evaluation is purged automatically. List requests are paginated. The SHA-256 covers the ordered bars and, if they exist, the vectors and definitions of the additional features.

## 7. Launching and consulting

All research routes are private and require `research:run` (or a session holding this scope). The page “Quantitative laboratory” does the same and shows the result in words:

```http
POST /api/v1/admin/research/run
Content-Type: application/json
Authorization: Bearer <administrator key>

{"ticker":"AIR.PA","horizon":5,"candidate_limit":128,"costs_bps":10,"seed":20261203}
```

- `GET /api/v1/admin/research/experiments?limit=50&offset=0` lists the trials, including failures;
- `GET /api/v1/admin/research/experiments/{id}` returns the paginated candidates;
- `GET /api/v1/admin/research/features` shows the catalog and the number of evaluations.

The API is synchronous and capped. Unattested data can be used in exploratory mode only (`allow_unverified=true`, never in production, seed/demo sources excluded). They are explicitly marked as not validated. The periodic job uses attested closes only and skips an insufficiently documented stock.

## 8. Compute capacity and technical choices

The foundation is native Node.js 22, SQLite and typed arrays: zero runtime dependency. AEGIS's sample base (mainly single-asset daily closes) does not for now justify a Ray/Dask cluster, a GPU or a second Python stack. Polars/DuckDB could help on large multi-asset panels; PyTorch/JAX would be relevant for self-supervised representation or sequence models once a much larger timestamped dataset has been assembled. None of these frameworks is plugged in, benchmarked or claimed to be operational.

A reproducible microbenchmark is available through `npm run benchmark:quant-research`: it evaluates 128 candidates on 10,000 synthetic bars in memory (horizon 5, fixed seed). In the development sandbox, the features + validation pass took **2,237 ms** (`compute_cost_ms`; excluding bar generation, SQLite reads and business attestation). It is a local reference point, not an SLA nor a measure of financial performance; no Polars/DuckDB/Ray comparison is claimed, for lack of a real multi-asset dataset.

The next step must be preceded by a reproducible benchmark of the number of bars/features, evaluation throughput, memory and validation cost on the real corpus. A parallel executor could replace the local `map` without changing the experiment contracts; distributed computing, persistent/incremental cache, multi-bracket hyperband, GBDT, calibrated Bayesian models and deep architectures are future work.

## 9. Promotion

The cycle is **GENERATE → SCREEN → WALK-FORWARD → LOCKED TEST → COMPARE → RECORD**. A "candidate_for_human_review" is not deployed. Any promotion requires a new dataset, independent validation, a model comparison, a cost review and a separate operator decision. No endpoint writes into `forecasts`, `layer_weights` or the production strategies.
