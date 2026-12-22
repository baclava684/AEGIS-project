# SEC — queue consultation and resumption after administrative review

December 14, 2026. Addendum to durable queue 013, without a new migration.

## Delivered features

The administration contains a **Durable SEC queue — failure review** section:

- reading of the `pending` and `needs_review` states, symbol and state filter;
- pages of 25 rows, older/newer windows;
- cumulative attempts, failures of the cycle, last intent, error and watchlist presence;
- review form with a closed list of reasons, mandatory confirmation and the option to cancel;
- audited requeue, with no immediate download or financial correction.

The form does not claim that a human review was done automatically.
The administrator must actually check the document/error before confirming.
The cycle failure counter returns to zero; cumulative attempts and the first
enqueue date are kept. The last active intent is cleared to prevent an old result
from acknowledging a resumption authorized in the meantime.
Its previous values and the error are kept in the review audit.

## Server contract

`src/ingestion/secQueueAdmin.js` and routes of `src/server.js`:

- `GET /api/v1/admin/insider/queue`: read bounded to 1000 entries + one detection
  entry, then filters; output limit 1–100, offset 0–1000 and exclusive `before_id` cursor.
- `POST /api/v1/admin/insider/queue/retry`: requeue of a single entry.

Both routes require `admin:jobs`, even in demo mode. Write sessions also require
the existing anti-CSRF header. Shared administrative limit unchanged.

The POST requires CIK/accession, `expected_last_attempt_id`, `expected_failure_count`,
`confirm:true` and one reason among: `source_recovered`, `parser_updated`,
`manual_review_completed`. No free note or client-supplied actor.
The actor comes from server authentication.

The filing must still be `needs_review`, in the watchlist and at the observed
version. Otherwise: 409; filing absent: 404; invalid confirmation/format: 400.
The modification and the `sec_queue_retry` audit share a SAVEPOINT. Unlike the
best-effort audit of some other existing operations, **an audit failure cancels
this requeue**. Storage details are not exposed over HTTP.

No entry is deleted; no transaction or financial observation is modified.
Repeating an already accepted request produces a conflict, not a second audit or a
second requeue. The response includes `download_started:false`.
The next normal pass of the collector will be able to resume the work under its quotas.

## Reading and concurrency

The counters only cover the window traversed. A window with no result can still
have an older cursor; the interface allows continuing. No total of the whole
queue or claim of market coverage.

The windows are not snapshots: the collector can acknowledge entries or change
their state between reads. The read cursor is not a version token; the action
uses the attempt and failure count received. The interface reloads after a
conflict and does not display a fictitious success.

The observations panel and the queue panel remain distinct: the first explains
passes, the second the work currently kept.

## HTTP fix revealed by the tests

The shared JSON reader cut the socket as soon as the limit was exceeded, before
the 413 could be transmitted. It also counted characters rather than bytes and
decoded chunks separately, which could corrupt a split UTF-8 character.

The reader now keeps buffers within the limit, counts bytes, decodes after
assembly, and returns the 413 with an explicit connection close.
After the limit is exceeded, none of the rest of the body is kept. The specific
review limit is 4096 bytes; the existing general ceiling is unchanged for the
other routes. No promise of universal resistance to denial of service or stricter
timeout is added here.

## Checks performed

`tests/50-sec-queue-admin.test.js` adds **six tests**:

1. conditional modification, exact audit, attempts kept and no financial
   modification; repeat in conflict;
2. audit unavailable and rollback of a calling transaction: initial state kept;
3. invalid confirmation, stale version, absent or out-of-watchlist filing refused;
4. 1001 synthetic entries, empty filter but older window available, strict pagination;
5. real HTTP: 401/403, protected demo, session/anti-CSRF, 413 in bytes including
   multibyte text, UTF-8 character split between two network sends and conflict after resumption;
6. masked HTTP 500 audit failure and no partial modification.

SPA harness 12 also checks the loading of the empty queue. The optional check
`tests/browser/sec-queue-review.cjs` covers keyboard open/cancel, required
confirmation, real resumption of a fixture with audit, no download and a simulated
conflict without false success. Detailed workflows exercised on light desktop;
populated rendering/axe on the four 1440/390 px × light/dark combinations: zero JS
errors, detected axe violations or horizontal overflow.

Evidence: `docs/verification/sec-queue-review-browser.json`. The accounts and
filings used are exclusively synthetic, on an isolated instance without
live/scheduler. No active user queue entry was requeued.

Last `npm run verify:all`: **395 tests / 23 suites / 0 failed**, syntax on 184 JS,
lint, contracts, build and HTTP smoke passed. OpenAPI 3.1: **53 paths validated**.
The first oversized body test actually failed with a cut connection; the reader
was fixed rather than relaxing the expected 413 assertion.

## Operation and limits

No additional migration, key or runtime dependency. Migration 013 must of course
be applied on the database serving this version. Existing admin authentication; no
button bypasses quotas or enables a disabled source.

The review is not proof of financial validity. No parser self-correction, external
check of documents or certification of the source. The tool creates no
inter-process lease; keep the existing job lock. Live network, complete history,
retention/capacity policy and human audits remain open.

Prior research: examination of queue 013, the existing audit, admin checks,
anti-CSRF, JSON limits and pagination convention before implementation. Choice of
a review SAVEPOINT with strict audit, without changing the global audit behavior.
