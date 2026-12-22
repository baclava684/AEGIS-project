# Architecture — AEGIS

## 1. Flow overview

```
External sources (primary price + fallback, 3 news RSS feeds, dividends, authorized Discord)
        │
        ▼ (Per-source circuit breakers + SWR cache)
[1] INGEST  ──────────► SQLite (transactional truth: prices, fundamentals, jobs, queues)
        │
        ▼
[2] CONTEXT ◄────────── Obsidian Vault (OBSIDIAN_VAULT_PATH: durable memory & graph)
        │                (mandatory read before each analysis — software safeguard)
        ▼
[3] ANALYSIS ─────────► 7 configured layers; sector layer neutralized (ADR-013)
        │
        ▼
[4] FORECAST ─────────► P10 / P50 / P90 + scenarios + invalidations + [FACT/ESTIMATE/HYPOTHESIS]
        │
        ▼
[5] DECISION ─────────► Strict validator + Discord safeguard (>35 % without a hard layer → surveiller)
        │
        ▼
    PERSIST  ─────────► SQLite + idempotent Vault upsert (AUTO blocks rewritten, HUMAN sacred)
        │
        ▼
  HTTP / UI / MCP ────► Live web terminal (/), REST API (/api/v1/*), MCP stdio & HTTP, /health
```

## 2. Separation of responsibilities

