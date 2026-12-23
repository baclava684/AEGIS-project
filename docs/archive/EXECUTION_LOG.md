# Execution Log — OPERATION OVERDRIVE V8

- **Project**: AEGIS — Financial Intelligence & Quantitative Research Platform
- **Branch**: `arena/788c7e0e`
- **Started**: 2026-12-14
- **Prompt**: OPERATION OVERDRIVE MASTER PROMPT V8

---

## Session 1 — 2026-12-14

### Phase 1 — Discovery ✅

**Actions**:
- Inspected complete repository structure (src/, docs/, tests/, migrations/, scripts/)
- Read core documentation: README.md, ARCHITECTURE.md, AGENTS.md, TARGET-ARCHITECTURE.md, LIMITATIONS-ROADMAP.md, SESSION-NOTES.md, PLAN-PRIORISE.md
- Verified baseline: `node src/server.js` starts, `/health` returns `ok`, SPA serves 200
- Inventoried features: 30+ implemented, 5 missing (V7), 4 experimental
- Identified technical debt: 18 items (2 critical, 4 high, 6 medium, 3 low, 3 structural)

**Deliverables**:
- `PROJECT_AUDIT.md` — Complete audit with feature inventory, risk assessment, strengths
- `ARCHITECTURE_MAP.md` — System diagram, DB schema, API surface, scheduler jobs, web routes, security model, extension points
- `TECH_DEBT.md` — 18 debt items with severity, impact, exit criteria

**Key findings**:
- AEGIS is mature, production-grade, zero-dependency, 330 tests passing
- V7 features missing: insider transactions, political disclosures, market movers, info trading
- Composite score never validated (TD-001) — insider/political data could address this
- No destructive changes needed — work is additive

### Phase 2 — Research ✅

**Actions**:
- Researched SEC EDGAR API (insider transactions): free, no key, 10 req/s limit
- Researched US Congress disclosures: House Clerk PDFs + Senate eFD, no official API, commercial APIs available
- Researched French HATVP: open data, Licence Ouverte, CSV/XML, weekly updates
- Researched market movers: NASDAQ API (free, no key), FMP (free tier, already configured)
- Researched "Info Trading": ambiguous definition, needs user clarification

**Deliverables**:
- `REPOSITORY_INTELLIGENCE.md` — API feasibility, cost analysis, licensing, risk assessment, technology recommendations

**Key findings**:
- All V7 features feasible with free official sources (except US political via paid API)
- SEC EDGAR: free, official, direct integration recommended
- HATVP: free, official, French, immediate
- NASDAQ: free, official, no key
- US political: EODHD (paid) or direct scraping (fragile)
- Info Trading: needs user definition

### Phase 3 — User Discovery ✅

**Status**: Complete — interview finished 2026-12-14

**Agreed product direction**:
- **Workflows**: All (research, monitoring, journaling, quant) — serve all equally
- **Features**: All V7 features (insider, political, movers, info trading), quality over speed
- **Info Trading**: Cross-referencing signals (combine insider + political + news)
- **Geography**: Both US and French/EU markets
- **Data sources**: Free sources only (EDGAR, HATVP, NASDAQ, direct scraping)
- **Budget**: $0 — no paid APIs
- **Density**: Balanced (clean but complete)
- **Design**: Preserve design system, redesign navigation (keep top bar)
- **Deployment**: Local only
- **Constraints**: Professional judgment — choose what's best for best result

---

### Phase 4 — Architecture and Design ✅

**Actions**:
- Defined information architecture (grouped top bar navigation)
- Defined data architecture (migrations 008, 009)
- Defined API architecture (8 new endpoints)
- Defined component system (4 new SPA pages)
- Defined visual identity (preserve system, balanced density)
- Defined security model (no new scopes needed)
- Defined testing strategy (5 new test suites)
- Defined implementation order (insider → political FR → political US → movers → cross-ref)

**Deliverables**:
- `docs/V8-ARCHITECTURE-DESIGN.md` — Complete design document

**Key decisions**:
- Navigation: Grouped top bar with dropdowns (preserves top bar, improves coherence)
- Data: Insider (008) + Political (009) tables; Movers derived (no table)
- APIs: 8 new read endpoints; no new write endpoints (scheduler-only ingestion)
- Implementation order: Insider first (highest value, free, official)

## Phase 5.1 — insider tranche and navigation (2026-12-14)

