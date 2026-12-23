# Project Audit — AEGIS

- **Date**: 2026-12-14 (OPERATION OVERDRIVE V8, Phase 1 — Discovery)
- **Branch**: `arena/788c7e0e` (from `271c282` on `main`)
- **Auditor**: Arena Agent Mode
- **Scope**: Complete inspection of existing application before any modification

---

## 1. Executive Summary

AEGIS is a **mature, production-grade, self-hosted stock research terminal** with an Obsidian research journal. It is not a prototype — it is a carefully engineered system with:

- **Zero external runtime dependencies** (Node.js ≥22.16 native: `node:sqlite`, `node:http`, `node:test`)
- **330 tests, 0 failures** (verified 2026-12-14 via `npm run verify:all` history)
- **Comprehensive documentation**: 13 ADRs, 3 audits, benchmarks, limitations roadmap
- **Rigorous quantitative methodology**: Student-t forecasting, EWMA volatility, Platt calibration, HRP allocation, walk-forward validation with block inference
- **Dual-truth architecture**: SQLite (transactional truth) + Obsidian vault (durable memory)
- **Security-first**: Scoped API keys, signed sessions, anti-CSRF, audit logging, opt-in live connectors

**The application is in excellent health.** The V8 mission is not to "fix" AEGIS but to **extend it** with the missing V7 domains (insider transactions, political disclosures, market movers, info trading) while preserving its architectural integrity.

---

## 2. Architecture Overview

### 2.1 Data Flow

```
External Sources (quotes, RSS news, dividends, Discord authorized)
        │
        ▼ (Circuit breakers + SWR cache)
[1] INGEST ──────────► SQLite (transactional truth)
        │
        ▼
[2] CONTEXT ◄────────── Obsidian Vault (durable memory & graph)
        │                (mandatory read before each analysis)
        ▼
[3] ANALYSIS ─────────► 7 configured layers; sector layer neutralized (ADR-013)
        │
        ▼
[4] FORECAST ─────────► P10/P50/P90 + scenarios + invalidations + [FACT/ESTIMATE/HYPOTHESIS]
        │
        ▼
[5] DECISION ─────────► Strict validator + Discord guardrail (>35% without hard layer → watch)
        │
        ▼
    PERSIST ──────────► SQLite + Idempotent Vault Upsert (AUTO blocks rewritten, HUMAN sacred)
        │
        ▼
  HTTP / UI / MCP ────► Web Terminal (/), REST API (/api/v1/*), MCP stdio & HTTP, /health
```

### 2.2 Module Responsibilities