| Module | Files | Strict responsibility |
|---|---|---|
| Transactional database | `src/db/*`, `migrations/*` | Truth of numeric data (prices, financial statements, results, queues, job locks). Never replaced by the vault. |
| Obsidian memory | `src/vault/vaultClient.js` | Durable memory and Markdown knowledge network (16 folders, `vault_index.json`, `AUTO`/`HUMAN` blocks, conflict detection, Git backup on approval, SHA-256 integrity). |
| Resilient ingestion | `src/ingestion/connectors.js`, `circuitBreaker.js`, `cache.js` | Redundant connectors, circuit breakers (5 failures → OPEN 10 min → HALF_OPEN), `stale-while-revalidate` cache, idempotent persistence, exposure of `degraded` mode. |
| Live connectors (opt-in) | `src/ingestion/live.js` | CSV/JSON prices, RSS/Atom and declared JSON feeds. Parsers tested on fixtures; the current providers supply no close attestation. No circumvention of paywalls or authentication. |
| Discord synchronization | `src/engine/discordSync.js` | Two legitimate accesses only: authorized JSON export (idempotent by `source_message_id`) and official bot (`last_message_id` cursor per channel); automatic resolution of matured signals. |
| AEGIS decision | `src/engine/intelligence/*` | 12 modules with a single contract, market regime, aggregation, six traceable conclusions. Computation in a separate thread. Never creates an order. |
| Risk | `src/risk/*` | Versioned and bounded policy, check of every order, exposure, stress tests. Imports no model. |
| Simulation | `src/paper/*` | Simulated orders, execution at the next trading session, accounting, recovery, reconciliation. |
| Model validation | `src/engine/validationStudy.js`, `modelRegistry.js` | Walk-forward study, gates, registry. No automatic activation. |
| Analytical engine | `src/engine/pipeline.js`, `validator.js` | 5-stage idempotent pipeline with `correlation_id`. Blocks any recommendation without `review_date`, `invalidation_level`, `forecast_id` or with fewer than 3 labelled arguments. |
| Descriptive diagnostics | `src/engine/diagnostics.js` | Six diagnostics (abnormal volume, extreme return, contradiction between layers, price/fundamentals divergence, earnings trend, undervaluation), strictly descriptive (ADR-010): exposed in artifacts, the epistemic record and `model_json.diagnostic_flags`, never in the composite score. `applicable: false` instead of a conclusion without data. |
| Forecasting & calibration | `src/engine/forecasting.js`, `calibration.js`, `statistics.js` | Student-t distribution on log returns, EWMA/long-term/MAD volatility, parameter uncertainty, regime-conditioned Platt and interval calibration, without temporal leakage. Details: [docs/ALGORITHM.md](./docs/ALGORITHM.md). |
| Allocation | `src/engine/portfolio.js` | Shrunk covariance on common dates, HRP, score tilt, position/sector caps by alternating projections, risk contributions. |
| Discord observatory | `src/engine/discord.js` | Extraction, rejection of messages without a reference price, Bayesian shrinkage (α = 20, never reliable before `n >= 20`), cap at 40% of layer 7. |
| Learning | `src/engine/learning.js`, `marketQuotes.js` | Automatic resolution on an attested close; calculation, lesson and recalibration only for eligible results. SQLite transaction and outbox for the lesson note; bounded recalibration if `n >= 30` in the regime. |
| Strategies | `src/engine/strategies.js`, `backtest.js`, `portfolio.js` | Robust multi-factor ranking, selection diversified by sector and correlation, constrained HRP allocation, retrospective reconstruction from attested closes with rebalancing and optional costs, provenance, missing data and biases made explicit; risk constraints are not guaranteed. |
| Quantitative library | `src/engine/quant/*` (10 modules) | Risk measures, econometrics, performance, credit, factor models, rates, VaR backtest, purged cross-validation, options. Ports from Vibe-Trading (MIT) and MacKinnon tables (statsmodels, BSD-3) — see [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md). `risk.js` and `varbacktest.js` are used in production by `riskModel.js`; the other modules are used by the validation scripts. |
| Risk model | `src/engine/riskModel.js` | **Out-of-sample** validation of VaR: at each date, rolling historical VaR (250 d, 95%) estimated on the past only, then Kupiec, Christoffersen, conditional coverage and supervised zone. Exposed in `methodology.risk_metrics.var_model_validation`; explicit `null` if the sample is insufficient. |
| Validation engine | `src/engine/validation/*` | Forecast quality measures, inference **by blocks of contiguous dates** (bootstrap, paired permutation, effective number of observations), three families of deterministic DGPs, evaluation bench without temporal leakage, real-data parser. Used by `scripts/benchmark-robustness.js`, `benchmark-real-data.js`, `experiment-volatility.js`. |
| Research lab | `src/engine/research/*`, migration 007 | Documented OHLCV features, cross-sectional and event alignment, closed symbolic expressions, bounded successive-halving search, FDR/DSR/PBO, walk-forward with holdout, durable registry and admin API. Promotion forbidden by design. Weekly `research_discovery` job is opt-in (`ENABLE_RESEARCH_AUTORUN=false` by default); no distributed computing or deep networks. See [docs/QUANTITATIVE-RESEARCH.md](./docs/QUANTITATIVE-RESEARCH.md). |
| Weekly report | `src/engine/weeklyReport.js` | Current week only, 9 sections and at least 1,200 words; anti-platitude validator and reporting of insufficient data. |
| Scheduler | `src/scheduler/scheduler.js`, `calendar.js` | 18 core jobs with calendar schedules in `TIMEZONE`, SQLite locks, backoff and recovery under the assumption of a single scheduler; the `research_discovery` job is added only if `ENABLE_RESEARCH_AUTORUN=true`. A timeout does not kill the handler: no concurrent retry, and the lock is renewed until it actually ends. |
| Security & AI | `src/security/auth.js`, `src/mcp/*` | Scoped API keys (`read:data`, `read:vault`, `write:vault`, `write:analyses`, `research:run`, `read:audit`, `admin:jobs`, `admin:owner`) and named roles (`src/security/roles.js`, migration 016), signed session cookies, anti-CSRF, rate limit, `audit_log`, MCP tools. |
| HTTP API | `src/server.js` | Security headers, nonce-based CSP, strict pagination, authentication of writes, administration workflow, journal, real 404s. |
| Web terminal | `src/web/appHtml.js`, `styles.js`, `brand.js`, `client/*.js` | HTML shell + dependency-free SPA client: navigation, page rendering, administration console, session cookie. |

## 3. Forecasting engine and allocation