- Migration 008, Form 4 parser, EDGAR and built-in adapter, circuit breaker, idempotent persistence, scheduler, three public read endpoints.
- `/insider` page, navigation as four disclosure panels; no link to features not yet available. Escape key, outside click, focus exit and navigation; active state of the group.
- Critical review: fix of SEC tags `rptOwnerCik/rptOwnerName`, EDGAR JSON index, real contact required in the User-Agent, 150 ms spacing, identical rows and NULLs preserved, unknown plans null, no misleading aggregate.
- The interface assigns no unverified currency and distinguishes derivatives.
- MCP `list_insider_transactions`, scope `read:data`, existing audit log.
- Added tests 38; adapted explicit expectations for migration/jobs/MCP and rollback scenarios. First verify: 8 expectation failures; second: 1 stale MCP list; third: 334 tests passed, build and smoke passed.
- Documentation: `docs/INSIDER.md`, OpenAPI, MCP and architecture updated.
- No real SEC call and no browser visual audit claimed. Phases 5.2–8 are not finished; resume in `NEXT_ACTIONS.md`.

## Remaining integration requested ("finish everything"), 2026-12-14

### Research before extension
- Re-checked HATVP open data and the first lines of the official CSV, House Clerk Financial Disclosure and the Senate eFD home page (links in the political document).
- Distinction between assets/interests and transactions confirmed; eFD restrictions identified. Decision: no automatic acceptance of terms and no PDF scraper presented as reliable; explicit, human-driven US import, limits documented.
- Movers choice revised: existing non-fictitious SQLite series, without claiming an exhaustive NASDAQ screener. Revision of the initial plan documented, not hidden.

### Code actually added
- `009_political_disclosures` up/down, CSV parser, bounded opt-in HATVP collection, US import with dates/ranges/sources/review, transactional upsert; withdrawn references publicly disabled after a complete, valid snapshot.
- Circuit breaker and weekly political job; admin/CSRF/audit import and API.
- Local ranking and cross-referenced timeline engines with seed exclusions, exact symbols, dates and sources; no predictive score.
- Political, movers and cross-reference pages; links to company briefs and dashboard; pagination and direct routes insider/stock, political/person and cross-reference/stock.
- Search page connected to the existing administrator APIs, without loosening attested data or allowing promotion to production.
- Three additional MCP tools: 10 in total; scheduler: 17 jobs in total.

### Checks and refinements
- Tests 39–42 added; existing migration/jobs/MCP tests adapted.
- Final `npm run verify:all`: 168 JS files syntax-checked, **342 tests / 0 failures**, contracts, build and HTTP smoke test passed.
- Temporary installation, outside the repository, of Playwright Core, npm Chromium and axe-core. Initial launch blocked by a missing native library, resolved with the libraries bundled in the package. axe injected via CDP evaluate, without disabling the CSP.
- Browser check found a permanent splash screen and two accessibility problems (button contrast, horizontal scroll without focus). Fixes and a new check: 20 page/theme/width combinations, no axe violation, no JS error or global overflow; forms and keyboard passed. Mobile screenshot inspected.
- Reproducible script `scripts/check-browser.js` and anonymized result in `docs/verification/v8-browser.json`. No human screen-reader testing claimed.
- Temporary Swagger Parser revealed unquoted inline YAML descriptions (including pre-existing ones). Fixed; OpenAPI 3.1 validated with **50 paths**.
- Architecture, API, security, operations, tests and tracking documents updated.

### Limits, not glossed over
No live network validation of SEC/HATVP, US PDF/OCR scraping, FR/EU insiders, global screener, independent validation of sources or predictive performance. Existing related features have not been re-qualified as certified production. See the final matrix `docs/V8-DELIVERY.md`.

## Continuation — SEC resilience (2026-12-14)

Research: review of transport, persistence and tests, then consultation of the official SEC page "Accessing EDGAR Data" (fair access, User-Agent, 10 req/s, JSON index). No live financial collection claimed.

Implementation: new `secClient.js`, isolated contacts/cache, per-process quota, streaming reads truly bounded, timeouts covering wait/connection/body, cancellation and cleanup. Strict metadata validation, primary document prioritized, bounded index. Global budget of 120 s, configurable and capped at 150 s, below the scheduler timeout of 180 s; partial results kept and reasons passed on. In-memory rotation after an interruption, so the end of the list is not left unvisited on each collection. No UI change, migration or existing data change.

