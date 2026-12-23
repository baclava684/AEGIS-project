# Precise resumption point

## AEGIS — 2026-12-22 (branch `claude/busy-feynman-s2s2c5`)

Delivered: identity, redone terminal, command center, decisions, risk, simulated portfolio, model registry, study.
Synthesis and roadmap: `docs/AEGIS-AUDIT-ET-FEUILLE-DE-ROUTE.md`. Decisions: ADR-020 and ADR-021.

1. Once the server is started: migration 037 applies to the local database. Run `npm run db:backup` before.
2. Run `npm run research:validate`, then "Recalculate" in Decisions, or wait for the evening tasks.
3. Ten price strategies tested, ten rejected (ADR-022). The useful next step is the data: delisted stocks, dated fundamentals.
4. No MCP tools or CLI commands yet for decisions, risk and simulation: HTTP API only.


## Update of 2026-12-21 (branch `claude/busy-feynman-s2s2c5`)

Delivered and verified (`npm run verify:all` green): CSV/Excel export of all tables; TD-001 report
(`docs/DIRECTION-REPORT-2026-12-21.md`) and removal of the buy/sell calls (ADR-019); monitors for P10–P90 band exit,
AMF publication and job health; backups tested by restore with retention; trading session calendar (TD-018);
public track record `/registre`; backtest sweep against buy-and-hold and 1/N (TD-008); attestation of consensus
closes (TD-002); `aegis` CLI; SPA client in fragments; HTTP server split into route modules (`src/routes/`, `src/http/`); bias audit.

Actions that require a human decision or access:

1. **Ghost bars**: `npm run db:purge-holiday-bars` (simulation), then `-- --apply`, service stopped, to remove
   the 444 bars of 2019-12-25 from the local database (verified backup taken automatically before deletion).
2. **Second quote source**: Stooq now returns an anti-bot page; configure a key (Tiingo,
   EODHD, FMP…) and `QUOTE_FETCH_MODE=consensus` to obtain cross-checked, attested closes.
3. **Failing jobs in the local database**: `aegis status` reports forecast_run, healthcheck, weekly_report,
   ingest_* failing or degraded at their last run; create an alert rule "Job health".
4. **Research lead** (TD-001 report §2.3): 90-day cross-sectional momentum (IC +0.044) to be tested as a
   pre-registered study on a point-in-time universe, with no reactivation in production before validation.


Date: 2026-12-14 · branch `arena/788c7e0e`.

## Last known state

**Current entry point: `docs/READINESS.md`.** Retention and coordination of the durable queue,
live sources and the missing international scopes remain open.


Code integrated; no commit or push needed: navigation, SEC insiders, politics
(HATVP catalogue/US import), local movers, cross-references, administrator lab.
`npm run verify:all`: 416 tests / 0 failures, build and smoke passed. Chromium/axe
check: 20 combinations passed. OpenAPI: 53 paths validated.
Detailed status in `IMPLEMENTATION_STATUS.md` and `docs/V8-DELIVERY.md`.

Historical preview (check freshness before use): port 3080, isolated demo data under
`/tmp/aegis-v8-review2`, live network and scheduler disabled. No real political or financial dataset naming
individuals was collected for the preview. The /tmp directories and the optional browser tools are not a persistent delivery.

## Work still actually required

1. Validate SEC on an authorized instance: real `SEC_CONTACT_EMAIL`, responses,
   coverage and errors; no certified live access here. Complete history,
   acceptance time and amendments. Global budget, bounded reads, isolation
   and persistent SQLite rotation are implemented and tested (suites 43–44).
2. Decide explicitly on HATVP activation and retention, then check the full
   catalogue. The collector only processes published metadata.
3. For US political data, check access and reuse rights before any PDF/OCR scraping
   project. Do not accept an eFD agreement on the user's behalf.
   The human admin import works but does not replace autonomous collection.
4. Extend FR/EU insiders with official sources (AMF in particular), without inferring
   tickers from names alone. Scope not currently implemented.