The mathematical details, safeguards and reproducible benchmark are in
[docs/ALGORITHM.md](./docs/ALGORITHM.md). In summary:

- **Forecast**: fat-tailed Student-t (degrees of freedom estimated then
  increased with the horizon), EWMA + long-term + MAD volatility, volatility
  drag, parameter uncertainty, bounded empirical interval correction.
- **Calibration**: only on attested and already resolved results; regularized
  Platt, 240-day half-life, weighting by regime similarity, prudence asymmetry
  (widening is preferred to tightening).
- **Allocation**: HRP on shrunk covariance and common dates, score tilt,
  position/sector constraints by alternating projections with measured
  residuals.
- **Learning**: layer recalibration blocked below `n = 30`, bounded to
  ±0.03, normalized exactly to 1; enriched scorecard (Brier, log-loss,
  skill, ECE, Pinball, interval score, per-layer performance).
- **Validation**: coverage, interval score and pinball measures are confronted
  with **blocks of contiguous dates** (overlapping horizons, common market
  factor) and not with isolated observations. The generator in
  `validation/synthetic.js` is bit-for-bit identical to that of
  `scripts/benchmark-algorithm.js`; the real-data bench (`scripts/benchmark-real-data.js`)
  uses non-overlapping horizons. Results: [docs/BENCHMARKS.md](./docs/BENCHMARKS.md) §7.

## 4. Structural choices and justifications

- **Native Node.js ≥ 22.16 (`node:sqlite`, `node:http`, `node:test`)**: zero external runtime packages; `node:sqlite` may emit an experimental warning depending on the Node version.
- **Controlled dual truth (ADR-001)**: SQLite guarantees the atomicity of prices and locks; Obsidian guarantees human durability, readability and the link graph.
- **Dual front-end deliverable (trade-off A1)**: `aegis.html` remains 100% standalone offline (zero build, zero CDN) and switches to the real API when served by the engine; `src/web/appClient.js` consumes `/api/v1/*` through relative URLs.
- **Authentication by default (ADR-007)**: public reads, writes protected by a scoped key or session cookie; demo mode is an explicit option (`REQUIRE_AUTH_FOR_WRITES=false`), never a default.
- **Opt-in network connectors (ADR-008)**: `ENABLE_LIVE_FETCH=false` by default; licensed feeds are declared in `.env` and a missing configuration produces an explicit error, never invented data.
- **Opt-in LLM engine**: `ENABLE_LLM=false` by default (2026-12-03). Keyless providers sent the ticker, news headlines and facts to unauthenticated third parties, and the score tilt made the forecast non-reproducible with no measured gain. Enabling it is an explicit operator decision.

## 5. Authentication of writes

```
API client ── Authorization: Bearer <key> ──► verifyApiKey (SHA-256) ──► scopes ──► write + audit_log
Browser ── POST /api/v1/auth/login ─────► mrd_session cookie (HttpOnly, SameSite=Strict)
                 └─ write: X-Requested-With: aegis-spa header required (anti-CSRF)
                 └─ the key stays revocable: a session tied to a revoked key is refused
```

## 6. Result integrity and provenance

- `quotes_daily.close_verified_at` and `close_verification` record a **declared attestation**, not a cryptographic proof. The built-in live adapters produce none; explicit import accepts evidence supplied by an authorized operator or provider and rejects it if invalid or in the future.
- Automatic resolution requires the exact trading session date, a close attested at least one hour after the normal local close and a forecast published before the start of that session date. Recognized venues: `.PA`, `.AS`, `.DE`, `.MI`, `.L`; other venues are not resolved automatically. Weekends roll over to Monday, **without a complete calendar of holidays or shortened sessions**: a holiday maturity generally stays pending, and both the evidence and the calendar require human review.
- The manual API/MCP price carries no attestation: its resolution is kept but excluded from calibration and triggers no automatic lesson. The Discord Brier stays `null` because extraction confidence is not a probability of success. Metrics of seed results and of uncertain or unattested legacy results are excluded/hidden.
- The pipeline writes forecast and recommendation in one SQLite transaction, then synchronizes the vault. On resolution, forecast, recommendation, lesson and the lesson's queue entry are atomic in SQLite; the vault write happens after commit with targeted replay. There is no distributed SQLite/vault transaction; a non-empty queue degrades health.
- Strategy reconstruction applies the allocation chosen today to historical prices: **look-ahead bias**, with no independent predictive validation. Without adequate data the metrics are `null`; dividends, fees, taxes, FX, risk-free rate and index are not modeled. The ranking applies no volatility penalty when volatility is missing and therefore does not guarantee the requested risk.

