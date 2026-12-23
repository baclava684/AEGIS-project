# Delivery notes of 14 December 2026

Journal sections that had been added at the end of three guides, moved here unchanged on 2026-12-23. Their figures were true that day.
The rules that still apply are in `ARCHITECTURE.md`, `RUNBOOK.md` and the `docs/SEC-*.md` documents.

# From `ARCHITECTURE.md`

### SEC metadata — 2026-12-14

Migration 011: nullable form_type/accepted_at/retrieved_at on insider_transactions. secMetadata.js normalizes explicitly zoned timestamps to UTC, without extrapolation from filing_date. Persistence only fills null fields and preserves financial values. The 010 cursor stays independent and indicates no completeness.


### SEC register — 2026-12-14

sec_filing_observations (012) logs the observed terminal state of each filing discovered per pass. The adapter returns the observations without writing them, the service carries them even on total failure, the job persists them with the transactions under a SAVEPOINT. Key pass/accession/CIK, new attempt recorded in history, same batch idempotent. No network skip based on this history. It is not a log written before the request.


### SEC diagnostics — 2026-12-14

secDiagnostics.js provides a bounded operational view of register 012: one read of 5000 + 1 rows ordered by rowid, then filtering, internal pagination and a before_id cursor for older windows. No global historical count or coverage rate. admin:jobs route only, with no new table or write. The first unbounded window can move between requests; no multi-request snapshot guarantee.


### Cross-reference provenance — 2026-12-14

Cross-references: known retrieval and local storage exposed separately; SEC accepted_at/form_type do not change the filing filter. Seed/unverified/empty excluded before LIMIT, internal bound 1–100. News without an attested retrieval time: retrieved_at null, created presented only as stored_at.


### Movers reliability — 2026-12-14

Movers keeps the comparison with the available predecessor, without skipping an ineligible source; exclusions with unique reasons. retrieved_at stays null without evidence, created/updated exposed separately. Two hasVerifiedClose validations condition comparison_attested. No scoring/forecast coupling.


### SEC diagnostics interface — 2026-12-14

Administration mounts an independent diagnostics panel: read-only API, pagination25, window cursor stack, request generation and DOM connection check before applying. Local error handling so as not to break the other admin operations. No new job/table/endpoint/runtime dependency.


### Common provenance policy — 2026-12-14

The source policy is installed at the entry of the movers/crossref computations, once per connection object, without changing the schema. Same JS/SQLite predicate for non-empty provenance without known markers. An eligible provenance is not an attestation; coverage exposes source_policy and an explicit warning.


### Durable SEC queue — 2026-12-14

013 introduces a queue separate from the012 history. The queue keeps the work until the joint commit of the rows/observations and its acknowledgement. Resumption does not depend on the catalog for already known work. Log before archives/XML, not before catalog/submissions. Needs_review after3failures, no purge; distributed concurrency not covered.


### Administrative review of the SEC queue — 2026-12-14

secQueueAdmin separates bounded consultation from the resume command. The POST creates no job; it changes needs_review→pending under an attempt/counter comparison then STRICT audit, joint transaction. Cumulative attempts remain; cycle failures and the active intent are reset with an audited before-image. No lease or inter-request snapshot.


### Retention diagnostics — 2026-12-14

Standalone retention diagnostics without loading config. Existing readOnly connection, short read transaction, oldest samples by storage and not by date. Threshold not provided is null; ambiguous/future dates separated. No mutation, migration or purge executor. File measures explicitly distinct from the SQL snapshot.


### Respecting leases on resume — 2026-12-14

Secured scheduler resume: recoverInterruptedJobs decides under BEGIN IMMEDIATE and no longer removes a future or unreadable lease; deferred_count makes refusals visible. An absent/expired lease allows the recovered classification, with rollback on error. Three tests52 (including two SQLite connections, not two OS processes) and fixture06 corrected to real expiration. Last verify:all403tests/23suites/0failures, syntax188/lint/contracts/build/smoke. No schema/live/user database modified. No multi-worker/exactly-once guarantee: fencing, clock and external effects remain open; single-instance deployment recommended. After a crash with a future lease, plan a new resume after expiration if the scheduler is disabled. Report docs/SCHEDULER-RECOVERY-SAFETY.md.