Execution: test 38 adapted to native Response objects; suite 43, ten tests added, including a local native connection close and a partial global interruption. `npm run verify:all`: 352 tests passed / 0 failures, 170 JS files syntax-checked, lint/contracts/build/smoke passed. No new browser run claimed, as the interface is unchanged. Limits: `docs/SEC-RESILIENCE.md`.

## Continuation — persistent SEC resume (2026-12-14)

Review of the migration code, the adapter and suite 43; SQLite UPSERT documentation consulted before implementation. Decision: persistent traversal priority, distinct from a register of completed filings or a financial proof.

Added additive migration 010 and `src/ingestion/checkpoints.js`. SQLite re-read on each run, bound UPSERT, resume after interruption, successor if the stock was removed, reset to null after traversal, and explicit failure if storage is unavailable. No extra permission and no secret in the checkpoint.

Tests 44: validation/isolation/idempotence, down/up preserving prices, read from a second process, new connection/adapter, changed watchlist and write error via trigger. Historical rollback scenarios kept, with one additional level; suite 43 maintained.
`npm run verify:all`: **356 tests passed, 0 failures**, syntax 172 JS files, lint/contracts/build/smoke passed. No live SEC or UI test claimed here. Documentation: `docs/SEC-CHECKPOINTS.md`, tracking and operations updated.


## SEC metadata — 2026-12-14

Official SEC research, then additive migration 011 and metadata normalization. form_type, accepted_at and retrieved_at flow through submissions → extraction → persistence → API. Unknown dates null, explicit time zones required; enrichment only of null fields, without overwriting amounts or the first known metadata. Four tests 45 and HTTP/idempotence assertions 38; rollbacks 01/21/44 adapted. `npm run verify:all`: 360 tests, 0 failures, syntax 174 JS files, lint/contracts/build/smoke passed. No live SEC run and no new UI check. The standalone register by accession remains open, notably for filings without a usable row.


## SEC register — 2026-12-14

Review of the adapter/circuit breaker/service/job path before implementation. Migration 012 and secObservations.js: independent history per pass/accession/CIK, states discovered/fetch_failed/parse_failed/no_usable_rows/parsed. Transport kept even on total failure; explicit cancellation without publication. Joint SAVEPOINT for transactions/observations, private financial method, consistency constraints, and SEC URL linked to the filing. Seven tests 46: mixed path and re-read, real scheduler handler, atomic and nested rollback, budget, cancellation, provenance/migration, reopening the SQLite file on disk. Final `npm run verify:all`: 367 tests / 23 suites / 0 failures, syntax 176 JS files, lint/contracts/build/smoke passed. Report docs/SEC-OBSERVATIONS.md. No live run, new route or browser check claimed.


## SEC diagnostics — 2026-12-14

Review of admin routes, security, pagination and schema 012; decision for a bounded local diagnostic, without aggregating the whole history. Added secDiagnostics.js and GET /api/v1/admin/insider/observations (scope admin:jobs, key/session, no demo bypass). A descending rowid read, maximum 5000 + 1 rows; filters and counters explicitly local to the window, exclusive cursor for history. Four tests 47, including 5001 fixtures/SQLite plan, validation, scopes, session and no-store; smoke extended. The first HTTP test was fixed by explicitly creating the admin key in the skipSeed fixture, without relaxing authentication. Last verify:all: 371 tests / 23 suites / 0 failures, syntax 178 JS, lint/contracts/build/smoke passed. Swagger Parser validates 51 OpenAPI paths. No UI change and no live SEC. Report docs/SEC-DIAGNOSTICS.md.


## Cross-reference provenance — 2026-12-14

Audit of cross-references after 011: confusion between created_at and SEC retrieval, and sources excluded after LIMIT, identified. Fixed in crossref.js; separate storage, unknown retrieval null, form_type/accepted_at passed through, empty sources discarded, internal limit 1–100 validated. Three tests in suite 41 and HTTP assertions 38 added. verify:all: 374 tests, 23 suites, zero failures, syntax 178 JS, lint/contracts/build/smoke. Targeted Chromium/axe: four mobile/desktop, light/dark combinations without error, violation or overflow (fixtures). Report docs/CROSSREF-PROVENANCE.md.


## Movers reliability — 2026-12-14