## 7. Operations and storage limits

- Migrations 003/004 add and repair the provenance columns; 005 adds `forecasts.model_json` (model version and diagnostics at the time of issue, `{}` for history). `004.down` deliberately keeps the provenance corrections and does not recreate the old Discord Brier values; back up before migrating and do not promise a perfect logical restore through `down`. Old archives that did not keep their sources cannot all be identified automatically: a human audit is needed before production.
- On the filesystem, writes are replaced atomically and the local lock is acquired atomically. Existing paths and symlinks are checked, but check-then-act is not immune to TOCTOU races: the vault and its parents must be writable only by trusted actors. The lock does not coordinate with an external editor that ignores it: a simultaneous edit can be overwritten between read and replace. Suspend human edits during synchronization and keep backups.
- In Obsidian REST mode, the lock is consulted then written without an atomic inter-process primitive: **a single writer/scheduler** and a full stop before intervening. The remote snapshot is not implemented.
- `vault_backup` separately performs a verified SQLite snapshot, a Git commit (if the history is authorized or already present, `git_backup`) and a filesystem snapshot of the vault. These operations are not atomic with each other; writes must be stopped to get a consistent restore point, and the remote vault must be backed up by external means.
- `/health` can be `degraded` for a source, vault integrity, queue, uncertain historical provenance or a failed job; in production, a stopped scheduler also degrades it. The `ok` status attests neither the financial data, nor the backups, nor the security of the deployment.

## 8. Discovery engine (`src/engine/discovery/`)

A layer separate from the HTTP application, with no external dependency: ingestion
and quality control, sealed registry of 93 causal variables, statistical
screening (IC by date, Newey-West, FDR), models (ridge, elastic net,
histogram-based forests/boosting, symbolic GP), multi-objective search
(successive halving, NSGA-II), execution simulation with costs, independent
validation (purged/embargoed walk-forward, PSR/DSR, PBO, reality check) and a
single-use final holdout.

Invariants:

- no holdout row enters a research or validation fold
  (checked fold by fold before any evaluation);
- research, independent validation and holdout occupy disjoint chronological
  windows; targets and purging include the execution lag;
- a candidate cannot certify its own discovery: validation is a distinct step,
  agents only have proposal and analysis;
- the validation DSR receives the number of trials and the dispersion of Sharpes
  of the whole search, not only those of the finalist;
- failures, prunings and rejections stay in the research database;
- generation, launch, completion, initial screen and independent validation
  are counted separately.

Documentation: `docs/DISCOVERY-PLATFORM.md` (design and measures),
`docs/DISCOVERY-REPORT.md` (results and limits), CLI `npm run discover`.


## V8 — insider filings (slice 5.1)

`src/ingestion/insider.js` → `insider_edgar` adapter in `live.js` →
`IngestionService.fetchInsider/persistInsider` → SQLite migration 008.
Daily job `ingest_insider`, three `/api/v1/insider*` endpoints, `/insider` page
and read-only MCP tool. Transactions and filings keep separate dates;
the accession/filer/line key ensures idempotence without merging NULLs.
Grouped navigation with disclosure buttons, without a scrolling horizontal menu.
Contracts and limits: `docs/INSIDER.md`. Live SEC validation not performed.


## V8 — politics, movers, cross-references and lab

- `src/ingestion/political.js`: bounded HATVP catalog and normalizer for human-reviewed
  US imports → `political_disclosures` table (009). No transaction inferred
  from net worth. HATVP collection opt-in; weekly job with circuit breaker.
