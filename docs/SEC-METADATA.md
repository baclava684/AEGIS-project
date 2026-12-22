# SEC — temporal metadata of transactions

December 14, 2026 · slice delivered after the persistent resumption of priority.

## Actual changes

Additive migration `011_insider_filing_metadata`: three nullable columns on
`insider_transactions`, with no backfill from the old dates:

| Field | Meaning | Origin |
|---|---|---|
| `transaction_date` (existing) | Declared transaction day | ownership XML |
| `filing_date` (existing) | Declared filing day | submissions JSON |
| `form_type` | `4` or `4/A`, otherwise null | submissions JSON |
| `accepted_at` | Supplied acceptance, normalized to UTC | `acceptanceDateTime` from submissions |
| `retrieved_at` | Local time the XML was retrieved, in UTC | Collector clock |
| `created_at` (existing) | SQLite insertion | Local database |

`accepted_at` is **not** proof of instantaneous public availability. These fields
do not make a point-in-time backtest valid. `retrieved_at` is the retrieval
completion time recorded by the adapter before extraction, not the SEC
publication date and not a certified independent clock.

`src/ingestion/secMetadata.js` validates calendar dates and requires an explicit
time zone for any timestamp present. No implicit machine time zone is applied.
A missing optional column gives null; if present, its length must be aligned with
the other SEC columns. A malformed value makes reading the ticker's metadata
fail, without being turned into an absence of activity.

`insider.js` passes the metadata to each extracted row. `connectors.js` stores it
with bound queries. An already stored row can be enriched only in its metadata
fields that are still null: never its amounts, its transaction code or already
known metadata. An enrichment counts as one modified row in the existing counter;
an identical repeat counts zero. The first known retrieval is therefore preserved.

Existing API responses, as well as MCP reads of complete rows, can expose these
new fields. OpenAPI describes the fields and their nullability; there is no
additional route, permission, scheduler task or interface.

## Verification actually performed

- `tests/45-sec-metadata.test.js`: four tests covering time zones and invalid
  dates, column alignment, missing fields, propagation through the real adapter
  with a simulated network, and the up/down migration without losing rows.
- Suite 38 extended: idempotent insertion/enrichment/re-read, preservation of
  amounts and of the first acceptance, assertions on the HTTP fields.
- Rollback scenarios of suites 01, 21 and 44 adapted to the new migration, while
  keeping their historical targets.
- `npm run verify:all`: **360 tests passed / 0 failed**, syntax on 174 JS files,
  lint, contracts, build and HTTP smoke passed. Synthetic fixtures only.
- No live SEC test or new browser check is claimed.

## Operation and limits

The migration will be run at the next startup of the new code on the targeted
database. Back up before updating, as described in the runbook. No new key or
permission; no migration was run here on an active user database.

Old rows stay null until a new retrieval encounters them. Collection remains
limited to the five recent filings of the existing traversal.
No automatic history reconstruction, XML archive, correction log or link between
a `4/A` and the original filing is added. If an already known metadata value
changes at the source, it is not overwritten: a reconciliation policy and a
version log are still needed.

**No independent filing ledger in this slice.** A form with no usable transaction
row gets no row in this table. A table per accession with retrieval and parsing
states, error retention and correction handling is still required before claiming
complete coverage. The 010 cursor remains only a traversal priority.

## Prior research

Official documentation consulted before implementation:
https://www.sec.gov/search-filings/edgar-application-programming-interfaces

It describes the compact submissions JSON and its window of recent filings. This
documentation review validates neither an operational SEC contact nor live
collection by the application. The test date cases are fixtures, not real filings.


## SEC ledger — 2026-12-14

The independent ledger left open in this slice has since been added by 012: see docs/SEC-OBSERVATIONS.md. It keeps observations per pass, not a coverage guarantee or a durable pre-request journal. The transaction metadata from 011 remains unchanged. Last global verification: 367 tests green.