Audit of movers/schema/hasVerifiedClose before code. Separate temporal provenance, empty sources excluded, non-finite variations discarded with reason, attestations of the two closes kept distinct, internal limit/country validated. Three tests in suite 40 added and HTTP 42 extended. Empty country form preserved. Axe revealed table links with insufficient contrast in dark mode: text-hi colour and underline added. Final verify:all 377 tests, 0 failures, 23 suites, syntax 178 JS/lint/contracts/build/smoke; Chromium/axe 4/4, and the form without country returns 200. Proof docs/verification/movers-provenance-browser.json. Report docs/MOVERS-RELIABILITY.md.


## SEC diagnostics interface — 2026-12-14

Review of renderAdmin/API/auth and the window contract before implementation. Read-only SEC panel added in appClient: filters, 25 rows, pages/windows, errors without a stale table, reset, escaping and focus. Responsive cards/grids/tables, and a long title fixed after browser overflow. DOM harness 12 extended to FormData(form); empty/filtered diagnostic verified; auth/key journeys kept. The first verify detected the double-DOM defect, which was then fixed without weakening the product. Last verify:all 377 tests, 0 failures, 23 suites, syntax 178/lint/contracts/build/smoke. Optional browser check versioned in tests/browser/sec-diagnostics.cjs: 4 populated/axe combinations without error, pagination/window/error/resume/escape journey and focus. No live or new write. Report docs/SEC-DIAGNOSTICS-UI.md.


## Shared provenance policy — 2026-12-14

Audit of source-marker consistency before code; Node SQLite documentation consulted. Shared JS/SQLite policy added in sourcePolicy.js, filter applied before LIMIT/date, and movers predecessor. demo/unverified helpers strengthened (spaces, case, demonstration, all unverified subtypes). Deterministic UDF (directOnly) installed per connection without schema, compatible with read-only. Five tests 48, including a JS/SQL matrix and a forbidden view. verify:all 382 tests, 0 failures, 23 suites, syntax 180/lint/contracts/build/smoke. No live run and no new browser check. Current state consolidated in docs/READINESS.md to avoid earlier contradictory announcements.


## Durable SEC queue — 2026-12-14

Reading of the code and SQLite SAVEPOINT reference before implementation. Additive migration 013: SEC queue before archive/XML, committed intent, retry limited to 5 per stock, review after 3 failures without purge. Acknowledgement under a financial/observations SAVEPOINT, with line verification and protection against a stale response. Cancellation keeps intent without publication, watchlist respected, journal failure propagated. Seven tests 49, including a real SIGKILL followed by a new connection/resume without rediscovery, a financial error, contradictory CIK, review and stale ack. Final verify: 389 tests, 0 failures, 23 suites, syntax 182/lint/contracts/build/smoke. No live run and no new UI. docs/SEC-DURABLE-QUEUE.md and readiness updated.


## Administrative review of the SEC queue — 2026-12-14

Review of queue 013/audit/admin before code. secQueueAdmin.js: bounded GET and POST resume with confirmation, closed reasons, watchlist and CAS on last_attempt_id/failure_count. STRICT audit under SAVEPOINT, with rollback if unavailable. Dedicated admin UI, no download. Six tests in suite 50; harness 12 extended and a versioned optional browser check (keyboard/confirmation/audit/conflict; 4 axe combinations without defect). Test 413 revealed a closed socket and a character-based reader: bounded buffers, bytes, assembled UTF-8 decoding and Connection close fixed; multibyte and network split tested. Final verify 395 tests, 0 failures, 23 suites, syntax 184/lint/contracts/build/smoke, OpenAPI 53 validated. No action on a real queue and no live run.


## Retention diagnostics — 2026-12-14

Audit of backups and schemas 012–013, and SQLite PRAGMA reference, before code. Added inspectRetention/reportRetentionFile and CLI db:retention-report: explicit path, readOnly, no .env/migration/purge/VACUUM/checkpoint; page and file sizes, and bounded samples of age/queue/linked observations. Missing threshold: null; missing table: unknown; no personal data or paths exported. Five tests in suite 51, including the real CLI and the hash of the main file preserved. verify:all 400 tests, 0 failures, 23 suites, syntax 187/lint/contracts/build/smoke. No active user diagnostic and no new browser run. Report docs/RETENTION-DIAGNOSTIC.md.


## Lease handling on resume — 2026-12-14