- `src/engine/movers.js`: descriptive ranking on non-seed SQLite prices,
  at a common date; reuses the existing ingestions, no NASDAQ scraper.
- `src/engine/crossref.js`: insider/political/news timeline, exact symbol,
  distinct dates, coverage limits and no predictive validation.
- Pages `/politique`, `/movers`, `/cross-ref/:ticker`, `/recherche`, links from
  company briefs and the dashboard. The lab uses the existing administrator
  endpoints, with no promotion to production.
- Admin political import API with anti-CSRF, atomic validation and audit.
  Three additional read-only MCP tools; 13 MCP tools and 18 jobs in total on 2026-12-15 (current list of 21 tools: `MCP.md`).
- Fix for the initial splash and keyboard-accessible scrolling tables.

See the contracts in `openapi.yaml`, `MCP.md` and the dedicated documents
`docs/POLITICAL-DISCLOSURES.md`, `docs/MARKET-MOVERS.md`, `docs/CROSS-REFERENCING.md`.
The limits of the initial plan are explicit in `docs/V8-DELIVERY.md`.

### Isolated, cancellable SEC transport

`src/ingestion/secClient.js` carries the process quota, the bound on bodies read,
the timeouts and cancellation. `insider.js` keeps the parsing and orchestration,
with a per-client CIK cache and a configurable global budget (120 s, 150 s cap).
Partial results are kept and the job receives `budget_exhausted`; an in-memory
rotation avoids starving the end of the watchlist. No durable checkpoint.
Details: `docs/SEC-RESILIENCE.md`, tests 43. No new migration or API.

### Persistent SEC priority (010)

`src/ingestion/checkpoints.js` reads/writes `ingestion_checkpoints` per source via
bound queries and UPSERT. The SEC adapter re-reads the priority on each pass,
including after reconstruction, and saves the rotation after an interruption.
The priority is not a list of processed filings: no skipped download,
no promise of exhaustiveness. The existing job lock remains necessary.
Additive migration 010 with no change to transactions, prices or public APIs.


## SEC metadata — 2026-12-14

Migration 011: nullable form_type/accepted_at/retrieved_at on insider_transactions. secMetadata.js normalizes explicitly zoned timestamps to UTC, without extrapolation from filing_date. Persistence only fills null fields and preserves financial values. The 010 cursor stays independent and indicates no completeness.


## SEC register — 2026-12-14

sec_filing_observations (012) logs the observed terminal state of each filing discovered per pass. The adapter returns the observations without writing them, the service carries them even on total failure, the job persists them with the transactions under a SAVEPOINT. Key pass/accession/CIK, new attempt recorded in history, same batch idempotent. No network skip based on this history. It is not a log written before the request.


## SEC diagnostics — 2026-12-14

secDiagnostics.js provides a bounded operational view of register 012: one read of 5000 + 1 rows ordered by rowid, then filtering, internal pagination and a before_id cursor for older windows. No global historical count or coverage rate. admin:jobs route only, with no new table or write. The first unbounded window can move between requests; no multi-request snapshot guarantee.


## Cross-reference provenance — 2026-12-14

Cross-references: known retrieval and local storage exposed separately; SEC accepted_at/form_type do not change the filing filter. Seed/unverified/empty excluded before LIMIT, internal bound 1–100. News without an attested retrieval time: retrieved_at null, created presented only as stored_at.


## Movers reliability — 2026-12-14

Movers keeps the comparison with the available predecessor, without skipping an ineligible source; exclusions with unique reasons. retrieved_at stays null without evidence, created/updated exposed separately. Two hasVerifiedClose validations condition comparison_attested. No scoring/forecast coupling.


## SEC diagnostics interface — 2026-12-14

Administration mounts an independent diagnostics panel: read-only API, pagination25, window cursor stack, request generation and DOM connection check before applying. Local error handling so as not to break the other admin operations. No new job/table/endpoint/runtime dependency.


## Common provenance policy — 2026-12-14

