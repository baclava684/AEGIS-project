# Task Backlog — OPERATION OVERDRIVE V8

- **Date**: 2026-12-14
- **Branch**: `arena/788c7e0e`

---

## Phase 1 — Discovery ✅

- [x] Inspect complete repository structure
- [x] Read core documentation (README, ARCHITECTURE, AGENTS, TARGET-ARCHITECTURE, LIMITATIONS-ROADMAP, SESSION-NOTES, PLAN-PRIORISE)
- [x] Verify baseline (server starts, health OK, SPA serves)
- [x] Inventory features (implemented, missing, experimental)
- [x] Identify technical debt (18 items)
- [x] Deliver PROJECT_AUDIT.md
- [x] Deliver ARCHITECTURE_MAP.md
- [x] Deliver TECH_DEBT.md

## Phase 2 — Research ✅

- [x] Research SEC EDGAR API (insider transactions)
- [x] Research US Congress disclosures (STOCK Act)
- [x] Research French HATVP open data
- [x] Research market movers APIs (NASDAQ, FMP, Alpaca)
- [x] Research "Info Trading" definition
- [x] Deliver REPOSITORY_INTELLIGENCE.md

## Phase 3 — User Discovery ✅

- [x] Interview user: vision and primary workflows → All workflows
- [x] Interview user: feature priorities → All V7 features, quality over speed
- [x] Interview user: geography → Both US and FR/EU
- [x] Interview user: API keys available → None (free sources only)
- [x] Interview user: visual identity → Balanced density, preserve design, redesign nav (top bar)
- [x] Interview user: scope → Preserve design system, redesign navigation
- [x] Interview user: constraints → Local deployment, professional judgment
- [x] Summarize agreed product direction → See EXECUTION_LOG.md

## Phase 4 — Architecture and Design ✅

- [x] Define information architecture for new features
- [x] Define navigation (grouped top bar with dropdowns)
- [x] Define core user workflows (insider monitoring, political tracking, movers)
- [x] Define data architecture (migrations 008, 009)
- [x] Define API architecture (8 new endpoints)
- [x] Define component system (4 new SPA pages)
- [x] Define visual identity (preserve system, balanced density)
- [x] Define security model (no new scopes needed)
- [x] Define testing strategy (5 new test suites)
- [x] Validate decisions against research and user preferences
- [x] Deliver docs/V8-ARCHITECTURE-DESIGN.md

## Phase 5 — Integration delivered, full coverage still partial

### 5.1 SEC insiders
- [x] Migration 008, parser, EDGAR adapter, circuit breaker, job and API
- [x] Unknown values null, accession/filer/row identity, separate dates
- [x] Paginated page and direct link by ticker, MCP and documentation
- [x] Unit tests, simulated network, persistence, API, permissions and browser
- [ ] Live SEC validation on an authorized instance
- [ ] History, consolidated amendments, precise acceptance timestamp
- [ ] FR/EU insiders, including AMF

### 5.2 Political disclosures
- [x] Migration 009, opt-in HATVP catalogue, circuit breaker and weekly job
- [x] Withdrawn references in a valid snapshot deactivated without deleting history
- [x] Human-led US import with official source, row identifier, dates, amount bounds
- [x] Atomic admin import, CSRF and audit; public read filtered and paginated
- [x] Person page and view, MCP, tests and documentation
- [ ] Full HATVP collection run under real conditions
- [ ] Extraction of HATVP XML content with personal-data review
- [ ] House and Senate PDF/OCR parsing — not delivered; access conditions to be checked
- [ ] Retention/purge policy for withdrawn disclosures to be decided by the operator

### 5.3 Market movers
- [x] Local gainers/losers/volume calculation, common date, seed excluded
- [x] Sources, observation dates and attestation status kept
- [x] API, page, MCP, calculations tested, documentation
- [x] Local signals: 52 weeks, gaps, relative volume, volatility (15/12/2026)
- [ ] Exhaustive NASDAQ/NYSE/Euronext screener (not replaced by the local universe)
- [ ] Handling of corporate actions and comparison on economic liquidity

### 5.4 Info Trading / cross-references
- [x] User definition: insider + political + news
- [x] Exact timeline by symbol and publication/filing dates
- [x] Page, company briefs, dashboard, API and MCP linked
- [x] Tests of dates, malformed JSON, false matches, seed and permissions
- [x] No causality, independence or predictive performance claimed
- [ ] Independent evidence, bitemporal register and multi-source consolidation
- [ ] Alerts and possible predictive integration after independent validation