Secure scheduler resume: recoverInterruptedJobs decides under BEGIN IMMEDIATE and no longer removes a future or unreadable lease; deferred_count makes refusals visible. A missing or expired lease allows classification as recovered, with rollback on error. Three tests in suite 52 (including two SQLite connections, not two OS processes), and fixture 06 corrected to a real expiry. Last verify:all 403 tests / 23 suites / 0 failures, syntax 188/lint/contracts/build/smoke. No schema, live run or user database changed. No multi-worker or exactly-once guarantee: fencing, clock and external effects remain open; single-instance deployment recommended. After a crash with a future lease, plan a new resume after expiry if the scheduler is disabled. Report docs/SCHEDULER-RECOVERY-SAFETY.md.


## Scheduler lock cycle — 2026-12-14

Acquisition aligned with resume: unreadable expiry is blocked, not treated as abandonment. Initial job_runs INSERT failure: release of our owner's lease and no handler started. Tests in suite 53 add three tests (invalidity/expiry, registry refused then successful retry, old owner does not delete successor). verify:all 406 tests / 23 suites / 0 failures, syntax 189/lint/contracts/build/smoke. No schema, live run or user database changed. Report docs/SCHEDULER-RECOVERY-SAFETY.md completed. A crash between acquisition and registry, or an unavailable database, may leave a lease in place until it expires; fencing and multi-process operation are not certified, single instance recommended.


## Verification across OS processes — 2026-12-14

Move to real OS processes: tests in suite 54 and a versioned synthetic workerIPC, same SQLite WAL file. 4 workers → 1 acquisition; old owner does not release successor; resume respects an active handler; real SIGKILL leaves the lease, then resume after an explicitly simulated expiry; timeout keeps the lock until the handler finishes/drains. Focused 3/3, then 10 repetitions 30/30. verify:all 409/23/0, syntax 190/lint/contracts/build/smoke. No production code changed in this slice. Report on the exactly-once/multi-worker scope and remaining conditions.


## SQLite fencing and shared SEC quota — 2026-12-14

Delivered: writeFence.js (AsyncLocalStorage + TEMP triggers on mutations of existing main tables, excluding job_locks), owner/generation/expiry/monotonic validity check. Scheduler renews on execution and on backoff, does not revive an expired lease, refuses retries/successes after loss; release conditioned on generation. Migration 014 adds a shared SEC quota per database: 150 ms authorizations without credits or future reservations; the adapter injects db into the client, and unavailable storage blocks departures. SIGSTOP/SIGCONT with real expiry and a successor: the old writer is refused; 4-process quota tested with a controlled clock. Tests in suite 54: five scenarios × 10 repetitions = 50/50; tests in suite 55: five controls (fence/clock/quota/backoff). Final verify 416/23/0, syntax 193/lint/contracts/build/smoke. Migration rollback fixtures reindexed after the first full run's 5 failures. No new package, live run or user database migrated. Backup taken before migration 014. Limits: only known connections/schema and scoped handlers are protected; vault files, remote effects, SEC clients without DB quota, cross-database and IP-based paths remain outside the guarantee, so single-instance production is recommended. See docs/SCHEDULER-FENCING-AND-QUOTA.md.


## PR #34 conflict resolution — 2026-12-14

Integrated origin/main (54007fb) into the current branch, without switching branch. Four conflicts resolved by keeping the union of V8/settings/parametres routes, the grouped accessible navigation, FR/EN translations and settings tests. New i18n keys for V8 navigation; legacy missing usages replaced with the common translation after 26 lint errors were detected. `npm ci`, then final verify:all 420 tests / 23 suites / 0 failures, syntax 194 JS, lint/contracts/build/smoke. No new browser or live test.


## Provider registry and key vault — 2026-12-15

Branch `claude/busy-feynman-s2s2c5`. Baseline recorded before work: verify:all 420/23/0. Delivered:
migration 015 (provider_settings, provider_credentials, unique active index), `src/security/secretBox.js` (AES-256-GCM, HKDF, provider+row AAD, HMAC fingerprint), `src/ingestion/providerRegistry.js` (10 providers, `last_verified_at: null`, real tests bounded to fixed statuses), getters/setters for sources in `src/app.js`, FMP key re-read on each call, Frankfurter guard in `fetchMacro`, 5 admin routes + OpenAPI (58 paths validated with Swagger Parser), responsive admin section FR/EN, SECURITY.md, docs/PROVIDER-REGISTRY.md. Suite 56 (11 tests); rollback tests reindexed for 015. Independent security review: no leak; 5 defects fixed + tests. Final verify:all 431/23/0, syntax 197 JS, lint/contracts/build/smoke. Chromium/axe browser: 4/4 (1440/390, light/dark), 0 errors, 0 overflow, 0 violations — `docs/verification/providers-admin-browser.json`. No real API call to the providers (restricted outbound network): classifications tested on simulated responses only.