| Module | Files | Strict Responsibility |
|---|---|---|
| Transactional DB | `src/db/*`, `migrations/*` | Truth for numeric data (quotes, financials, results, queues, job locks). Never replaced by vault. |
| Obsidian Memory | `src/vault/vaultClient.js` | Durable Markdown knowledge base (16 folders, `vault_index.json`, `AUTO`/`HUMAN` blocks, conflict detection, opt-in Git backup, SHA-256 integrity). |
| Resilient Ingestion | `src/ingestion/connectors.js`, `circuitBreaker.js`, `cache.js` | Redundant connectors, circuit breakers (5 failures → OPEN 10 min → HALF_OPEN), `stale-while-revalidate` cache, idempotent persistence, `degraded` mode exposure. |
| Live Connectors (opt-in) | `src/ingestion/live.js` | CSV/JSON quotes, RSS/Atom feeds, JSON feeds. Parsers tested on fixtures; current providers do not provide close attestation. No paywall/auth bypass. |
| Discord Sync | `src/engine/discordSync.js` | Two legitimate accesses only: authorized JSON export (idempotent by `source_message_id`) and official bot (cursor `last_message_id` per channel); automatic resolution of expired signals. |
| Analytical Engine | `src/engine/pipeline.js`, `validator.js` | 5-stage idempotent pipeline with `correlation_id`. Blocks any recommendation without `review_date`, `invalidation_level`, `forecast_id` or < 3 labeled arguments. |
| Descriptive Diagnostics | `src/engine/diagnostics.js` | Six diagnostics (abnormal volume, extreme returns, inter-layer contradiction, price/fundamentals divergence, results trend, undervaluation) strictly descriptive (ADR-010): exposed in artifacts, epistemic, `model_json.diagnostic_flags`, never in composite score. `applicable: false` instead of conclusion without data. |
| Forecasting & Calibration | `src/engine/forecasting.js`, `calibration.js`, `statistics.js` | Student-t distribution on log returns, EWMA/long-term/MAD volatility, parameter uncertainty, Platt and regime-conditioned interval calibration, no temporal leakage. Detail: `docs/ALGORITHM.md`. |
| Allocation | `src/engine/portfolio.js` | Shrunk covariance on common dates, HRP, score tilt, position/sector caps by alternating projections, risk contributions. |
| Discord Observatory | `src/engine/discord.js` | Extraction, rejection of messages without reference price, Bayesian shrinkage (α = 20, never reliable before `n >= 20`), capped at 40% of layer 7. |
| Learning | `src/engine/learning.js`, `marketQuotes.js` | Automatic resolution on attested close; calculation, lesson and recalibration only for admissible results. SQLite transaction and outbox for lesson note; bounded recalibration if `n >= 30` in regime. |
| Strategies | `src/engine/strategies.js`, `backtest.js`, `portfolio.js` | Robust multifactor ranking, diversified selection by sector and correlation, constrained HRP allocation, retrospective reconstruction of attested quotes with rebalancing and optional costs, provenance, missing data and biases explicit; risk constraints not guaranteed. |
| Quantitative Library | `src/engine/quant/*` (10 modules) | Risk measures, econometrics, performance, credit, factor models, rates, VaR backtest, purged cross-validation, options. Ports of Vibe-Trading (MIT) and MacKinnon tables (statsmodels, BSD-3). `risk.js` and `varbacktest.js` consumed in production by `riskModel.js`; others used by validation scripts. |
| Risk Model | `src/engine/riskModel.js` | **Out-of-sample** VaR validation: at each date, rolling historical VaR (250d, 95%) estimated on past only, then Kupiec, Christoffersen, conditional coverage and supervised zone. Exposed in `methodology.risk_metrics.var_model_validation`; explicit `null` if sample insufficient. |
| Validation Engine | `src/engine/validation/*` | Forecast quality measures, inference **by contiguous date blocks** (bootstrap, paired permutation, effective observation count), three deterministic DGP families, leakage-free evaluation bench, real data parser. Used by `scripts/benchmark-robustness.js`, `benchmark-real-data.js`, `experiment-volatility.js`. |
| Research Lab | `src/engine/research/*`, migration 007 | Documented OHLCV features, cross-sectional and event alignment, closed symbolic expressions, bounded successive-halving search, FDR/DSR/PBO, walk-forward with holdout, durable registry and admin API. Promotion forbidden by design. Weekly `research_discovery` job opt-in (`ENABLE_RESEARCH_AUTORUN=false` by default); no distributed compute nor deep networks. See `docs/QUANTITATIVE-RESEARCH.md`. |
| Weekly Report | `src/engine/weeklyReport.js` | Current week only, 9 sections and at least 1,200 words; anti-banality validator and insufficient data reporting. |
| Scheduler | `src/scheduler/scheduler.js`, `calendar.js` | 15 base jobs at calendar cadences in `TIMEZONE`, SQLite locks, backoff and recovery assuming single scheduler; `research_discovery` job added only if `ENABLE_RESEARCH_AUTORUN=true`. Timeout does not kill handler: no concurrent retry and lock renewed until effective end. |
| Security & AI | `src/security/auth.js`, `src/mcp/*` | Scoped API keys (`read:data`, `read:vault`, `write:vault`, `write:analyses`, `admin:jobs`), signed cookie sessions, anti-CSRF, rate-limit, `audit_log` journal, MCP tools. |
| HTTP API | `src/server.js` | Security headers, CSP with nonce, strict pagination, write authentication, admin workflow, journal, real 404s. |
| Web Terminal | `src/web/appHtml.js`, `src/web/appClient.js` | HTML shell + dependency-free SPA client: navigation, page rendering, admin console, cookie session. |