5. If a ranking of the whole market is needed, define a universe and an authorized
   source; `/movers` only ranks non-fictitious SQLite series.
6. Before cross-scoring or alerts: point-in-time register, source independence,
   consolidation of amendments and independent predictive validation.
7. Human screen-reader audit with real filled cases, Firefox/Safari, load tests
   and an external security review; axe/Chromium do not replace them.

## Standing instructions

Read `AGENTS.md`; do not lower safeguards to make a test pass.
No price, ticker, exact amount, disclosure or result may be invented.
Do not present HATVP assets as a transaction. Budget $0, local,
US + FR/EU, quality before speed, existing design kept. User decisions are
already recorded; no need to redo the interview.
After any change: `npm run verify:all`, then a browser check if the UI is affected.


## SEC continuation — 2026-12-14

SEC budget/transport is handled; details in `docs/SEC-RESILIENCE.md`. Next development task possible without
external access: register of filing and acceptance metadata, with an additive migration and tests, without
inferring amendment relationships. The other listed limits remain open.


## Persistent SEC resume — 2026-12-14

The priority cursor is no longer volatile: 010 and tests 44 are delivered (356 tests green). Next actions:
acceptance and filing metadata and a register by accession, without inferring a 4/A relationship; authorized
SEC network validation; international limits remain open. An abrupt stop before a write can still cause
re-reads, not a skip of filings.


## SEC metadata — 2026-12-14

Last full chain: 416 tests / 0 failures, syntax 174 JS, lint/contracts/build/smoke passed. Acceptance, type and
retrieval metadata delivered on transactions (011). Next independent step: register by accession, including
filings without a usable row and the history of errors and corrections. Do not infer public availability from
accepted_at or from 4/A relationships. Live acceptance time still to be validated with an authorized contact.


## SEC register — 2026-12-14

Independent register now delivered (012, seven tests 46), including filings without a usable row and
identifiable failures. Last full check: 367 tests, 0 failures, syntax 176 JS/lint/contracts/build/smoke passed.
Next reliability work: durable log before requests and resume after a crash, retention and capacity policy.
Then SEC history and amendments under explicit rules. Authorized live validations and other V8 scopes remain open.
Read docs/SEC-OBSERVATIONS.md before claiming that an observations register guarantees coverage.


## SEC diagnostics — 2026-12-14

Most recent state: 416 tests / 0 failures, syntax 178 JS/lint/contracts/build/smoke passed, OpenAPI 51 paths validated.
Admin diagnostic API delivered, with bounded navigation and warnings (docs/SEC-DIAGNOSTICS.md). No graphical panel added.
Resume after a crash before the batch is saved remains the next ingestion debt; do not confuse an available
diagnostic with a durable pre-request log. Retention/capacity, authorized live access, SEC history, 4/A
consolidation and other V8 scopes remain open.


## Cross-reference provenance — 2026-12-14

Latest state: 374 tests / zero failures, syntax 178 JS/lint/contracts/build/smoke. Cross-referenced temporal
metadata and truncation fixed; targeted browser evidence 4/4 in docs/verification/crossref-dates-browser.json.
Future improvements must not reuse stored_at as the retrieval time. Still open: pre-request log, retention,
full history, live validation and point-in-time register. Preview of this slice on port 3082, isolated under
/tmp/aegis-crossref-review with explicit fixtures and no network or scheduler; do not confuse it with real data.


## Movers reliability — 2026-12-14

Last full check: 416 tests / 0 failures, syntax 178 JS/lint/contracts/build/smoke. Movers robustness/provenance
and table links fixed, browser evidence 4/4. Undelivered priorities remain the pre-request SEC log, retention,
history, live validation and FR/EU extensions. For movers: authorized source/universe, corporate actions and
freshness, and large-universe performance. Preview 3083 isolated under /tmp/aegis-movers-review, synthetic prices
explicitly marked as fixtures, no network or scheduler; not a real financial data source.


## SEC diagnostics interface — 2026-12-14