### Scheduler lock cycle — 2026-12-14

Acquisition aligned with resume: unreadable expiration is blocked, not treated as abandonment. Failure of the initial job_runs INSERT: release of our owner's lease and no handler started. tests53 adds three tests (invalidity/expiration, registry refused then successful restart, old owner does not delete successor). verify:all406tests/23suites/0failures, syntax189/lint/contracts/build/smoke. No schema/live/user database modified. Report docs/SCHEDULER-RECOVERY-SAFETY.md completed. A crash between acquisition and registry, or an unavailable database, can leave a lease until expiration; fencing/multi-process not certified, single instance recommended.


### Verification across OS processes — 2026-12-14

Scheduler locks are leases per job name; OS tests of exclusivity while valid. They do not cover direct calls/inter-job effects/global quotas. External exactly-once requires target idempotence or a transactional protocol, not only a lock/SQLite transaction. Report docs/SCHEDULER-PROCESS-VERIFICATION.md.


### SQLite fencing and shared SEC quota — 2026-12-14

Delivered: writeFence.js (AsyncLocalStorage+TEMP triggers on mutations of existing main tables other than job_locks), owner/generation/expiration/monotonic validity check. The scheduler renews from execution and backoff, does not revive an expired lease, refuses retries/success after loss; release conditioned on generation. Migration014 adds a SEC quota shared per database, 150ms authorizations without credits/future reservations; the adapter injects db into the client, unavailable storage closes departures. SIGSTOP/SIGCONT with real expiration and successor refuses the old writer; 4-process quota tested with a controlled clock. Tests54 five scenarios×10repetitions=50/50; tests55 five fence/clock/quota/backoff checks. Final verify416/23/0, syntax193/lint/contracts/build/smoke. Migration rollback fixtures reindexed after first full5failures. No new package/live/user database migrated. Back up before migration014. Limits: only known connections/schema and scoped handlers are protected; vault files/remote effects/SEC clients without quotaDb/across databases/IPs remain outside the guarantee, so single-instance production recommended. See docs/SCHEDULER-FENCING-AND-QUOTA.md.

# From `RUNBOOK.md`

### SEC metadata — 2026-12-14

Additive migration 011 is applied at startup of the new code; back up the database beforehand. Old rows keep null metadata until the matching retrieval. An acceptance time without an explicit time zone causes a metadata error for the stock, not an interpretation according to the local time zone. Do not bypass this validation to simulate coverage. See docs/SEC-METADATA.md.


### SEC ledger — 2026-12-14

012 adds sec_filing_observations at the next startup of the new code. Back up before migration. The ingest_insider job exposes filing_observations in its details; a positive number does not mean success or a new transaction. A degraded batch may produce observations without a financial row. Plan for disk/backup growth; no automatic purge. Read docs/SEC-OBSERVATIONS.md for the states and local queries, and do not apply a down on an active service.


### SEC diagnostics — 2026-12-14

Local diagnostics available via GET /api/v1/admin/insider/observations with an admin:jobs key/session (see docs/SEC-DIAGNOSTICS.md). No additional migration. If history_truncated=true, continue with before_id=next_before_id and offset=0, even if data is empty after filters. Counts within the window only; complete_market_coverage stays false. Dates filter observed_at UTC. No new panel in /admin and no network activation.


### Cross-reference provenance — 2026-12-14

After the update, some timelines show Missing data in place of an old collection date: that date was a local insertion. The JSON keeps stored_at separately. No additional migration. See docs/CROSSREF-PROVENANCE.md; no retrieval must be inferred from stored_at.


### Movers reliability — 2026-12-14