### 2.3 Discovery Engine (`src/engine/discovery/`)

Separate layer from HTTP application, no external dependency: ingestion and quality control, sealed registry of 93 causal variables, statistical screening (date IC, Newey-West, FDR), models (ridge, elastic net, histogram forests/boosting, symbolic GP), multi-objective search (successive halving, NSGA-II), execution simulation with costs, independent validation (purged/embargoed walk-forward, PSR/DSR, PBO, reality check) and final single-use holdout.

Invariants:
- No holdout row enters a research or validation fold (verified fold-by-fold before any evaluation);
- Research, independent validation and holdout occupy disjoint chronological windows; targets and purge include execution lag;
- A candidate cannot certify its own discovery: validation is a distinct step, agents have only proposal and analysis;
- Validation DSR receives number of trials and dispersion of Sharpes from entire research, not only finalist;
- Failures, prunings and rejections remain in research base;
- Generation, launch, completion, initial screening and independent validation counted separately.

Documentation: `docs/DISCOVERY-PLATFORM.md` (design and measures), `docs/DISCOVERY-REPORT.md` (results and limits), CLI `npm run discover`.

---

## 3. Feature Inventory

### 3.1 Implemented & Verified

| Feature | Status | Evidence |
|---|---|---|
| Dashboard | ✅ | `renderDashboard()` in `appClient.js`, `/api/v1/overview` |
| Company Analysis | ✅ | `renderCompany()`, `/api/v1/companies`, 7-layer scoring |
| Forecasts | ✅ | `renderPrevisions()`, `/api/v1/forecasts`, P10/P50/P90 |
| Recommendations | ✅ | `renderRecommendations()`, `/api/v1/recommendations` |
| Strategies | ✅ | `renderStrategies()`, `/api/v1/strategies`, HRP allocation |
| Calendar | ✅ | `renderCalendar()`, `/api/v1/calendar` |
| Discord Integration | ✅ | `renderDiscord()`, `/api/v1/discord`, bot + export sync |
| Reports | ✅ | `renderReports()`, `/api/v1/reports`, weekly report generator |
| Journal | ✅ | `renderJournal()`, `/api/v1/journal`, Obsidian vault |
| Method | ✅ | `renderMethode()`, algorithm documentation |
| Access | ✅ | `renderAcces()`, `/api/v1/access-requests` |
| Admin | ✅ | `renderAdmin()`, `/api/v1/admin/*`, API keys, audit, research |
| Status | ✅ | `renderStatus()`, `/health`, job status |
| Styleguide | ✅ | `renderStyleguide()`, design system |
| REST API | ✅ | 30+ endpoints in `openapi.yaml` |
| MCP Server | ✅ | `src/mcp/server.js`, `src/mcp/tools.js`, stdio + HTTP |
| Authentication | ✅ | Scoped API keys, cookie sessions, anti-CSRF |
| Scheduler | ✅ | 18 jobs, calendar-based, SQLite locks |
| Vault Sync | ✅ | Filesystem + REST modes, idempotent upserts, HUMAN blocks |
| Quantitative Research | ✅ | Discovery engine, 93 variables, FDR/DSR/PBO, walk-forward |
| Event Simulation | ✅ | `src/engine/simulation/`, execution with costs, run cards |
| Forecast Governance | ✅ | `src/engine/forecastTracker.js`, chained registry, evidence |
| Dividends | ✅ | Yahoo + FMP connectors, `ingest_dividends` job |
| Market Quotes | ✅ | Stooq primary, Yahoo fallback, FMP optional |
| News RSS | ✅ | 3 feeds (AMF, Les Échos, France Info) |
| Macro Data | ✅ | Frankfurter/ECB exchange rates |
| Earnings | ✅ | FMP + feed connectors, `ingest_earnings` job |
| LLM Engine | ✅ (opt-in) | Multi-provider, disabled by default (ADR audit 2026-12-03) |
| Backtesting | ✅ | Retrospective reconstruction, costs optional |
| Risk Model | ✅ | Out-of-sample VaR, Kupiec, Christoffersen |
| Calibration | ✅ | Platt, regime-conditioned, retrospective only |
| Diagnostics | ✅ | 6 descriptive diagnostics, never in score (ADR-010) |