The source policy is installed at the entry of the movers/crossref computations, once per connection object, without changing the schema. Same JS/SQLite predicate for non-empty provenance without known markers. An eligible provenance is not an attestation; coverage exposes source_policy and an explicit warning.


## Durable SEC queue — 2026-12-14

013 introduces a queue separate from the012 history. The queue keeps the work until the joint commit of the rows/observations and its acknowledgement. Resumption does not depend on the catalog for already known work. Log before archives/XML, not before catalog/submissions. Needs_review after3failures, no purge; distributed concurrency not covered.


## Administrative review of the SEC queue — 2026-12-14

secQueueAdmin separates bounded consultation from the resume command. The POST creates no job; it changes needs_review→pending under an attempt/counter comparison then STRICT audit, joint transaction. Cumulative attempts remain; cycle failures and the active intent are reset with an audited before-image. No lease or inter-request snapshot.


## Retention diagnostics — 2026-12-14

Standalone retention diagnostics without loading config. Existing readOnly connection, short read transaction, oldest samples by storage and not by date. Threshold not provided is null; ambiguous/future dates separated. No mutation, migration or purge executor. File measures explicitly distinct from the SQL snapshot.


## Respecting leases on resume — 2026-12-14

Secured scheduler resume: recoverInterruptedJobs decides under BEGIN IMMEDIATE and no longer removes a future or unreadable lease; deferred_count makes refusals visible. An absent/expired lease allows the recovered classification, with rollback on error. Three tests52 (including two SQLite connections, not two OS processes) and fixture06 corrected to real expiration. Last verify:all403tests/23suites/0failures, syntax188/lint/contracts/build/smoke. No schema/live/user database modified. No multi-worker/exactly-once guarantee: fencing, clock and external effects remain open; single-instance deployment recommended. After a crash with a future lease, plan a new resume after expiration if the scheduler is disabled. Report docs/SCHEDULER-RECOVERY-SAFETY.md.


## Scheduler lock cycle — 2026-12-14

Acquisition aligned with resume: unreadable expiration is blocked, not treated as abandonment. Failure of the initial job_runs INSERT: release of our owner's lease and no handler started. tests53 adds three tests (invalidity/expiration, registry refused then successful restart, old owner does not delete successor). verify:all406tests/23suites/0failures, syntax189/lint/contracts/build/smoke. No schema/live/user database modified. Report docs/SCHEDULER-RECOVERY-SAFETY.md completed. A crash between acquisition and registry, or an unavailable database, can leave a lease until expiration; fencing/multi-process not certified, single instance recommended.


## Verification across OS processes — 2026-12-14

Scheduler locks are leases per job name; OS tests of exclusivity while valid. They do not cover direct calls/inter-job effects/global quotas. External exactly-once requires target idempotence or a transactional protocol, not only a lock/SQLite transaction. Report docs/SCHEDULER-PROCESS-VERIFICATION.md.


## SQLite fencing and shared SEC quota — 2026-12-14

Delivered: writeFence.js (AsyncLocalStorage+TEMP triggers on mutations of existing main tables other than job_locks), owner/generation/expiration/monotonic validity check. The scheduler renews from execution and backoff, does not revive an expired lease, refuses retries/success after loss; release conditioned on generation. Migration014 adds a SEC quota shared per database, 150ms authorizations without credits/future reservations; the adapter injects db into the client, unavailable storage closes departures. SIGSTOP/SIGCONT with real expiration and successor refuses the old writer; 4-process quota tested with a controlled clock. Tests54 five scenarios×10repetitions=50/50; tests55 five fence/clock/quota/backoff checks. Final verify416/23/0, syntax193/lint/contracts/build/smoke. Migration rollback fixtures reindexed after first full5failures. No new package/live/user database migrated. Back up before migration014. Limits: only known connections/schema and scoped handlers are protected; vault files/remote effects/SEC clients without quotaDb/across databases/IPs remain outside the guarantee, so single-instance production recommended. See docs/SCHEDULER-FENCING-AND-QUOTA.md.
