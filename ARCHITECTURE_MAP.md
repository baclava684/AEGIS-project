# Architecture Map — AEGIS

- **Date**: 2026-12-14 (OPERATION OVERDRIVE V8, Phase 1 — Discovery)
- **Source**: `ARCHITECTURE.md`, `docs/TARGET-ARCHITECTURE.md`, code inspection

---

## 1. System Diagram

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                        EXTERNAL DATA SOURCES                                │
│  Stooq (quotes) · Yahoo (fallback/divs) · FMP (opt) · RSS (3 feeds)       │
│  Frankfurter (FX) · Discord (bot/export) · Obsidian Vault (filesystem/REST)│
└──────────────────────────────┬──────────────────────────────────────────────┘
                               │ (Circuit Breakers + SWR Cache)
                               ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  [1] INGESTION  (src/ingestion/)                                           │
│  connectors.js · live.js · cache.js · circuitBreaker.js                    │
│  → SQLite (quotes_daily, fundamentals, earnings, dividends, news, jobs)    │
└──────────────────────────────┬──────────────────────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  [2] CONTEXT  (src/vault/)                                                 │
│  vaultClient.js · storage.js · structural.js · noteNames.js                │
│  → Obsidian Vault (16 folders, vault_index.json, AUTO/HUMAN blocks)        │
│  → MANDATORY read before each analysis (software guardrail)                 │
└──────────────────────────────┬──────────────────────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  [3] ANALYSIS  (src/engine/pipeline.js)                                    │
│  7 layers → composite_score [-1,1]                                         │
│  + DIAGNOSTICS (diagnostics.js) — descriptive only, never in score         │
│  Layers: fundamentals · technical · sentiment · macro · ESG · sector*      │
│          · discord (capped 40%, n≥20)                                      │
│  *sector neutralized per ADR-013 (momentum ≠ sector signal)                │
└──────────────────────────────┬──────────────────────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  [4] FORECAST  (src/engine/forecasting.js)                                 │
│  Student-t + EWMA λ0.965 + retrospective calibration                       │
│  P10/P50/P90 · scenarios · epistemic (FACT/ESTIMATE/HYPOTHESIS)            │
│  + invalidations · model_json (version + diagnostics at emission)           │
└──────────────────────────────┬──────────────────────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  [5] DECISION  (src/engine/validator.js)                                   │
│  Strict validator + Discord guardrail (>35% without hard layer → watch)    │
│  Blocks: no review_date · no invalidation_level · no forecast_id · <3 args │
└──────────────────────────────┬──────────────────────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  PERSISTENCE                                                               │
│  SQLite transaction (forecast + recommendation) → Vault sync               │
│  Resolution: forecast + recommendation + lesson + queue entry atomic       │
│  Vault write after commit with targeted replay                             │
└──────────────────────────────┬──────────────────────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  INTERFACES                                                                │
│  Web Terminal (SPA) · REST API (/api/v1/*) · MCP (stdio/HTTP) · /health   │
│  src/web/appClient.js · src/server.js · src/mcp/server.js                  │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Database Schema (Migrations)

| Migration | Purpose |
|---|---|
| 001_initial | Core tables: companies, quotes_daily, fundamentals, earnings, dividends, news, forecasts, recommendations, discord_signals, jobs, audit_log |
| 002_admin_and_sync | Admin tables: api_keys, access_requests, vault_queue, sync_state |
| 003_outcomes_and_backtests | Outcomes, backtests, strategy_proposals |
| 004_legacy_integrity | Provenance columns, legacy data marking |
| 005_forecast_model_metadata | `forecasts.model_json` (model version + diagnostics at emission) |
| 006_dividend_event_identity | Dividend event identity columns |
| 007_quantitative_research | Research experiments, features, runs, artifacts |

---

## 3. API Surface

### 3.1 Public (Read)

| Endpoint | Description |
|---|---|
| `GET /health` | System health (db, vault, sources, jobs, llm) |
| `GET /api/v1/overview` | Dashboard summary |
| `GET /api/v1/companies` | Company list with filters |
| `GET /api/v1/companies/:ticker` | Company detail |
| `GET /api/v1/forecasts` | Forecast list |
| `GET /api/v1/recommendations` | Recommendation list |
| `GET /api/v1/strategies` | Strategy list |
| `GET /api/v1/calendar` | Economic calendar |
| `GET /api/v1/discord` | Discord signals |
| `GET /api/v1/reports` | Weekly reports |
| `GET /api/v1/journal` | Journal posts |

### 3.2 Authenticated (Write)

| Endpoint | Scope | Description |
|---|---|---|
| `POST /api/v1/auth/login` | — | Session login |
| `POST /api/v1/auth/logout` | — | Session logout |
| `POST /api/v1/strategies/propose` | `write:analyses` | Propose strategy |
| `POST /api/v1/discord/ingest` | `write:analyses` | Ingest Discord signal |
| `POST /api/v1/reports/generate` | `write:analyses` | Generate weekly report |
| `POST /api/v1/journal` | `write:vault` | Create journal post |
| `POST /api/v1/access-requests` | — | Request access |

### 3.3 Admin

| Endpoint | Scope | Description |
|---|---|---|
| `GET /api/v1/admin/access-requests` | `admin:jobs` | List access requests |
| `GET /api/v1/admin/api-keys` | `admin:jobs` | List API keys |
| `POST /api/v1/admin/api-keys` | `admin:jobs` | Create API key |
| `GET /api/v1/admin/audit` | `admin:jobs` | Audit log |
| `GET /api/v1/admin/research/experiments` | `admin:jobs` | Research experiments |
| `POST /api/v1/admin/research/run` | `admin:jobs` | Run research |
| `GET /api/v1/admin/jobs` | `admin:jobs` | Job status |
| `POST /api/v1/admin/vault/replay-queue` | `admin:jobs` | Replay vault queue |
| `POST /api/v1/admin/vault/integrity` | `admin:jobs` | Vault integrity check |
| `POST /api/v1/admin/vault/snapshot` | `admin:jobs` | Vault snapshot |

### 3.4 MCP

| Endpoint | Description |
|---|---|
| `GET /api/v1/mcp/tools` | List MCP tools |
| `POST /api/v1/mcp/call` | Call MCP tool |

---

## 4. Scheduler Jobs (15 base + 1 opt-in)

| Job | Schedule | Window |
|---|---|---|
| `ingest_quotes` | Every 60s | 09:00–17:35 weekdays |
| `ingest_news` | Every 900s | 24/7 |
| `ingest_dividends` | Daily 06:10 | 06:10 CET |
| `ingest_earnings` | Daily 06:20 | 06:20 CET |
| `ingest_regulatory` | Every 3600s | 06:00-22:00 CET |
| `ingest_universe` | Weekly (Sat 06:30) | Saturday |
| `model_validation` | Weekly (Sun 19:40) | Sunday |
| `forecast_daily` | Daily 19:05 (Mon–Fri) | After close |
| `ingest_quote_history` | Daily 18:45 | After close + 1 h |
| `ingest_macro_series` | Every 21600s | 24/7 |
| `ingest_reference` | Weekly (Sun 05:10) | Sunday |
| `ingest_news_gdelt` | Every 3600s | 06:00-23:00 CET |
| `ingest_macro` | Every 1800s | 24/7 |
| `discord_ingest` | Every 1800s | 07:00–23:00 |
| `forecast_run` | Weekly Sun 18:00 | Sun 18:00 CET |
| `llm_analyze` | Every 900s | 09:00–17:35 weekdays |
| `resolve_forecasts` | Daily 18:30 | 18:30 CET |
| `score_and_learn` | Weekly Mon 05:30 | Mon 05:30 CET |
| `weekly_report` | Weekly Mon 07:00 | Mon 07:00 CET |
| `vault_sync` | Every 300s | 5 min + event-driven |
| `vault_backup` | Daily 03:00 | 03:00 CET |
| `integrity_check` | Weekly Sun 04:00 | Sun 04:00 CET |
| `healthcheck` | Every 60s | 1 min |
| `research_discovery` | Weekly Sun 22:00 | Opt-in only (`ENABLE_RESEARCH_AUTORUN=true`) |

---

## 5. Web Routes (SPA)

| Route | Page | Function |
|---|---|---|
| `/` | Dashboard | Overview, key metrics |
| `/analyses` | Analyses | Company list |
| `/analyses/:ticker` | Company | Detailed analysis |
| `/previsions` | Forecasts | Forecast list |
| `/recommandations` | Recommendations | Recommendation list |
| `/strategies` | Strategies | Strategy list |
| `/calendrier` | Calendar | Economic calendar |
| `/discord` | Discord | Discord signals |
| `/rapports` | Reports | Weekly reports |
| `/journal` | Journal | Journal posts |
| `/journal/:slug` | Journal Post | Single post |
| `/methode` | Method | Algorithm documentation |
| `/acces` | Access | Access request |
| `/styleguide` | Styleguide | Design system |
| `/status` | Status | System status |
| `/admin` | Admin | Admin console |

---

## 6. Security Model

```
Client API ── Authorization: Bearer <key> ──► verifyApiKey (SHA-256) ──► scopes ──► write + audit_log
Browser ── POST /api/v1/auth/login ─────► cookie mrd_session (HttpOnly, SameSite=Strict)
                 └─ write: X-Requested-With: aegis-spa required (anti-CSRF)
                 └─ key revocable: session linked to revoked key refused
```

**Scopes**: `read:data`, `read:vault`, `write:vault`, `write:analyses`, `admin:jobs`

**Invariants** (from AGENTS.md §3):
1. Vault `HUMAN` blocks never modified
2. Vault idempotence via `upsertNote()` indexed by `id`
3. Vault read mandatory before each forecast
4. Discord threshold: `n_resolved < 20` cannot be `reliable` nor `layer_weight > 0`
5. Weekly report validator: 1200 words, 9 sections, banned platitudes
6. Accessibility: WCAG 2.2 AA contrasts, `prefers-reduced-motion`, zero CDN in `aegis.html`, zero banned terms
7. Secrets never committed
8. Writes authenticated; demo mode explicit, never default; admin and MCP bridge always protected
9. `aegis.html` offline-functional; API calls conditioned on `location.protocol` http(s) with local fallback
10. Sector signal: stock momentum cannot be labeled/used as sector signal; `secteur` layer unavailable until relative point-in-time signal validated (ADR-013)

---

## 7. Extension Points (for V7 features)

| New Feature | Extension Pattern | Files to Modify |
|---|---|---|
| Insider Transactions | New connector in `connectors.js` + `live.js` adapter + migration + scheduler job + API endpoints + SPA page | `src/ingestion/connectors.js`, `src/ingestion/live.js`, `migrations/008_*.sql`, `src/scheduler/scheduler.js`, `src/server.js`, `src/web/appClient.js`, `openapi.yaml` |
| Political Disclosures | Same pattern as insider | Same files |
| Market Movers | New connector + computed endpoint (no new table needed if derived from quotes) | `src/ingestion/connectors.js`, `src/server.js`, `src/web/appClient.js` |
| Info Trading | New module + API + SPA page | `src/engine/infotrading.js` (new), `src/server.js`, `src/web/appClient.js` |

All extensions must follow:
- Circuit breaker per source
- Idempotent persistence
- `null` for missing data (never `0`)
- Relative URLs in browser
- Authenticated writes
- English UI by default (French selectable in Settings)
- Tests in `tests/` directory
- Documentation in `docs/`

---

*Architecture map completed 2026-12-14.*


## Update — 2026-12-14, slice 5.1

Added: `insider.js` → `live.js` → `IngestionService` → table 008 → `/api/v1/insider*` → `/insider`; scheduler `ingest_insider`, MCP `list_insider_transactions`. See `docs/INSIDER.md`.


## V8 extension — integrated state

```
HATVP CSV (opt-in) → political.js → breaker/job → political_disclosures (009)
Manual US import → admin + CSRF + validation + audit → same table
quotes_daily (excluding seed/legacy) → movers.js → API /movers → UI + MCP
insider (008) + political operations + exact-symbol news
  → crossref.js → API /cross-ref/:ticker → company briefs + UI + MCP
Existing research engine → existing admin API → /recherche
```

Catalogue withdrawals set `is_current=0`, without deleting history.
Current total: 18 jobs, 21 MCP tools; all added reads reuse SQLite and the existing authentication policy. No new runtime dependency.
No research or cross-referenced data is promoted into forecasts.


## SEC continuation — 2026-12-14

Transport added: `secClient.js` (shared quota, isolated clients, streaming/cancellation) → `insider.js` helpers/cache → global budget and rotation → partial result/circuit breaker → existing job. No change to the schema or REST contract.


## Persistent SEC resumption — 2026-12-14

`insider.js` ↔ `checkpoints.js` ↔ `ingestion_checkpoints` (010): persistent rotation priority per source, re-read at each run. No completeness link with financial rows; downloads remain idempotent and are not skipped.


## SEC metadata — 2026-12-14

submissions JSON → `secMetadata.js` (validation/UTC) → `insider.js` (extraction) → `connectors.persistInsider` (enrichment of null fields only) → `insider_transactions` (011) → existing HTTP/MCP reads. No standalone per-accession table in this slice.


## SEC registry — 2026-12-14

`insider.js` → observations from the pass (or a total error carrying observations) → `IngestionService.fetchInsider` → handler `ingest_insider` → `persistInsider` under SAVEPOINT → `insider_transactions` + `sec_filing_observations` (012). The 010 cursor stays separate and does not mark a successful persistence.


## SEC diagnostic — 2026-12-14

`GET /api/v1/admin/insider/observations` → `authorizeAdmin` → `secDiagnostics.getSecDiagnostics` → bounded rowid read of `sec_filing_observations`. Filters applied after the window, local summaries, exclusive `before_id` for navigation. No network call, business write or coupling with the forecasting pipeline.


## Provenance of cross-referencing — 2026-12-14

`crossref.js` now passes separate `retrieved_at`/`stored_at` and SEC `accepted_at`/`form_type` to HTTP, MCP and company briefs. The filter remains the filing day, not the UTC timestamp. Ineligible sources are excluded in SQL before `LIMIT`.


## Movers reliability — 2026-12-14

`computeMovers` → date/source selection → unchanged predecessor → exclusion by exclusive pattern → finite ranking → HTTP/MCP. `retrieved_at` null without proof; storage and update kept separate. The close validator is called on each date/ticker of the pair.


## SEC diagnostic interface — 2026-12-14

`/admin` → `mountSecDiagnostics` → existing admin observations API → local registry window. Ephemeral client state: cursor/offset stack, filters and generation number. No write, new route or browser persistence of a key. Responses outside the panel are ignored.


## Shared provenance policy — 2026-12-14

`marketQuotes.isUntrustedSource` → `sourcePolicy.isEligibleIntelligenceSource` → same SQLite callback `aegis_source_eligible` (connection, deterministic/directOnly) → movers and SEC/news crossref queries. No persisted dependency in the schema; no migration.


## Durable SEC queue — 2026-12-14

`submissions` → `queueSecFilings` (autonomous commit 013) → `startSecAttempt` (intent) → fetch/parse → `persistInsider` service under SAVEPOINT (finance + observations + acknowledgement). Pending work resumed before rediscovery, same watchlist, maximum 5. Review after 3 failures; no network in the SQL transaction.


## Administrative review of the SEC queue — 2026-12-14

`/admin` `mountSecQueue` → GET queue (bounded) / POST queue/retry → `authorizeAdmin` + anti-CSRF → `secQueueAdmin` SAVEPOINT (updateCAS + strict audit). Historical observations 012 remain separate from queue 013. No new job or schema.


## Retention diagnostic — 2026-12-14

`npm db:retention-report` → `reportRetentionFile` (`DatabaseSync` readOnly, explicit path) → `inspectRetention` (short read transaction, PRAGMA and bounded rowid samples) → aggregated JSON without identity or path. No network service, `.env` configuration, migration or automatic task.


## Lease handling on recovery — 2026-12-14

Scheduler recovery is secured: `recoverInterruptedJobs` decides under `BEGIN IMMEDIATE` and no longer removes a future or unreadable lease; `deferred_count` makes refusals visible. A missing or expired lease allows the `recovered` classification, with rollback on error. Three tests added, 52 in total (two of them use two SQLite connections, not two OS processes), and fixture 06 corrected to a real expiry. Last `verify:all`: 403 tests / 23 suites / 0 failures; syntax check 188 / lint / contracts / build / smoke. No schema, live or user database changed. No multi-worker or exactly-once guarantee: fencing, clock and external effects remain open; single-instance deployment recommended. After a crash with a future lease, plan a new recovery after expiry if the scheduler is disabled. Report: `docs/SCHEDULER-RECOVERY-SAFETY.md`.


## Scheduler lock cycle — 2026-12-14

Lock acquisition is now aligned with recovery: an unreadable expiry is blocked, not treated as an abandonment. Failure of the initial `job_runs` INSERT releases the lease held by our owner, and no handler starts. Test count now 53, with three tests added (invalid/expired lease, registry refused then successful retry, a former owner does not delete its successor). `verify:all`: 406 tests / 23 suites / 0 failures; syntax check 189 / lint / contracts / build / smoke. No schema, live or user database changed. Report `docs/SCHEDULER-RECOVERY-SAFETY.md` completed. A crash between acquisition and the registry, or an unavailable database, can leave a lease in place until it expires; fencing and multi-process behaviour are not certified; single-instance deployment recommended.


## Cross-OS-process verification — 2026-12-14

Tests 54 → fork worker fixture → IPC → distinct `JobScheduler` / WAL connections → same temporary database. No application, key or live source configuration. Proof by job name only; no global inter-job lock nor per-filing lock.


## SEC fencing and shared quota — 2026-12-14

Delivered: `writeFence.js` (AsyncLocalStorage + TEMP triggers on mutations of the existing main tables, excluding `job_locks`), with owner, generation, expiry and monotonic validity checks. The scheduler renews on execution and backoff, does not revive an expired lease, and refuses retries or successes after a loss; release is conditioned on the generation. Migration 014 adds a shared SEC quota per database: 150 ms authorisations without credits or future reservations; the adapter injects the db into the client, and unavailable storage closes departures. SIGSTOP/SIGCONT with a real expiry and a successor: the successor refuses the old writer; quota across 4 processes tested with a controlled clock. Tests 54: five scenarios × 10 repetitions = 50/50; tests 55: five fence/clock/quota/backoff checks. Final `verify`: 416 / 23 / 0, syntax check 193 / lint / contracts / build / smoke. Migration rollback fixtures reindexed after the first full run's 5 failures. No new package; no live or user database migrated. Backup before migration 014. Limits: only known connections/schema and scoped handlers are protected; vault files, remote effects, SEC clients without DB quota, cross-database and IP quotas remain outside the guarantee, so single-instance production deployment is recommended. See `docs/SCHEDULER-FENCING-AND-QUOTA.md`.