### 3.2 Missing (V7 Requirements)

| Feature | Status | Notes |
|---|---|---|
| Insider Transactions (Corporate) | ❌ | No SEC Form 4, no EDGAR integration |
| CEO/Executive Transactions | ❌ | No executive transaction tracking |
| Political Disclosures | ❌ | No US Congress, no French HATVP, no EU |
| Market Movers | ❌ | No top gainers/losers/most active |
| Info Trading | ❌ | No information trading module |
| Cross-referencing | ⚠️ Partial | `evidence.js` exists but experimental, not in production |
| Source Verification | ⚠️ Partial | Attestation system exists but no cross-source verification |

### 3.3 Experimental / Not in Production

| Feature | Status | Notes |
|---|---|---|
| Forecast Tracker | 🧪 | `forecastTracker.js` autonomous and tested, but no real forecasts registered yet (L17) |
| Evidence Registry | 🧪 | `evidence.js` untrusted evidence, citations, not wired to production |
| Event Simulator | 🧪 | `simulation/` research module, not integrated to pipeline (L16) |
| Research Lab | 🧪 | `research/` + `discovery/` engines, promotion forbidden by design |

---

## 4. Technical Debt

### 4.1 Known Limitations (from `LIMITATIONS-ROADMAP.md`)

| ID | Limitation | Impact | Status |
|---|---|---|---|
| L1 | Walk-forward calibration does not improve bench | All 11 configs degrade interval score vs non-calibrated | Open — documented defect |
| L2 | Under-coverage in calm regime | 47.2% coverage in calm vs 72.4% moderate, 65.3% stress | Requalified — seed artifact (77.5% avg on 12 seeds) |
| L3 | Risk contribution dispersion higher with HRP | 6.98 (EW) → 9.42 (HRP), +34.9% | Open — monitor |
| L4 | Historical bench 100% synthetic | `synthetic_data: true` in all outputs | Partially lifted — real bench 498 stocks (2013-2018) |
| L5 | Single publication per ticker in seed | `fundamentalTrend.applicable === false` | Open — needs ≥3 real earnings periods |
| L6 | Production scorecard without MAE/RMSE/stability | `learning.js` unchanged; bench measures first | Open — separate validation needed |
| L7 | No root LICENSE | Legal decision for user | Open — user decision |
| L8 | Temporal heterogeneity of coverage | Walk-forward 5 windows: 50.0/56.5/85.3/39.4/92.8% | Open — consistency 40% |
| L9 | Sharpe gap not established vs simple rules | Bootstrap 95% CIs overlap | Open — 41 windows insufficient |
| L10 | Survivorship bias in real dataset | `all_stocks_5yr.csv` only S&P 500 constituents end-2018 | Open — optimistic results |
| L11 | Single real window, no bear market | 2013-02-08 → 2018-02-07: one bull cycle | Open — no crisis robustness proof |
| L12 | Insufficient statistical power at 90/180d | 11 and 5 independent blocks; p(block) 0.146 and 0.455 | Open — need longer history |
| L13 | P50 directional rate below chance on real data | 46.5%/47.1%/45.3% at 30/90/180d | Open — composite score never validated |
| L14 | v2 advantage DGP-specific | v2 beats old rule 10/12 seeds under regimes, 3/12 under GARCH, 5/12 under jumps | Open — only real 30d gap (p 0.001) is independent proof |
| L15 | Composite score tilt has no demonstrated predictive value | Rank IC +0.001/+0.043/+0.037 (p 0.97/0.42/0.63) | **Neutralized 2026-12-14** by ADR-013 |
| L16 | Event simulator simplified and not integrated | No order book, latency, margin, FX, tax; adjusted prices required | Open — research diagnostics only |
| L17 | Forecast registry not fed by production | `forecastTracker.js` autonomous and tested, but no real forecasts registered | Open — utility to demonstrate on real expired forecasts |