### 5.5 Research / ergonomics
- [x] Administrator lab connected to the existing engine (hypothesis, bounded launch, ledger)
- [x] Attestation/statistics safeguards kept; no automatic promotion
- [x] Grouped navigation and keyboard/focus/click closing
- [x] Blocking splash fixed, tables keyboard-accessible, button contrasts fixed

## Phase 6 — Verification of the executed slice
- [x] `npm run verify:all`: 356 tests / 0 failures, build and HTTP smoke
- [x] Migrations up/down/replay and business regressions
- [x] Auth, scopes, CSRF and audit of the US import
- [x] Chromium: 20 combinations (5 pages × 2 themes × 2 widths)
- [x] Forms, keyboard navigation and administrator lab access
- [x] Axe: no violation detected in the tested states
- [x] OpenAPI 3.1 validation: 50 paths
- [ ] Live network tests of the sources on an authorized local instance
- [ ] Human screen-reader audit, other browsers and real document sets
- [ ] Load tests and in-depth legal/external audit

## Phase 7 — Refinement executed on the new flows
- [x] Critical review of claims, unknown values and dates
- [x] Fixes following real browser tests
- [x] New full check after fixes
- [ ] Exhaustive review of the whole product in real use, not claimed

## Phase 8 — Documented delivery of the slice, not closure of the whole ambition
- [x] `docs/V8-DELIVERY.md`, exact status and limits
- [x] Architecture, OpenAPI, MCP, security, operations and tests updated
- [x] Ten tracking documents maintained
- [x] No paid subscription or real key added
- [ ] All V7/V8 ambitions closed: no, see the open items above

Technical choices that revise the initial plan are explained in `docs/V8-ARCHITECTURE-DESIGN.md` and are not counted
as equivalent features when they are not (US import ≠ scraper; local ranking ≠ screener).

## SEC hardening after integrated delivery
- [x] Cancellable global budget, bounded reads during reception and cleanup
- [x] Isolated contacts/cache, catalogue TTL and metadata validation
- [x] Cap on XML candidates, primary document prioritized
- [x] Completeness/budget passed on to job results
- [x] In-memory rotation avoiding repeated starvation of the last stocks
- [x] Ten resilience tests and full check: 356 tests green
- [x] SQLite persistent rotation priority (010)
- [ ] Checkpoint per filing and multi-process coordination
- [ ] Real SEC network; history, amendments and exact time remain to be verified or implemented


## Persistent SEC resume — 2026-12-14

Priority resume after restart completed and tested (four tests in suite 44, migration 010). The per-filing checkpoint
and inter-process coordination remain separate tasks, not marked as done.


## SEC metadata — 2026-12-14

[x] Keep type 4/4A, zoned SEC acceptance time and first local retrieval on transactions (011, suite 45). [ ] Standalone register by accession including filings with no transaction, states/errors and a corrections log. [ ] Explicit consolidation of amendments after business validation.


## SEC register — 2026-12-14

[x] Observations register per pass/accession/CIK, including total failure and zero usable rows (012, tests 46). [x] Atomic persistence of transactions and observations. [ ] Durable log before requests and recovery after a crash. [ ] Retention/capacity policy for the register, complete history, amendment reconciliation and XML archiving.


## SEC diagnostics — 2026-12-14

[x] SEC register diagnostic API, admin only, filters/pagination/window counters and bounded history navigation (suite 47). [ ] Graphical interface showing the coverage limits and window navigation. [ ] Durable pre-request log, retention/capacity and live validation remain separate.


## Cross-reference provenance — 2026-12-14

[x] SEC metadata propagated into cross-references; storage separate from retrieval. [x] Demo exclusion before LIMIT and strict internal bound. [ ] News retrieval history and a true point-in-time register remain open.


## Movers reliability — 2026-12-14

[x] Movers provenance, overflow and attestations made reliable; table link contrast and form without country verified. [ ] Authorized global source, corporate-action adjustments, freshness and cost on a very large universe remain open.


## SEC diagnostics interface — 2026-12-14

[x] Admin graphical panel for the SEC diagnostic: filters, pages/windows, errors and coverage warnings (browser check passed 4/4). [ ] Pre-request log, retention, live validation and human/multi-browser audit remain open.


## Shared provenance policy — 2026-12-14