## Roles and permissions — 2026-12-15

Delivered: `src/security/roles.js` (8 scopes, 5 roles, derived matrix), migration 016 (role, last_used_at, existing admin:jobs keys promoted to owner), anti-escalation/anti-lockout/role change in `auth.js`, routes `POST /api/v1/admin/api-keys/{id}/role` and `GET /api/v1/admin/permissions`, lab under `research:run`, audit under `read:audit`, admin UI (roles, last use, matrix, confirmations, "My session" page). Suite 57 (5 tests), tests 12 adjusted (instrumented confirm, lab message), rollbacks reindexed for 016. Independent security review: no escalation or XSS; 5 defects fixed. The browser check found a real bug (fieldset `hidden` overridden by `display:grid`), fixed. verify:all 436/23/0, syntax 199 JS, OpenAPI 60 paths validated. Browser: roles 4/4 and providers 4/4, 0 errors, 0 overflow, 0 axe violations (`docs/verification/roles-admin-browser.json`).


## Dividends tab — 2026-12-15

Delivered: `src/engine/dividends.js` (point-in-time calendar, rolling yield recalculated with the calculation exposed, consolidation per source then across sources, cancelled/estimated excluded, double counting flagged, frequency observed over 24 real months, sustainability null), `GET /api/v1/dividends` and `/dividends/yields` (strict parameters), accessible tabbed page `/dividendes`, navigation entry. Yahoo ingestion: currencies in sub-units ignored. Cross-cutting: light accent `#735720` (chip contrast 4.45 → ≥ 4.88), 4 composite pairs in check:contracts (15), global `[hidden]` rule. Independent quant review: 4 verified defects skewing the yield + 7 points, fixed and tested. Suites 58 (5), 09 and 12 extended. verify:all 443/23/0 (including 2 tests from the in-progress P4-10 batch), OpenAPI 62. Browser on `fixture:browser-check` fixtures: 4/4, 0 axe violations.


## P4-11 and P4-10 (partial) — 2026-12-15

P4-11: real SIGKILL test (`tests/60-discovery-resume.test.js`) — resume without duplication or re-evaluation, result identical to the uninterrupted run, 3/3 repetitions. A first version that was too strict (ended_at) was corrected after diagnosis: it was a legitimate pruning transition, not a re-run. P4-10: worker script with Clopper-Pearson/Wilson confidence intervals (tests 59), campaign of 300 null runs with the default configuration: 5/300 = 1.67% [0.54%; 3.85%]. "Matched" configuration in progress. verify:all 444/23/0.

P4-10 finished: "matched" configuration 9/300 = 3.00% [1.38%; 5.62%] (442 s). Both configurations are below the nominal α = 0.10 and non-zero; no threshold changed.


## Market alerts — 2026-12-15

Delivered: migration 017 (alert_rules, alert_events, rule/stock/observation uniqueness), `src/engine/alerts.js` (% change, relative volume, threshold crossing; eligible quotes only; observations older than 4 days ignored; "no cause attributed" wording), `evaluate_alerts` job (18 jobs), 7 routes `/api/v1/alerts/*` with per-key ownership, `/alertes` page FR/EN. Suite 61 (4 tests), tests 11/12/13 extended, rollbacks reindexed for 017. verify:all 448/23/0, OpenAPI 68. Browser 4/4 on fixture quotes. Independent review in progress; any fixes will be a separate commit.

Alert review: 5 verified defects fixed (unclosed trading session, revoked keys, floating-point rounding, symmetric crossing, dedicated audit/quota), plus a regression test. verify:all 449/0, browser 4/4.

Migration test debt resolved: `tests/helpers/migrations.js` reads `migrations/`; 7 suites use upFrom/downFrom. Proof: fictitious migration 018 added then removed, 42/42 without modification. verify:all 449/0.


## Discord under Strategies — 2026-12-15

