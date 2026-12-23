# Roadmap after V8 integration

Date: 2026-12-14. This roadmap separates completed work from the remaining
ambitions; it does not reset the Info Trading scope to a definition that is still unknown.
The user chose: all workflows, US + FR/EU, $0, local, quality before speed.

## Completed and verified on controlled data

Grouped navigation, SEC insider data and pagination, political disclosures (HATVP
catalogue / manual US import), local market movers, cross-referenced timeline, administrator
lab, API/MCP, tests and documentation. 356 passing tests; Chromium/axe audit across 20
combinations. See `IMPLEMENTATION_STATUS.md` for the exact scope.

## Priority 1 — Source reliability and usage rights

- Validate SEC data for real, then consolidate 4/A, acceptance time and history. The global
  cancellation budget is now implemented, without multi-process coordination. No score before these limits are fixed.
- Decide whether to activate the HATVP catalogue and how long to retain it; minimise personal data
  and check withdrawals. Do not equate interests with trading.
- Obtain an analysis of the House/Senate terms before automating PDF/OCR.
  Manual import remains usable but does not replace an exhaustive feed.
- Integrate AMF/FR/EU insider disclosures with verifiable identifiers.

## Priority 2 — Coverage measurement and correct analytics

- Explicitly versioned market universe if a global screener is required.
- Corporate actions, adjustments and precise trading sessions for the movers.
- Bitemporal ledger of documents and raw provenance if historical research use is intended: the current date fields are not enough to certify point-in-time.
- Independent identity/source consolidation before any combined alert.
- Experimental models are never promoted merely to enrich the UI.

## Priority 3 — Real-world experience and operations

- Test the legally obtained populated states, a human screen reader, Safari and Firefox.
- Load tests on realistic volumes, pagination/caches, and backup/restore.
- Retention governance, external security review and documented local deployment.
- Assess enriching the strategy assistant only with evidence,
  statistical results and explicit limits, never invented performance.

No paid subscription or heavy technology is added without justification and
agreement if the budget or sensitive data are involved.


## SEC continuation — 2026-12-14

SEC transport and budget strengthened and verified, 356 passing tests. Next SEC priorities: authorized live control, per-filing checkpoint (persistent priority now delivered), exact acceptance time, history and amendment consolidation; do not confuse network resilience with financial completeness.


## Persistent SEC resumption — 2026-12-14

Persistent SEC rotation priority delivered and tested (010, follow-up 44). The next ledger to design concerns the filings and timestamps themselves, not another version of the cursor. Live network, AMF/FR-EU, political uses and the global screener remain open.


## SEC metadata — 2026-12-14

Per-transaction temporal metadata delivered (011). Next priority: an independent ledger per accession, download/parsing statuses and versioning of corrections; only then business consolidation of amendments and point-in-time protocols. Neither accepted_at nor retrieved_at alone is enough to validate a backtest.


## SEC ledger — 2026-12-14

Standalone observation ledger delivered (012), with per-pass states and retention of attempts. Next priority on the ingestion side: a durable journal before the request and a crash-recovery protocol; define retention/capacity. History, 4/A reconciliation and point-in-time validation remain distinct, as do live validation and FR/EU internationalisation.


## SEC diagnostics — 2026-12-14

SEC admin API diagnostics delivered: states, filters, pagination and an explicit summary per window. For a future UI, keep the truncation, cursors and warnings, and do not present these counters as market coverage. A durable journal before the request and retention/capacity remain the unresolved reliability priorities.


## Provenance of cross-checks — 2026-12-14

Cross-check provenance corrected and verified (374 tests, targeted Chromium/axe 4/4). Separate future priority: a temporal journal of news observations and point-in-time data; no causal scoring or alerts based on current co-occurrences alone.


## Movers reliability — 2026-12-14

Local movers reliability and table contrast delivered (377/0 and targeted Chromium 4/4). Do not widen the promise to the whole market: define the authorized source, adjustments, calendar and freshness before extending. Large-universe performance and the durable SEC journal remain open.


## SEC diagnostic interface — 2026-12-14