### 4.2 Structural Debt

| Item | Description | Severity |
|---|---|---|
| Zero dependency maintenance burden | All statistics, calibration, HRP hand-written — maximum maintenance power, but no "battle-tested library" behind each formula. Tests (330) carry this responsibility. | Medium |
| Score composite not validated | Directional signal quality measured nowhere, due to lack of timestamped fundamental and news data in repo. Bench measures **distribution** (coverage, interval score), not **direction**. | High |
| No sector signal | Layer 6 "sector" was stock's own momentum, not sector signal. Neutralized by ADR-013 until relative point-in-time signal validated. | Medium |
| Obsidian as knowledge base | Vault is source of *historization*, not source of *truth*; `HUMAN` blocks are only truly reliable part, rest is reconstruction. | Low |
| Discord as evidence | Discord forecasts scored only at n ≥ 20 with attestation — below that, no statistics produced (anti-noise threshold, not quality guarantee). | Low |
| No real order execution | By mission design: backtest and paper trading only. No broker connector. | By design |

### 4.3 Code Quality

| Metric | Value | Assessment |
|---|---|---|
| Lines of code (`src/`) | ~18,079 (2026-12-03) | Substantial |
| Test lines | ~7,665 (2026-12-03) | Excellent coverage |
| Test count | 330 tests, 0 failures | Verified 2026-12-14 |
| Runtime dependencies | 0 | Exceptional |
| Dev dependencies | 2 (eslint, globals) | Minimal |
| Documentation files | 30+ markdown files | Comprehensive |
| ADRs | 13 | Excellent decision tracking |
| Migrations | 7 (up/down pairs) | Clean schema evolution |

---

## 5. Risk Assessment

### 5.1 Data Integrity Risks

| Risk | Severity | Mitigation |
|---|---|---|
| No close attestation from live connectors | High | Explicitly documented; import accepts operator/provider proof, rejects invalid/future; manual API/MCP price has no attestation |
| Survivorship bias in real benchmarks | Medium | Documented (L10); results optimistic, not generalizable |
| No bear market in real data | Medium | Documented (L11); no crisis robustness proof |
| Sector layer neutralized | Low | ADR-013; reactivation conditioned on OOS validation |

### 5.2 Security Risks

| Risk | Severity | Mitigation |
|---|---|---|
| LLM egress to unauthenticated tiers | High | `ENABLE_LLM=false` by default (2026-12-03); activation is explicit operator decision |
| Demo mode writes open | Medium | `REQUIRE_AUTH_FOR_WRITES=true` by default; demo mode explicit option, never default |
| Vault TOCTOU races | Low | Documented; vault and parents must be writable only by trusted actors; suspend human edits during sync |
| REST vault lock not atomic | Low | Documented; single writer/scheduler, full stop before intervention |
| No distributed transaction SQLite/vault | Low | Documented; non-empty queue degrades health; targeted replay after commit |

### 5.3 Operational Risks

| Risk | Severity | Mitigation |
|---|---|---|
| Single scheduler assumption | Medium | Documented; timeout does not kill handler, lock renewed until effective end |
| No holiday calendar | Medium | Documented; weekend reports to Monday, but no full holiday/short session calendar; expired holiday maturity generally pending |
| Backup not atomic across SQLite/Git/filesystem | Low | Documented; stop writes for consistent restore point, backup remote vault externally |

---

## 6. Strengths

1. **Methodological rigor**: Block inference, purged walk-forward, DSR/PBO, no temporal leakage — rare in retail tools.
2. **Honest limitations**: 17 documented limitations with exit criteria; negative results published (volatility estimators, calibration).
3. **Zero dependencies**: No supply chain risk; full control over every formula.
4. **Dual-truth architecture**: SQLite for atomicity, Obsidian for human readability and graph.
5. **Security by default**: Auth on writes, scoped keys, audit log, opt-in live connectors.
6. **Comprehensive testing**: 330 tests, contract checks, WCAG AA, E2E smoke.
7. **Documentation culture**: ADRs, audits, benchmarks, runbooks, maintenance guides.
8. **Research integrity**: Promotion forbidden by design; failures preserved in research base.