Movers may now show Missing data for collection: updated is no longer reused as proof of retrieval. Read stored_at/updated_at and excluded_by_reason in JSON. An attested current close is not enough: comparison_attested requires both observations. No migration; see docs/MOVERS-RELIABILITY.md.


### SEC diagnostics interface — 2026-12-14

In /admin, SEC filing diagnostics section: filter then paginate, Older SEC window stays available even with no result if history is truncated. Reset diagnostics starts again from the beginning. The counts concern only the window and no button reruns the collector or repairs data. See docs/SEC-DIAGNOSTICS-UI.md. Existing admin:jobs key/session required.


### Common provenance policy — 2026-12-14

After the update, rows marked demo/démonstration or unverified with spaces may disappear from the rankings and computed attestations: conservative filtering fixed, not data deletion. No migration, new service or key. Old stored reports are not rewritten. See docs/SOURCE-PROVENANCE-POLICY.md and docs/READINESS.md.


### Durable SEC queue — 2026-12-14

Migration013 applies the SEC queue at the next startup of the code; back up beforehand. Examine sec_filing_queue read-only: state pending/needs_review, failure_count and last_error_code. Needs_review after3failures is not purged and makes the stock degraded; no human resume button yet. The 012 observations panel does not show this queue. Details and SELECT query: docs/SEC-DURABLE-QUEUE.md. Do not down013 on an active service: unacknowledged work deleted.


### Administrative review of the SEC queue — 2026-12-14

In /admin, Durable SEC queue — failure review: consult document/error, choose a real reason, confirm explicitly. The stock must be on the watchlist and the version current; otherwise409 and reload. Success announces a future attempt, not a download. sec_queue_retry audit mandatory; audit failure→rollback. Nopurge. Details docs/SEC-QUEUE-REVIEW.md. The JSON reader returns413 beyond4KB for review, without exposing the internal error.


### Retention diagnostics — 2026-12-14

Manual diagnostic: npm run db:retention-report -- --db /chemin/vers/une-copie.sqlite --as-of AAAA-MM-JJ --older-than-days N. The threshold is a simulation, not a legal/adopted duration. No --apply or purge. Without a threshold, dependent counts are null. Read truncation/availability; freelist is not returned space. Prefer a consistent backup, never an isolated copy of the main file of an active WAL. See docs/RETENTION-DIAGNOSTIC.md.


### Respecting leases on recovery — 2026-12-14

Scheduler recovery secured: recoverInterruptedJobs decides under BEGIN IMMEDIATE and no longer removes a future or unreadable lease; deferred_count makes refusals visible. An absent/expired lease allows classification as recovered, with rollback on error. Three tests52 (with two SQLite connections, not two OS processes) and fixture06 corrected to real expiry. Last verify:all403tests/23suites/0failed,syntax188/lint/contracts/build/smoke. No schema/live/user database modified. No multi-worker/exactly-once guarantee: fencing, clock and external effects remain open; single-instance deployment recommended. After a crash with a future lease, plan a new recovery after expiry if the scheduler is disabled. Report docs/SCHEDULER-RECOVERY-SAFETY.md.


### Scheduler lock cycle — 2026-12-14

Acquisition aligned with recovery: unreadable expiry is blocked, not treated as abandonment. Failure of the initial job_runs INSERT: release of our owner's lease and no handler started. tests53 adds three tests (invalidity/expiry, ledger refused then successful rerun, old owner does not delete successor). verify:all406tests/23suites/0failed,syntax189/lint/contracts/build/smoke. No schema/live/user database modified. Report docs/SCHEDULER-RECOVERY-SAFETY.md completed. A crash between acquisition and ledger, or an unavailable database, can leave a lease until expiry; fencing/multi-process not certified, single instance recommended.


### Verification across OS processes — 2026-12-14

Keep a single-instance deployment. The OS tests verify concurrency/SIGKILL/local timeout but do not certify multi-worker. Reproduction command: node --test tests/54-scheduler-processes.test.js ; temporary workers/databases automatic, no key. Crash expiry explicitly simulated. See docs/SCHEDULER-PROCESS-VERIFICATION.md before any extension.