SEC panel on /admin delivered, documentation in docs/SEC-DIAGNOSTICS-UI.md. Last verify:all 377/0 (23 suites),
syntax 178/lint/contracts/build/smoke; Chromium/axe admin populated 4/4, pagination/window/error/resume/escape
workflows. Main remaining debt: durable log before requests and retention/capacity, then explicit history,
live validation and consolidation. Preview of this slice on port 3084, 5001 synthetic observations isolated under
/tmp/aegis-sec-ui-review, live and scheduler disabled. A local test key is required for /admin; do not publish it
or include it in the repository.


## Shared provenance policy — 2026-12-14

Latest result: 382 tests / 23 suites / 0 failures, syntax 180/lint/contracts/build/smoke. Unified JS/SQLite source
policy implemented and verified. A source without a marker certifies nothing; no live collection was triggered.
docs/READINESS.md is now the entry point for the current state and the remaining conditions. Durable resume before
requests and the retention policy remain the next internal workstreams.


## Durable SEC queue — 2026-12-14

Latest state: 389 tests / 23 suites / 0 failures, syntax 182/lint/contracts/build/smoke. Durable pre-XML queue and
resume after SIGKILL delivered (013, docs/SEC-DURABLE-QUEUE.md). Next workstreams: admin diagnostic and command for
needs_review review without purge; retention/capacity policy; then history and live validation. Older mentions of a
missing pre-request log describe earlier versions; the current guarantee starts at the commit after discovery,
before archives/XML. No multi-process lease.


## Administrative review of the SEC queue — 2026-12-14

Latest state: 395 tests / 23 suites / 0 failures, syntax 184/lint/contracts/build/smoke, OpenAPI 53. Admin review of
the durable queue now delivered (docs/SEC-QUEUE-REVIEW.md), with browser evidence 4/4. Do not list it as missing any
more. Remaining internal priority: retention/capacity policy without implicit purge, then multi-process coordination.
Preview 3085 isolated under /tmp/aegis-sec-queue-admin-review, fixtures only, sources and scheduler disabled; no
review on real user data.


## Retention diagnostics — 2026-12-14

Latest state: 400 tests / 23 suites / 0 failures, syntax 187/lint/contracts/build/smoke. Read-only retention
diagnostic delivered: docs/RETENTION-DIAGNOSTIC.md. Do not confuse it with an adopted policy or a purge. Next actions:
validate durations, purposes, licences and the backup/simulation protocol before any deletion; multi-process
coordination, history and live validation remain open. The tool requires an explicit existing database path;
no active user diagnostic was run here.


## Lease handling on resume — 2026-12-14

Secure scheduler resume: recoverInterruptedJobs decides under BEGIN IMMEDIATE and no longer removes a future or
unreadable lease; deferred_count makes refusals visible. A missing or expired lease allows classification as
recovered, with rollback on error. Three tests in suite 52 (two SQLite connections, not two OS processes), and
fixture 06 corrected to a real expiry. Last verify:all 403 tests / 23 suites / 0 failures, syntax 188/lint/contracts/build/smoke.
No schema, live or user database changed. No multi-worker or exactly-once guarantee: fencing, clock and external
effects remain open; single-instance deployment recommended. After a crash with a future lease, plan a new resume
after expiry if the scheduler is disabled. Report docs/SCHEDULER-RECOVERY-SAFETY.md.


## Scheduler lock cycle — 2026-12-14

Acquisition aligned with resume: unreadable expiry is blocked, not treated as abandonment. Initial job_runs INSERT
failure: release of our owner's lease and no handler started. Tests in suite 53 add three tests (invalidity/expiry,
registry refused then successful retry, old owner does not delete successor). verify:all 406 tests / 23 suites /
0 failures, syntax 189/lint/contracts/build/smoke. No schema, live or user database changed. Report
docs/SCHEDULER-RECOVERY-SAFETY.md completed. A crash between acquisition and registry, or an unavailable database,
may leave a lease in place until it expires; fencing and multi-process operation are not certified, single instance recommended.


