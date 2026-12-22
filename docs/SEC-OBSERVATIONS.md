# SEC — independent ledger of filing observations

Delivery of December 14, 2026. Complements migrations 010 (traversal priority)
and 011 (transaction metadata), without changing their meaning.

## What is actually delivered

The additive migration `012_sec_filing_observations` adds a history per pass,
accession and CIK, independent of the number of transactions extracted. The ledger
keeps the filing metadata, the 4/4A type, the known dates, the XML provenance if
retrieved, the terminal state of the pass and a non-sensitive error code.

| State | Exact meaning | Row count |
|---|---|---|
| `discovered` | Metadata received, processing not attempted before interruption | null |
| `fetch_failed` | Index or XML not retrieved | null |
| `parse_failed` | XML retrieved, extraction rejected | null |
| `no_usable_rows` | Extraction completed with no usable row | 0 |
| `parsed` | Extraction that produced rows | number of extracted rows |

`no_usable_rows` does **not** mean "no financial activity": it can be a form
without a transaction, a missing identity or a parser limit. This result remains
degraded in the existing flow.

The row count represents the extraction of the pass, not the number of new
transactions inserted: a re-read filing can produce already stored rows.
Co-filers are still counted as in the current parser, without consolidation.

## Paths and flow

- `migrations/012_sec_filing_observations.{up,down}.sql`: table, constraints and index.
- `src/ingestion/insider.js`: UUID per pass, creation of observations as soon as
  the list of filings is received, explicit retrieval/extraction states.
- `src/ingestion/secObservations.js`: validation, SEC provenance tied to the CIK
  and accession, zoned timestamps, SQL parameters and insertion without rewriting.
- `src/ingestion/connectors.js`: carries observations on partial success
  **and total failure**, then persists transactions and observations under a SAVEPOINT.
- `src/scheduler/scheduler.js`: passes the observations to storage and reports
  their number in the details of the existing `ingest_insider` job.

The key `(attempt_id, accession_number, cik)` makes repeating the same result
idempotent. A new collection gets a new identifier and adds observations: the old
ones are not updated or hidden. Financial transactions remain deduplicated by
their existing identity.

The history is append-only along this application path, not tamper-proof: no
cryptographic mechanism or protection against an SQLite administrator is claimed.

## Consistency and errors

The SAVEPOINT protects the financial insertions/enrichments and the observations
together. An invalid observation or a financial write failure rolls back the whole
batch. The call remains compatible with an enclosing SQLite transaction.
The internal transaction write method is private to avoid accidental use that
would bypass this atomic path.

A budget interruption passes on the observations obtained: the interrupted filing
is failed, filings already discovered but not attempted stay `discovered`.
Even a total source failure can therefore leave a history **after persistence by
the job**, without being presented as a successful collection.

An explicit external cancellation rejects the adapter without publishing the
accumulated transactions or observations. Raw transport messages are not stored:
only `SEC_FETCH_FAILED`, `SEC_PARSE_FAILED` or `SEC_BUDGET_EXHAUSTED`.
The SEC contact and response bodies are not kept in this ledger.

## Local operation

The migration applies at the next startup of the new code, like the others.
Back up the database beforehand. No new key, permission, dependency, HTTP route,
MCP tool or interface. No migration on an active user database was performed for
these tests.

To examine a filing read-only on a local copy:

```sql
SELECT attempt_id, accession_number, cik, form_type, filing_date, accepted_at,
       observed_at, retrieved_at, status, error_code, row_count
FROM sec_filing_observations
WHERE accession_number = :accession_number
ORDER BY observed_at, attempt_id;
```

`observed_at` is the local discovery time, not an SEC publication. The acceptance
time still does not attest instantaneous public availability.

## Verification performed

`tests/46-sec-observations.test.js` contains seven tests:

1. mixed traversal with transaction, zero usable row, transport error and XML
   rejection; idempotent re-read of the same batch and new attempt recorded in history;
2. total failure propagated through the real job handler, with observations kept
   and degraded result;
3. joint rollback, financial error and calling transaction;
4. interrupted budget with discovered filings not attempted;
5. external cancellation without publication;
6. provenance/state validation and down/up migration preserving transactions;
7. closing then reopening an SQLite database on disk, content kept.

Rollback suites 01, 21, 44 and 45 keep their historical targets with one
additional level. Final `npm run verify:all`: **367 tests, 23 suites,
0 failed**, syntax on 176 JS files, lint, contracts, build and HTTP smoke passed.
`git diff --check` and documentation contracts checked after writing.
No live SEC collection or new browser verification is claimed.

## Limits and next step

- Observations are accumulated in memory then persisted by the job: an abrupt stop
  before this storage can lose them. This is not a durable journal written before
  each network request, nor a transactional resume queue.
- The 010 priority cursor is written separately. It never promises that the
  corresponding observations or transactions are already saved.
- Collection remains limited to the five recent filings per ticker; no historical
  pagination, raw XML retention or coverage guarantee.
- An error before the submissions list is received identifies no filing to record.
  The degraded state of the source remains the diagnostic for this case.
- No filing is skipped on the grounds that it appears in the ledger.
- Recording passes does not reconcile amendments with their originals and does not
  consolidate co-filers. No automatic financial correction.
- The table grows at each pass. No automatic deletion is added without a validated
  retention policy; plan for disk capacity and backups.
- A batch returned by an adapter called directly is not saved unless its caller
  goes through `persistInsider(items, { observations })`.

Design research: review of the adapter → circuit breaker → service → scheduler
paths and of the SQLite migrations/constraints; SEC submissions and SQLite UPSERT
reference documentation already consulted for the previous slices:
https://www.sec.gov/search-filings/edgar-application-programming-interfaces
and https://www.sqlite.org/lang_upsert.html.


## SEC diagnostics — 2026-12-14

The ledger can now be consulted through the admin API without opening SQLite: GET /api/v1/admin/insider/observations. Bounded read by windows, filters and local counters; details in docs/SEC-DIAGNOSTICS.md. This addendum does not resolve the possible loss before a batch is persisted, or retention. Last full chain: 371 tests green.


## Update — durable queue 013

Known work is now saved before archive/XML retrieval and resumed after a crash (SIGKILL tested). Observations are still published with the transactions when the batch is stored. The panel still shows the observations, not the pending/needs_review queue. See `docs/SEC-DURABLE-QUEUE.md` for the exact guarantee and limits.