§5.1: Discord removed from the "Signals" group and placed under Strategies (Analyses group, visual removal), with sub-navigation "Overview / Discord ideas" with `aria-current` and a breadcrumb on /discord. Browser 4/4 (`docs/verification/strategies-nav-browser.json`), verify:all 449/0.


## Insider alerts — 2026-12-15

Migration 018 (CHECK widened by rebuild, without cascade), types `insider_filing` and `insider_cluster` (eligible local SEC Form 4 filings, grouping by filing date, filterable codes, 4/A flagged, neutral wording), dedicated form and display. Suite 61: 7 tests (including migration 018). verify:all 451/0, OpenAPI 68, browser 4/4 with fixture disclosures. The migration tests did not need to be modified.


## Strict validation measured — 2026-12-15

Option `requireComputableChecks` (default false, fingerprints unchanged); decision extracted into a pure function (tests 62). Paired measurement: null 9 → 8/300 (only seed 2233 changes), signal 68 → 68/100 (same seeds). Recommendation documented (enable by default); decision left to the user. verify:all 453/0.

User decision: strict validation enabled by default (`requireComputableChecks: true`); P4-10 script with `--historical` for the former behaviour. verify:all 453/0. Expanded campaign launched afterwards.


## Elected-official alerts, delays, dividends and badge — 2026-12-15

Migration 019, types political_transaction / disclosure_delay / dividend_event, "Alerts (N)" badge. The browser check found a real defect (badge not refreshed after "Evaluate now"), fixed. Suite 61: 8 tests. verify:all 454/0, OpenAPI 68, browser 4/4.


## Strategy assistant — 2026-12-15

Migration 020, `src/engine/assistant.js` (deterministic, no external LLM), 5 routes, /assistant page under Strategies, execution on confirmation via proposeStrategy and research.run (experiment actually executed in test). Cross-cutting fix: unclassed links styled (dark-mode AA contrast). verify:all 456/0, OpenAPI 72, browser: assistant, strategies navigation, providers and roles 4/4 each.


## Obsidian reorganization (delegated, merged) — 2026-12-15

Isolated branch merged without conflict: 00_Home (home page + 8 cards via upsertNote, links to existing files only), 11 templates written once outside the index (same schema as the historical template TEMPLATE--note-aegis.md, never rewritten), standardized frontmatter, `npm run vault:audit` read-only. Check on the merged base: verify:all 460/0; generated real vault: 131 notes, 0 broken links, 0 orphans.


## Dividend sustainability — 2026-12-15

Point-in-time payout ratio (4 consecutive published quarters, eligible sources, EPS > 0), coverage, "payout > earnings" signal, EPS currency declared as an assumption. Suite 58: 6 tests. Browser 4/4 (fixtures: 97.6%). verify:all 461/0.


## MCP tools for dividends and alerts — 2026-12-15

13 tools (list_dividend_events, get_dividend_yields, list_alert_events owner-only, even for an administrator). Tests 07/14/15/61 updated. verify:all 462/0.


## Data and integrations + cross-site audit — 2026-12-15

Page /donnees and GET /api/v1/data/quality (breakdown of eligible/demo/unverified data per dataset, ingestion sources, providers for administrators). Browser audit of 24 routes × visitor/admin × 2 widths × 2 themes = 192 combinations: 0 JS errors, 0 overflow, 0 axe violations. verify:all 464/0.

Expanded P4-10 campaign: strict = history on 1,000 null runs (23/1000) and 300 signal runs (215/300), no different seed; documented as a safeguard with no measurable effect, not as a quantified improvement.


## Additional market signals — 2026-12-15

52-week signals (ranked by relative overshoot), gaps, relative volume, 20/60 volatility on eligible quotes; route /api/v1/movers/signals, section /movers, tests 67. verify:all 466/0, OpenAPI 73.


## P4-9: parallel evaluation (deterministic) and P4-12 merge — 2026-12-15

P4-12 (delegated, merged, 475/0): FDR/HAC/PSR/DSR/PBO/Φ/Pearson of research/ delegate to the discovery/ core. Bugs fixed: core PBO (only half of the combinations, 2/3 → 5/6 on a manual example), and Sharpe ≈ 1.5e15 on a constant series in research/. P4-10 re-measurement with the corrected PBO launched (same seeds). P4-9: `search.workers` (default 1) → worker_threads pool, concurrency bounded per step, writes on the main thread; results strictly identical to sequential (tests 68). Speed gain not yet measured on free cores. verify:all 477/0.


## End of session — 2026-12-15