[x] Shared exclusion policy for sources marked demo/unverified/empty in movers and cross-references, applied before LIMIT; JS/SQLite/read-only tests. The absence of a marker does not certify the data. Remaining conditions consolidated in docs/READINESS.md; no full closure claimed.


## Durable SEC queue — 2026-12-14

[x] Durable queue before SEC archives/XML, crash resume verified by SIGKILL, joint acknowledgement and review after three failures (013/suite 49). [ ] Authorized interface/command to review the queue and return items to pending. [ ] Retention/capacity, multi-process coordination and complete historical coverage remain open.


## Administrative review of the SEC queue — 2026-12-14

[x] Durable queue browsing and return of needs_review items to pending in /admin, with confirmation, expected version, strict audit, anti-CSRF and no immediate download. [x] JSON limits in bytes and a usable 413. [ ] Retention/capacity, multi-process leases and live validation remain open.


## Retention diagnostics — 2026-12-14

[x] Read-only retention/capacity diagnostic, explicit simulation threshold, bounded sample and unfinished work protected (CLI, tests 51). [ ] Durations, purposes and licences to be validated before any effective policy; no deletion added. [ ] Growth, multi-process leases and live validation remain open.


## Lease handling on resume — 2026-12-14

Secure scheduler resume: recoverInterruptedJobs decides under BEGIN IMMEDIATE and no longer removes a future or
unreadable lease; deferred_count makes refusals visible. A missing or expired lease allows classification as
recovered, with rollback on error. Three tests in suite 52 (two SQLite connections, not two OS processes), and
fixture 06 corrected to a real expiry. Last verify:all 403 tests / 23 suites / 0 failures; syntax 188/lint/contracts/build/smoke.
No schema, live or user database changed. No multi-worker or exactly-once guarantee: fencing, clock and external
effects remain open; single-instance deployment recommended. After a crash with a future lease, plan a new resume
after expiry if the scheduler is disabled. Report docs/SCHEDULER-RECOVERY-SAFETY.md.


## Scheduler lock cycle — 2026-12-14

Acquisition aligned with resume: unreadable expiry is blocked, not treated as abandonment. Initial job_runs INSERT
failure: release of our owner's lease and no handler started. Tests in suite 53 add three tests (invalidity/expiry,
registry refused then successful retry, old owner does not delete successor). verify:all 406 tests / 23 suites /
0 failures; syntax 189/lint/contracts/build/smoke. No schema, live or user database changed. Report
docs/SCHEDULER-RECOVERY-SAFETY.md completed. A crash between acquisition and registry, or an unavailable database,
may leave a lease in place until it expires; fencing and multi-process operation are not certified, single instance recommended.


## Verification across OS processes — 2026-12-14

[x] OS-process tests for the scheduler: concurrency, resume with a live worker, SIGKILL, resume after a simulated expiry, timeout with the handler still active. [x] Ten repetitions: 3/3. [ ] Fencing on every mutation, idempotence of external effects, pauses/clock/shared quotas remain necessary before multi-worker support.


## SQLite fencing and shared SEC quota — 2026-12-14

Delivered: writeFence.js (AsyncLocalStorage + TEMP triggers on mutations of existing main tables, excluding job_locks),
owner/generation/expiry/monotonic validity check. Scheduler renews on execution and on backoff, does not revive an
expired lease, refuses retries or successes after loss; release conditioned on generation. Migration 014 adds a shared
SEC quota per database: 150 ms authorizations without credits or future reservations; the adapter injects db into the
client, and unavailable storage blocks departures. SIGSTOP/SIGCONT with real expiry and a successor: the old writer is
refused; 4-process quota tested with a controlled clock. Tests 54: five scenarios × 10 repetitions = 50/50; tests 55:
five fence/clock/quota/backoff controls. Final verify 416/23/0; syntax 193/lint/contracts/build/smoke. Migration
rollback fixtures reindexed after the first full run's 5 failures. No new package, live run or user database migrated.
Backup taken before migration 014. Limits: only known connections/schema and scoped handlers are protected; vault
files, remote effects, SEC clients without DB quota, cross-database and IP-based paths remain outside the guarantee,
so single-instance production is recommended. See docs/SCHEDULER-FENCING-AND-QUOTA.md.


## Provider register and keys (§5.6) — 2026-12-15