## Verification across OS processes — 2026-12-14

Latest state: 409 tests / 23 suites / 0 failures, syntax 190/lint/contracts/build/smoke. Multi-process OS tests are
now delivered (suite 54: 3/3, and 10 repetitions); do not describe them as entirely absent.
docs/SCHEDULER-PROCESS-VERIFICATION.md details scope and limits. Before supporting multi-worker: generation/fencing on
every mutation, idempotence of external effects and vault, pauses, clock and shared quotas. Single instance remains
recommended. External/live steps and the other gaps in docs/READINESS.md are not resolved by these tests.


## SQLite fencing and shared SEC quota — 2026-12-14

Delivered: writeFence.js (AsyncLocalStorage + TEMP triggers on mutations of existing main tables, excluding job_locks),
owner/generation/expiry/monotonic validity check. Scheduler renews on execution and on backoff, does not revive an
expired lease, refuses retries or successes after loss; release conditioned on generation. Migration 014 adds a shared
SEC quota per database: 150 ms authorizations without credits or future reservations; the adapter injects db into the
client, and unavailable storage blocks departures. SIGSTOP/SIGCONT with real expiry and a successor: the old writer is
refused; 4-process quota tested with a controlled clock. Tests 54: five scenarios × 10 repetitions = 50/50; tests 55:
five fence/clock/quota/backoff controls. Final verify 416/23/0, syntax 193/lint/contracts/build/smoke. Migration
rollback fixtures reindexed after the first full run's 5 failures. No new package, live run or user database migrated.
Backup taken before migration 014. Limits: only known connections/schema and scoped handlers are protected; vault
files, remote effects, SEC clients without DB quota, cross-database and IP-based paths remain outside the guarantee,
so single-instance production is recommended. See docs/SCHEDULER-FENCING-AND-QUOTA.md.


## PR #34 conflict resolution — 2026-12-14

Integrated origin/main (54007fb) into the current branch, without switching branch. Four conflicts resolved by keeping
the union of V8/settings/parametres routes, the grouped accessible navigation, FR/EN translations and settings tests.
New i18n keys for V8 navigation; legacy missing usages replaced with the common translation after 26 lint errors were
detected. `npm ci`, then final verify:all 420 tests / 23 suites / 0 failures, syntax 194 JS/lint/contracts/build/smoke.
No new browser or live test.


## Provider registry — 2026-12-15

Batch delivered (see docs/PROVIDER-REGISTRY.md). To use it: set `PROVIDER_SECRETS_KEY` (32 random bytes), enter the
keys in /admin, test with `ENABLE_LIVE_FETCH=true`. Immediate next step: roles and permissions matrix (§5.9), in progress
on the same branch. Then: real ingestion adapters for "registry-only" providers after a successful real test.


## Roles — 2026-12-15