### SQLite fencing and shared SEC quota — 2026-12-14

Delivered: writeFence.js (AsyncLocalStorage+TEMP triggers on mutations of existing main tables other than job_locks), owner/generation/expiry/monotonic validity check. The scheduler renews from execution and backoff, does not resurrect an expired lease, refuses retries/success after loss; release conditional on generation. Migration014 adds a SEC quota shared per database, 150ms authorizations with no credits/future reservations; the adapter injects db into the client, unavailable storage closes departures. SIGSTOP/SIGCONT with real expiry and successor refuses the old writer; quota with 4 processes tested with a controlled clock. Tests54 five scenarios×10repetitions=50/50 ; tests55 five fence/clock/quota/backoff checks. Final verify416/23/0,syntax193/lint/contracts/build/smoke. Migration rollback fixtures reindexed after first full run had 5 failures. No new package/live/user database migrated. Back up before migration014. Limitations: only known connections/schema and scoped handlers are protected; vault files/remote effects/SEC clients without quotaDb/cross-database/IP remain outside the guarantee, so single-instance production is recommended. See docs/SCHEDULER-FENCING-AND-QUOTA.md.

# From `TESTS.md`

### V8 — insider slice and navigation (2026-12-14)

- `npm ci`: installation succeeded, npm audit reported 0 vulnerabilities.
- `node --test tests/12-spa-pages.test.js tests/38-insider.test.js`: 6 tests passed.
- `npm run verify:all`: syntax, ESLint, contracts, **334 tests / 0 failures**,
  build with budgets OK and `Smoke E2E OK` (result of slice 5.1).
- Added coverage: real SEC ownership tags, numbers/NULL, co-filers,
  derivatives, row identity, simulated network index, 403, mandatory contact,
  idempotent persistence, filters/pagination and invalid dates (400), MCP scope
  refused and read audited, ingestion errors/completeness, empty page, exclusive
  menus, Escape and closing on focus move.
- The tests use explicitly identified synthetic fixtures.
  They do not validate the accuracy of a real filing or EDGAR availability.
- Automated contracts do not replace a full or visual WCAG audit.

### V8 — politics/movers/cross-references/research integration (2026-12-14)

Final result as executed: `npm run verify:all`, **342 tests, 0 failures**, syntax
(168 JS files), ESLint, contracts, build/budgets and HTTP smoke passed.
The smoke run includes `/insider`, `/politique`, `/movers`, `/cross-ref`,
`/cross-ref/AIR.PA`, `/recherche` and the new API reads.

Additions: `tests/39-political.test.js` (CSV, sources, dates, NULL, bounds, atomicity,
catalog removal and size limit), `40-movers` (computations/exclusions),
`41-crossref` (exact symbols/dates/JSON/no causality), `42-intelligence-api`
(admin import, reader refusal, session CSRF, audit, API and MCP). The DOM tests
include the new journeys and the lab after login.

V8 browser validation, run with temporarily installed tools:
20 combinations on Chromium, 1440/390 px, light/dark, zero JS errors,
zero global overflow and zero axe violations detected. Enter/Escape, forms,
menu and authenticated lab checked. Result:
`docs/verification/v8-browser.json`. No real experiment launch needed
for the browser check. The limits are detailed in `docs/V8-VERIFICATION.md`.

OpenAPI 3.1 validated with Swagger Parser installed outside the repository: **50 paths**.
This check also fixed pre-existing ambiguous inline YAML descriptions.
No new runtime dependency was added.

### SEC — resilience after V8 integration (2026-12-14)

Last full `npm run verify:all` chain: **352 tests / 0 failures**, syntax
170 JS files, ESLint, contracts, build/budgets and HTTP smoke passed.
`tests/43-sec-resilience.test.js` adds 10 tests: isolation/quota, bounded stream,
cancellation/timeout, cache and metadata, partial budget, watchlist rotation.
An ephemeral HTTP server verifies effective cancellation with native fetch;
no real SEC access is inferred from this local test. UI unchanged in this slice.
See `docs/SEC-RESILIENCE.md` for the limits and exact scope.

