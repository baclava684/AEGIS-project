# SEC — resilience hardening (December 14, 2026)

## Starting point and research

The first connector limited each request but not the work as a whole, loaded the
body before checking its size, and used a mutable global contact/cache. The
review of
https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data
confirms on 14/12/2026: declared User-Agent, SEC ceiling of 10 requests/s, need
for targeted downloads and existence of JSON indexes. Reading this page is not a
live test of the collector, and adds no data source.

## Changes made

- `secClient.js`: immutable clients per configuration, contact not disclosed in
  errors, only allowed SEC HTTPS hosts, redirects refused.
- Common 150 ms spacing between request starts within the process, cancellable wait.
- Per-request timeout including the quota wait, fetch and body read.
- Chunked reading limited to 5,000,000 bytes, with the Content-Length header
  checked as well. Reader stopped and cancelled as soon as the limit or timeout is exceeded.
- External cancellation propagated to requests and to the reader, generic errors.
- Separate CIK catalog per client, 24 h TTL, atomic replacement after validation.
- Validation of CIKs, accessions, dates and SEC metadata arrays. An inconsistent
  response = error, never an assumed absence of activity.
- Primary XML document given priority and at most ten candidates per index.
- Adapter budget `INSIDER_FETCH_BUDGET_MS`, default 120 s, ceiling 150 s, below
  the 180 s job timeout. Timer cleared at the end.
- Partially consumed budget: keep the completed rows, report every unprocessed
  ticker and `reason=budget_exhausted` to the scheduler.
- Failure with no result = source unavailable, not an empty success; explicit
  external cancellation = rejection of the entire run.
- Rotation between runs after an interruption so as not to starve the end of the
  list. The priority is now persisted in SQLite by migration 010;
  this is not a checkpoint of already collected filings. See `docs/SEC-CHECKPOINTS.md`.

The initial transport required no migration. Persistent resumption adds the 010
priority table, without modifying existing financial data, permissions or runtime
dependencies. UI and REST contracts unchanged.

## Checks actually performed

`tests/43-sec-resilience.test.js`: ten tests covering concurrent contacts, shared
quota, refused origins, prior cancellation, oversized body (declared or
observed), stalled stream, timeout, simulated transport ignoring the signal,
cache isolation, invalid catalog not cached, invalid metadata, primary XML,
partial retention under budget, external cancellation and anti-starvation rotation.

One test uses **native fetch against an ephemeral local HTTP server** that opens
a response without ending it: the timeout does close the connection.
This is not a test against SEC servers. The other responses are synthetic
fixtures, never presented as real transactions.

`npm run verify:all` after the changes: **352 tests passed, 0 failed**, syntax on
170 JS files, lint, contracts, build and smoke passed. No UI change: the browser
check of the previous slice is not claimed as re-run.

## Remaining limits

- No live SEC network validation or real contact configured during this session.
- The quota is shared within this process only; several instances would require
  coordination. Starts cancelled before sending can reserve a slot needlessly.
- A custom transport that entirely ignores AbortSignal can continue its internal
  work; the wait on the adapter side is bounded. Native fetch is cancelled.
- A synchronous JS parser cannot be preempted by a timer; the XML is bounded in
  size, but no strict per-worker CPU limit is implemented.
- Five recent filings per ticker, no historical backfill or 4/A consolidation.
- No exact acceptance time, raw XML archive or per-filing checkpoint. The traversal priority, however, is persistent.
- Partial completeness is available in the results/jobs, not in a new historical
  health badge or a certified measure of financial coverage.


## SEC metadata — 2026-12-14

Addendum 011: storage of the explicitly zoned SEC acceptance, the form type and the local retrieval on transactions. This fixes the loss of these fields but not the complete history or real network validation. See docs/SEC-METADATA.md (360 tests green in total).