SEC admin diagnostics panel delivered. Do not list it as missing any more; the next distinct tasks are the pre-request journal, the crash-recovery protocol, retention and authorized network validation. Human/multi-browser accessibility improvements and control of read concurrency remain to be verified.


## Common provenance policy — 2026-12-14

Unified marker policy delivered and regressions covered. Data quality is not reduced to the source label: provider authentication, coverage and point-in-time still need to be verified. docs/READINESS.md now clearly separates delivered/verified/still missing.


## Durable SEC queue — 2026-12-14

Journal of known filings before XML retrieval delivered by 013, with bounded resumption and verified joint acknowledgement. Next priority: handling of needs_review, retention and capacity; not another reimplementation of the same journal. Full history, live sources and FR/EU remain open.


## Administrative review of the SEC queue — 2026-12-14

Controlled review of needs_review and the queue UI delivered. Next operational reliability step: retention/capacity with an explicit policy and simulations before deletion, then leases if multi-process operation is required. Do not confuse putting on hold with download/financial validation.


## Retention diagnostics — 2026-12-14

Retention/capacity diagnostics delivered; do not list it as missing. Before any purge: decisions on duration/purpose/licence, a verified backup and a simulation of the effects on resumption/audit. No automatic deletion by default. Leases/history/live remain separate workstreams.


## Lease handling on resumption — 2026-12-14

Secure scheduler resumption: recoverInterruptedJobs decides under BEGIN IMMEDIATE and no longer removes a future or unreadable lease; deferred_count makes refusals visible. A missing or expired lease allows the recovered classification, with rollback on error. Three tests in suite 52 (two of them use separate SQLite connections, not two OS processes) and fixture 06 corrected to a real expiry. Latest verify:all: 403 tests / 23 suites / 0 failures; syntax 188 / lint / contracts / build / smoke. No schema, live or user database modified. No multi-worker or exactly-once guarantee: fencing, clock and external effects remain open; single-instance deployment recommended. After a crash with a future lease, plan a new resumption after expiry if the scheduler is disabled. Report: docs/SCHEDULER-RECOVERY-SAFETY.md.


## Scheduler lock cycle — 2026-12-14

Acquisition aligned with resumption: an unreadable expiry is blocked, not treated as abandonment. Failure of the initial job_runs INSERT: release of the lease held by our owner and no handler started. tests 53 adds three tests (invalid/expired, registry refused then successful retry, former owner does not delete its successor). verify:all: 406 tests / 23 suites / 0 failures; syntax 189 / lint / contracts / build / smoke. No schema, live or user database modified. Report docs/SCHEDULER-RECOVERY-SAFETY.md completed. A crash between acquisition and registration, or an unavailable database, can leave a lease in place until it expires; fencing/multi-process operation not certified, single-instance deployment recommended.


## Cross-OS-process verification — 2026-12-14

Targeted OS-process tests and the exactly-once proof protocol documented. Next multi-worker requirement: generation/fencing design and per-effect idempotence with explicit transaction boundaries, not simply more lock tests. Single-instance deployment remains the default.


## SQLite fencing and shared SEC quota — 2026-12-14

Delivered: writeFence.js (AsyncLocalStorage + TEMP triggers on mutations of the existing main tables, outside job_locks), owner/generation/expiry/monotonic-validity checks. The scheduler renews on execution and backoff, does not revive an expired lease, refuses retries/successes after loss; release is conditioned on the generation. Migration 014 adds a shared per-database SEC quota, authorizations 150 ms without credits or future reservations; the adapter injects the db into the client, and unavailable storage closes departures. SIGSTOP/SIGCONT with real expiry, and a successor refuses the former writer; 4-process quota tested under a controlled clock. Tests 54: 5 scenarios × 10 repetitions = 50/50; tests 55: 5 checks on fencing/clock/quota/backoff. Final verify: 416 / 23 / 0, syntax 193 / lint / contracts / build / smoke. Migration rollback fixtures re-indexed after the first full five failures. No new package; no live or user database migrated. Backup before migration 014. Limits: only known connections/schema and scoped handlers are protected; vault files, remote effects, SEC clients without the DB quota, and cross-database and IP-related aspects remain outside the guarantee, so single-instance production is recommended. See docs/SCHEDULER-FENCING-AND-QUOTA.md.