### SEC — persistent resume (2026-12-14)

Last full verification: `npm run verify:all`, **356 tests / 0 failures**,
syntax 172 JS files, lint, contracts, build and HTTP smoke passed.
Suite 44: four tests, including reading SQLite in a second Node process then a
new adapter, validation and isolation, rollback/replay preserving the prices,
watchlist modification and write error. No real SEC network used.
Details in `docs/SEC-CHECKPOINTS.md`; UI and OpenAPI unchanged.


### SEC metadata — 2026-12-14

Last verification: `npm run verify:all`, 360 tests / 0 failures, syntax 174 JS files, lint/contracts/build/smoke passed. Suite 45: four calendar/timezone tests, SEC metadata alignment, propagation through the adapter and reversible migration preserving rows. Suite 38: idempotent enrichment, no overwriting and HTTP assertions. No real SEC network and no new browser test.


### SEC registry — 2026-12-14

Last final verify:all: 367 tests / 23 suites / 0 failures, syntax 176 JS, lint/contracts/build/smoke passed. Suite 46: seven tests of mixed traversal, re-read/history, scheduler handler on total failure, atomicity and enclosing transaction, budget, cancellation, provenance/migration and reopening on disk. Historical rollbacks 01/21/44/45 adapted. No live SEC test and no new browser.


### SEC diagnostic — 2026-12-14

Last verify:all: 371 tests / 23 suites / 0 failures, syntax 178 JS files, lint/contracts/build/smoke passed. Suite 47: four tests of reads/counters/filters, 5001 observations and SQLite plan, strict validation, real admin/session/no-store HTTP and demo/reader refusal. Smoke: diagnostic 401 then 200. Swagger Parser: OpenAPI 3.1 valid, 51 paths. No new browser or live SEC test.


### Cross-reference provenance — 2026-12-14

Final verify:all: 374 tests / 23 suites / zero failures, syntax 178 JS/lint/contracts/build/smoke. Suite 41 enriched and HTTP assertions 38. Chromium 158/axe: four width/theme combinations on cross-references populated with fixtures; no problem detected. Evidence docs/verification/crossref-dates-browser.json. This targeted check does not replace the earlier V8 matrix or a human audit.


### Movers reliability — 2026-12-14

Last verify:all: 377 tests / 23 suites / zero failures, syntax 178 JS/lint/contracts/build/smoke. Movers tests 40 and HTTP 42 enriched. Targeted Chromium/axe, four populated combinations, form without country 200 and zero errors/violations/overflow. Evidence docs/verification/movers-provenance-browser.json. Dark contrast defect reproduced then fixed without excluding a rule.


### SEC diagnostic interface — 2026-12-14

Last verify:all 377 tests/23 suites/0 failures. SPA harness 12 enriched with empty/filtered admin diagnostic and browser-like FormData(form) support. Optional check tests/browser/sec-diagnostics.cjs: 5001 fixtures, 4 combinations filled light/dark/mobile/desktop; pagination/windows/error/resume/escaping/focus on light desktop. Evidence docs/verification/sec-diagnostics-ui-browser.json. No live SEC; zero detected axe problems does not replace a human audit.


### Common provenance policy — 2026-12-14

Last verify:all 382 tests/23 suites/0 failures, syntax180 JS/lint/contracts/build/smoke. Suite48: five JS/SQL tests, attestation safeguards, movers, crossref exclusion before LIMIT and new read-only connection. No new browser or live test. The earlier browser evidence keeps its scope and is not recounted.


### Durable SEC queue — 2026-12-14

Last verify:all389tests/23suites/0failures,syntax182JS/lint/contracts/build/smoke. Seven tests49 cover write before network, SIGKILL/resume, atomicity, review after 3failures, cancellation, watchlist/down-up, stale ack and contradictory CIK. Historical rollbacks01/21/44/45/46 adapted, suite43 moved to real in-memory SQLite. No new browser or liveSEC test.