Batch delivered (docs/PERMISSIONS.md). After deploying 016: reassign `admin` to the automation keys promoted to `owner`.
Next batch in progress: Dividends tab (engine `src/engine/dividends.js` and tests 58 prepared outside a commit in the
session's working directory).


## Dividends — 2026-12-15

Delivered (docs/DIVIDENDS.md). In progress: P4-10, campaign of 300 null runs × 2 configurations
(`npm run benchmark:null-fpr`), results expected in docs/experiments/.


## P4-10 / P4-11 — 2026-12-15

Measured and tested (docs/experiments/P4-10-null-fpr.md, tests 60). Next options without external access: P4-12
(consolidation research/ ↔ discovery/), Market Movers alerts (§5.5), Discord under Strategies (§5.1).
With external access: real provider validation (keys), SEC with a real contact, AMF/Info-financière.


## Resume — end of session 2026-12-15 (branch `claude/busy-feynman-s2s2c5`)

State: clean tree apart from measurement files in progress; `npm run verify:all` 485 tests / 0 failures at the last code
commit; OpenAPI 75 paths; migrations up to 021. Session report: `docs/op/REPORT-2026-12-15.md`.

Feasible without external access, in order of value:
1. P4-9: measured gain (×1.20 / ×1.30); next: parallelize the independent validation, batch screening, and measurement
   beyond 3 workers on a larger machine (`--out=…`, form with "=").
2. Per-resource permissions (strategy, portfolio).
3. Remaining P4-12: merge the walk-forward only if a measurement justifies it.

Requires a decision or access:
- Real provider keys + `ENABLE_LIVE_FETCH=true` to test Alpha Vantage / Finnhub / Twelve Data / FMP.
- Real `SEC_CONTACT_EMAIL`; AMF / Info-financière (hosts not authorized in this session).
- Named accounts (password, MFA); notifications outside the application (external channel); LLM narration for the assistant (egress).
- Rendering of Bases tables in Obsidian (application not available here).


## Resume — open source intelligence (2026-12-16)

1. **Owner**: revoke the FMP key present in the history (commit `388d84b`); decide whether to rewrite the history
   (destructive) or not.
2. Add fast-check as a devDependency and property-based tests (justification in `DEPENDENCIES.md`).
3. ADR on single definitions of Sharpe/Sortino across discovery, backtest and simulation.
4. Provider layer: normalized models validated at the boundary (OpenBB pattern) and confidence per extraction
   method (market-trackers pattern).
5. Refresh the registry before any integration: `npm run oss:registry`, then `node scripts/oss-catalogue-doc.js`.


## Resume — global audit OPERATION OVERDRIVE (2026-12-21)

Done: reproducible tooled static audit (`npm run audit:static`), full XSS/injection review, CI pinned by SHA +
dependabot, `public-apis` catalogue used (`docs/API-CATALOGUE.md`), real start and restart verified, report
`docs/AUDIT-2026-12-21.md`, vault notes added.

Remaining, in order of value:

1. **First real live run** on a machine with egress: `npm run ops:check` + `/health` watcher, to confirm that the 31
   providers actually report (no network call is possible from the audit environment).
2. Owner: revoke the FMP key from the history (`388d84b`) — still open.
3. API candidate backlog (Duceus EU insiders, Registry Pages, EU ETF PRIIPs, OpenMercantil): specification + licence +
   fixtures + live test, in this order.
4. TD-A1: `javascript:` protocol on the admin `link()` (see TECH_DEBT).
5. Integrate local shellcheck/gitleaks into RUNBOOK §tools when access to the binaries is available.
## OPERATION OVERDRIVE — 2026-12-21

Delivered: test isolation from the local `.env`, hardened CI (pinned actions, zizmor, actionlint, shellcheck, npm audit,
Dependabot), SSRF guard on webhooks (ADR-015), real start time 22 s → 2 s (ADR-014), technical memory of the vault
`16_Technique`, real probe of sources (`docs/verification/LIVE-PROBE-2026-12-21.md`). Next actions: on the production
instance, set `NODE_ENV=production`, `COOKIE_SECURE=true`, `SITE_URL`, `SEC_CONTACT_EMAIL`, create the first backup
(`npm run db:backup`) and re-check FRED, US Treasury and AMF BDIF (not reachable from the cloud environment).
Stooq/Yahoo are rate-limited from a shared IP; a free key (Tiingo, EODHD, Twelve Data, Finnhub, Alpha Vantage) makes
quotes more reliable.

## OPERATION OVERDRIVE, repository pass — 2026-12-21

Delivered: Lightweight Charts chart (ADR-016), Alpha158 + Qlib analytics + real study (ADR-017), Lean statistics in the
backtest, history quality in the yfinance style, LLM router in the litellm style, CycloneDX SBOM, OSV-Scanner in CI.
Next actions: import a reference ETF (e.g. CAC 40), then set `BACKTEST_BENCHMARK_TICKER`; re-run
`npm run research:alpha158` periodically (scheduled job possible); out-of-sample walk-forward validation of Alpha158
before any entry into the score; persist the history `quality` summary (requires a migration); probe IMF SDMX 3.0 on an
instance where the host is authorized.