---

## 7. Opportunities

1. **Insider transactions**: SEC EDGAR is free, no API key, official source. Direct integration feasible.
2. **Political disclosures**: US Congress (House Clerk + Senate eFD) and French HATVP open data both free and official.
3. **Market movers**: NASDAQ API free, no key; FMP free tier already in `.env.example`.
4. **Cross-referencing**: Evidence registry exists but not wired; can connect to new data sources.
5. **Score validation**: With insider/political data, composite score can finally be validated (L13).

---

## 8. Conclusion

AEGIS is a **well-engineered, methodologically rigorous, honestly documented** research terminal. The V8 mission is to **extend** it with missing V7 domains while preserving its architectural integrity and methodological standards.

**No destructive changes are needed.** The existing foundation is strong. The work is additive: new ingestion connectors, new database tables, new UI pages, new API endpoints — all following the established patterns (circuit breakers, idempotent persistence, HUMAN blocks, auth scopes).

---

*Audit completed 2026-12-14. Next: Phase 2 — Research (REPOSITORY_INTELLIGENCE.md).*


## Update — 2026-12-14, slice 5.1

Slice 5.1 adds SEC disclosures and grouped navigation. This result does not turn the initial audits into a production certification. Policy, market movers, cross-referencing and the visual audit remain open.


## Current state after V8 integration

This initial audit describes the starting point, not a frozen current inventory.
The new verified state is in `IMPLEMENTATION_STATUS.md`: insider transactions, the US political catalogue and import, local market movers, cross-referencing and the laboratory have been integrated.
Their live and international limits remain open. Delivery: `docs/V8-DELIVERY.md`.


## SEC continuation — 2026-12-14

SEC review: unbounded read defects, the global contact/cache and the missing global budget have been fixed. Full verification: 352 tests passing; live SEC network still not certified.


## Persistent SEC resumption — 2026-12-14

The loss of rotation priority on restart is fixed by additive migration 010. Full verification: 356 tests passing. Restoring priority does not close the per-filing registry debt or live financial validation.


## SEC metadata — 2026-12-14

Improved temporal traceability: transaction, filing, SEC acceptance and local retrieval are now distinct (011). Historical rows remain null until a new observation is recorded. There is not yet a registry of all filings, nor point-in-time attestation. 360 passing tests do not replace live financial validation.


## SEC registry — 2026-12-14

The independent per-accession registry now exists as an observation history (012), with no mandatory link to a financial transaction. Total failures and zero-row results are kept after a job; atomic writes are tested. No proof of completeness: no write before the request, limited history, no consolidation. 367 tests passing, simulated network.


## SEC diagnostic — 2026-12-14

Registry 012 can now be read without SQL through a controlled admin API (scope `admin:jobs`), with honest bounded states and counters. No migration or new dependency. No misleading global coverage or success indicator. 371 tests passing; the observations remain those of a collector not validated live here.


## Provenance of cross-referencing — 2026-12-14

The cross-propagation of 011 metadata was verified and fixed, including excluding sources before `LIMIT`. An unknown retrieval no longer receives the storage date as a substitute. 374 tests and four targeted browser checks passed; no promise of bitemporal historical validity.


## Movers reliability — 2026-12-14

Market movers no longer present "updated" as a collection; a pair does not become attested from the current close alone. Numeric overflows and empty sources are explicitly excluded. Filled-link contrast corrected after an axe audit. Local verification only; 377 tests passing.


## SEC diagnostic interface — 2026-12-14

The SEC diagnostic is now usable in administration without SQL or manual URL editing. A populated table and a false failure were tested; bounded counts and the absence of completeness are visible. No real financial enrichment and no live network proof. The human accessibility audit remains open.


## Shared provenance policy — 2026-12-14

Provenance policy gap fixed: `demo` and `démonstration` outside the seed prefix passed some rankings. The shared filter now runs before `LIMIT` and date selection. The attestation validator rejects every `unverified` record, not only legacy ones. Five regressions added. No implicit certification or validated provider.