### Administrative review of the SEC queue — 2026-12-14

Lastverify:all395tests/23suites/0failures,syntax184/lint/contracts/build/smoke. Six tests50 cover strictaudit/CAS/watchlist/boundedread/admin/CSRF/413UTF8/networksplit/maskederror. SPA12 harness enriched. Optionalbrowser sec-queue-review.cjs:4combinations without axeviolation/overflow/error, confirmation/keyboard/resume/audit/conflict workflows onlightdesktop. OpenAPI53 validated.


### Retention diagnostic — 2026-12-14

Lastverify:all400tests/23suites/0failures,syntax187JS/lint/contracts/build/smoke. Five tests51 for UTC/timezone/invalids, missing threshold/table, bound and confidentiality, readOnly/hash/schema inspection, real CLI/refusal to delete/database not created. No new browser, purge or live test; OpenAPI unchanged at53 paths.


### Respecting leases on resume — 2026-12-14

Secured scheduler resume: recoverInterruptedJobs decides under BEGIN IMMEDIATE and no longer removes a future or unreadable lease; deferred_count makes the refusals visible. An absent/expired lease allows the recovered classification, with rollback on error. Three tests52 (with two SQLite connections, not two OS processes) and fixture06 corrected to a real expiry. Last verify:all403tests/23suites/0failures,syntax188/lint/contracts/build/smoke. No schema/live/user database modified. No multi-worker/exactly-once guarantee: fencing, clock and external effects remain open; single-instance deployment recommended. After a crash with a future lease, plan a new resume after expiry if the scheduler is disabled. Report docs/SCHEDULER-RECOVERY-SAFETY.md.


### Scheduler lock lifecycle — 2026-12-14

Acquisition aligned with resume: unreadable expiry is blocked, not treated as abandonment. Failure of the initial job_runs INSERT: the lease of our owner is released and no handler is started. tests53 adds three tests (invalidity/expiry, registry refused then successful rerun, old owner does not delete successor). verify:all406tests/23suites/0failures,syntax189/lint/contracts/build/smoke. No schema/live/user database modified. Report docs/SCHEDULER-RECOVERY-SAFETY.md completed. A crash between acquisition and registry, or an unavailable database, can leave a lease until expiry; fencing/multi-process not certified, single instance recommended.


### Verification across OS processes — 2026-12-14

tests54/workerfixture: three real cross-process tests4workers/concurrency, SIGKILL/resume, timeout/activehandler. Threeinitial passes then10repetitions(30checks), not added to the total. verify:all409/23/0,syntax190/lint/contracts/build/smoke. Nonewbrowser/live test. docs/SCHEDULER-PROCESS-VERIFICATION.md.


### SQLite fencing and shared SEC quota — 2026-12-14

Delivered: writeFence.js (AsyncLocalStorage+TEMP triggers on mutations of existing main tables other than job_locks), owner/generation/expiry/monotonic validity check. The scheduler renews from execution and backoff onward, does not revive an expired lease, refuses retries/success after loss; release conditioned on generation. Migration014 adds an SEC quota shared per database, 150ms authorizations without future credits/reservations; the adapter injects db into the client, unavailable storage closes departures. SIGSTOP/SIGCONT with realexpiry and successor refuses the oldwriter; 4-process quota tested with a controlled clock. Tests54 five scenarios×10repetitions=50/50; tests55 five fence/clock/quota/backoff checks. Finalverify416/23/0,syntax193/lint/contracts/build/smoke. Migration rollbackfixtures reindexed after firstfull5failures. No newpackage/live/userdatabase migrated. Backupbeforemigration014. Limits: only known connections/schema and scopedhandlers are protected; vaultfiles/remoteeffects/SECclientswithoutquotaDb/cross-database/IP remain outside the guarantee, hence single-instanceproduction recommended. See docs/SCHEDULER-FENCING-AND-QUOTA.md.