- `4e0f521` research/: `finiteValues` no longer converts null/undefined/''/booleans to 0 (P4-12, defect 3). verify:all 478/0.
- `9b29fcd` Obsidian: native Bases dashboards (9 blocks, syntax checked against help.obsidian.md, YAML PyYAML 9/9); indicated/forward yield dropped and documented. verify:all 479/0.
- `c613f44` Dividend alerts: defect fixed (second row for the same ex-date lost as a duplicate), source matching, `sources` filter, per-type form note. Browser 4/4. verify:all 480/0.
- `b156d3b` Discord import into the assistant (§5.8), migration 021. Browser 4/4, OpenAPI 74. verify:all 484/0.
- P4-10 re-measured after the PBO fix: 23/1000 = 2.30% [1.46; 3.43], same seeds, PBO identical on 1,000/1,000 runs (≤ 3 finalists: both enumerations coincide).
- Signal after the PBO fix: 215/300, identical, same seeds (`d-signal-strict-pbofix-300.json`).
- P4-9 measured (file recorded): ×1.20 (2 workers), ×1.30 (3 workers), full run, 4 cores, median of 3; an earlier unrecorded series gave ×1.23 / ×1.43. The first bench run revealed a rare non-determinism: `listExperiments` sorted by timestamp (ms) then by hashed identifier. Fixed by insertion order (rowid); test 68 fails on the old code; 9 identical runs; 100 P4-10 seeds rerun, identical field by field.


## Open source intelligence — 2026-12-15/16

Git registry of 318 repositories (`docs/oss/registry.json`, licence classifier tested); catalogue and decisions (`docs/oss/CATALOGUE.md`, `decisions.json`). Integrations: `b0ce9f7` (gitleaks/osv/semgrep: FMP key in history, GCM, ReDoS, i18n), `a766e30` (revocable sessions, multi-PC 7/7), `d9fb106` (Form 4 X0508), `e3eb4ab` (metrics = quantstats at 1e-9; HRP vs PyPortfolioOpt), `3e5ddeb` (elected officials: holder, printed range). Three inspection agents interrupted by the usage limit without result; inspections done directly.

## Reality Engine — real official sources — 2026-12-16

Cloud environment opened to `data-api.ecb.europa.eu`, `www.info-financiere.gouv.fr`, `data.sec.gov`, `www.sec.gov` (approved by the owner). `afda655`: ECB exchange-rate Data Portal as primary source (Frankfurter now redirects; fallback kept), SEBC licence verified, real smoke test of 5 rates from 2026-12-15. `76610c6`: AMF Info-financière regulated information (migration 025, `ingest_regulatory` job, API, company brief), Licence Ouverte verified, real smoke test 57 publications / 6 issuers. SEC: 403 without a real User-Agent contact (blocked, awaiting the owner). Truth table and provider matrix: `docs/FEATURE_TRUTH_TABLE.md`, `docs/DATA_PROVIDER_MATRIX.md`, index `docs/REALITY-ENGINE-INDEX.md`.

## Full switch to real mode — 2026-12-17

`2ec7f2b` (ECB/Eurostat/OECD macro series, LEI/FIGI, GDELT, API-key quotes, Frankfurter fixes) and `49edafb` (real mode by default, bootstrap without demo, 10 years of attested quotes, ESEF, corrections revealed by real data: vault collisions, attestation race condition, 12-month yield, declared growth, restored health). Then: quote collection in parallel batches, dedicated RSS delay, 12-month yield and earnings yield derived in strategies. Verified on a fresh database via `npm start`: first automatic collection in ~4 min, 24 pages browsed while logged in without error, strategy proposed and backtested on 765 real sessions. External blockers: Stooq, GDELT and filings.xbrl.org blocked by the cloud network; AMF site under maintenance during one review; SEC without contact; keys still to be created.

## Densification and evidence-based decisions — 2026-12-17

Listed universe in Paris (AMF + Yahoo, 520 companies), 1.2 M real sessions, dividends for the universe; walk-forward validation of the model (48,809 replayed forecasts, unadjusted breaks excluded), which calibrates forecast intervals (out-of-sample improvement on all indicators); daily forecasts; strategies on the universe filtered by data quality; safeguard against exceptional returns; market variables 18× faster (Intl cache). Resolved real forecasts: none yet (the first 3-month horizon falls in March 2027), so directional calibration remains neutral.