## Durable SEC queue — 2026-12-14

The main recovery gap before batch storage is reduced: known filings are committed to the queue before archive/XML retrieval and resumed after a tested crash. No invented reconstruction of lost observations, no certified complete collection. Three failures require review without deleting the work. 389 tests passing.


## Administrative review of the SEC queue — 2026-12-14

The durable queue can now be used without SQL: bounded reads and administrative resumption that must be explicitly confirmed, with strict audit and optimistic locking. No deletion, financial action or network activation. 395 tests passing; browser form-fill checks 4/4. Human review remains a real action by the operator, not an automatic certification.


## Retention diagnostic — 2026-12-14

Capacity and age can now be observed through the CLI without modifying data: a logical SQLite snapshot and bounded samples, with traces linked to unfinished work identified. No deletion permission is inferred from age. Retention periods and compliance are not resolved by a counter. 400 tests passing.


## Lease handling on recovery — 2026-12-14

Scheduler recovery is secured: `recoverInterruptedJobs` decides under `BEGIN IMMEDIATE` and no longer removes a future or unreadable lease; `deferred_count` makes refusals visible. A missing or expired lease allows the `recovered` classification, with rollback on error. Three tests added, 52 in total (two of them use two SQLite connections, not two OS processes), and fixture 06 corrected to a real expiry. Last `verify:all`: 403 tests / 23 suites / 0 failures; syntax check 188 / lint / contracts / build / smoke. No schema, live or user database changed. No multi-worker or exactly-once guarantee: fencing, clock and external effects remain open; single-instance deployment recommended. After a crash with a future lease, plan a new recovery after expiry if the scheduler is disabled. Report: `docs/SCHEDULER-RECOVERY-SAFETY.md`.


## Scheduler lock cycle — 2026-12-14

Lock acquisition is now aligned with recovery: an unreadable expiry is blocked, not treated as an abandonment. Failure of the initial `job_runs` INSERT releases the lease held by our owner, and no handler starts. Test count now 53, with three tests added (invalid/expired lease, registry refused then successful retry, a former owner does not delete its successor). `verify:all`: 406 tests / 23 suites / 0 failures; syntax check 189 / lint / contracts / build / smoke. No schema, live or user database changed. Report `docs/SCHEDULER-RECOVERY-SAFETY.md` completed. A crash between acquisition and the registry, or an unavailable database, can leave a lease in place until it expires; fencing and multi-process behaviour are not certified; single-instance deployment recommended.


## Cross-OS-process verification — 2026-12-14

Scheduler concurrency proofs now run across OS processes, no longer only across connections. No multi-worker certification is claimed: simulated expiry in the crash test; the absence of fencing and of external effects remain explicit limits. 409 tests passing.


## SEC fencing and shared quota — 2026-12-14

Delivered: `writeFence.js` (AsyncLocalStorage + TEMP triggers on mutations of the existing main tables, excluding `job_locks`), with owner, generation, expiry and monotonic validity checks. The scheduler renews on execution and backoff, does not revive an expired lease, and refuses retries or successes after a loss; release is conditioned on the generation. Migration 014 adds a shared SEC quota per database: 150 ms authorisations without credits or future reservations; the adapter injects the db into the client, and unavailable storage closes departures. SIGSTOP/SIGCONT with a real expiry and a successor: the successor refuses the old writer; quota across 4 processes tested with a controlled clock. Tests 54: five scenarios × 10 repetitions = 50/50; tests 55: five fence/clock/quota/backoff checks. Final `verify`: 416 / 23 / 0, syntax check 193 / lint / contracts / build / smoke. Migration rollback fixtures reindexed after the first full run's 5 failures. No new package; no live or user database migrated. Backup before migration 014. Limits: only known connections/schema and scoped handlers are protected; vault files, remote effects, SEC clients without DB quota, cross-database and IP quotas remain outside the guarantee, so single-instance production deployment is recommended. See `docs/SCHEDULER-FENCING-AND-QUOTA.md`.