- [x] Provider catalogue, activation, status, official sign-up links
- [x] Write-only encrypted vault, replacement, revocation, audit, admin UI
- [x] Bounded real test (fixed statuses, no echo of responses), respecting ENABLE_LIVE_FETCH
- [ ] Verify quotas, pricing and coverage against official documentation and date `last_verified_at`
- [ ] Ingestion adapters for Alpha Vantage / Finnhub / Twelve Data (after a successful real test)
- [ ] Quota consumption tracking per provider
- [ ] Keys per user (depends on the account model)


## Roles and permissions (§5.9) — 2026-12-15

- [x] Named roles, matrix enforced server-side, anti-escalation, anti-lockout, audit of refusals
- [x] Lab open to the Researcher role without administration
- [x] Last use of keys
- [ ] Named user accounts (identifier, password/MFA, profiles) — product decision required
- [ ] Per-resource permissions (strategy, portfolio)


## Dividends (§5.4) — 2026-12-15

- [x] Dedicated tab, filterable calendar, explained rolling yield, discrepancies, high-yield warning
- [x] Point-in-time payout ratio (quarterly EPS)
- [ ] Coverage by free cash flow (share count required)
- [x] Forward/indicated yield: REJECTED as it stands (no future announcement and no structured ordinary/special type; see docs/DIVIDENDS.md)
- [x] Dividend alerts (consolidated by ex-date, source agreement); MCP tools `list_dividend_events`, `get_dividend_yields`
- [x] Monthly calendar view (grid/agenda, sources agreeing or diverging)
- [x] Watchlist filter on dividends (calendar, months, yields)
- [ ] Conversion of sub-units (pence) and Yahoo ex-dates to the exchange's time zone


## Discovery — P4-10 findings (2026-12-15)

- [x] `validation.requireComputableChecks` enabled by default (user decision of 2026-12-15)
- [x] Expanded campaign: 1,000 null runs + 300 paired signal runs; strict and historical modes identical (no non-computable case)
- [x] P4-12: statistics consolidated into the core; PBO and constant Sharpe fixed; `null → 0` fixed in research/
- [ ] P4-12: walk-forward of the two engines (merge not justified by any measurement to date)
- [x] P4-10 re-measured after the PBO fix: 23/1000 unchanged, PBO identical across 1,000 seeds


## Alerts (§5.5) — 2026-12-15

- [x] Change, volume and threshold-crossing rules, duplicate prevention, per-key isolation, job and page
- [x] Insider alerts (new filing, several filers, codes, 4/A flagged)
- [x] Elected-official alerts, upcoming dividends, filing delay
- [x] Dividends: agreement/divergence of distinct sources (`sources` filter) — real independence remains unestablished
- [ ] "Independent" agreement in the strict sense (point-in-time register of source independence)
- [x] Unread badge in the navigation
- [ ] Notifications outside the application (email, push) — requires an external service
- [x] Debt: rollback tests hard-coding the migration list — resolved by `tests/helpers/migrations.js` (verified with a fictitious migration 018: 42/42 without modification)


## Navigation (§5.1) — 2026-12-15

- [x] Discord as a sub-section of Strategies (sub-navigation, breadcrumb, active parent group)
- [ ] Strategies: builder, simulations, comparison as sub-sections
- [ ] Full information-architecture review with the user (taste decision)


## Assistant (§5.7) — 2026-12-15

- [x] Conversations persisted per key, idea → verified configuration, confirmed actions, real experiments
- [ ] Multi-turn dialogue and optional LLM narration (egress decision required)
- [x] Import of pasted Discord messages into the assistant (migration 021, tests 69, browser 4/4)
- [ ] Conversation export (Markdown/JSON)


## Obsidian (§5.11) — 2026-12-15

- [x] Home page and content cards, templates, standardized frontmatter, read-only audit
- [ ] Insider, political and alert notes in the vault (corresponding cards still empty)
- [x] Native dashboards: core Bases plugin (no community dependency), 9 views; rendering in Obsidian not verified


## Open source intelligence — 2026-12-16

- [x] Registry of 318 repositories (git), licences classified, A–E catalogue generated
- [x] gitleaks / osv-scanner / Semgrep run; defects fixed; secrets CI
- [x] Web sessions revocable per device; multi-PC browser scenario
- [x] Form 4: X0508 fields and notes; elected officials: holder and printed range
- [x] Differential test of metrics (quantstats); HRP comparison (PyPortfolioOpt)
- [ ] Revocation of the exposed FMP key (owner)
- [ ] fast-check (property-based tests)
- [ ] ADR on metric definitions
- [ ] Normalized models per data type in the provider layer
- [ ] Code inspection of the 264 category-D entries (only if a product need makes them relevant)
