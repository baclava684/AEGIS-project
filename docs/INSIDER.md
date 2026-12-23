# Insider filings — V8 / 5.1 slice

## Delivered scope

- Migration `008_insider_transactions` applied automatically at startup.
- Free SEC EDGAR collection for watched stocks recognized in `company_tickers.json`.
- Extraction of recent Form 4 and 4/A lines: quantities, reported prices,
  owner, role, instrument, direct/indirect nature, link to the filing.
- `/insider` page, top navigation grouped into disclosure panels
  (native buttons, Tab/Enter/Space, Escape, closes when focus leaves).
- Public read API and MCP tool `list_insider_transactions` under `read:data`.
- No fictitious financial dataset added for this page.

## Configuration and automation

Enable live collection as described in `.env.example` (`ENABLE_LIVE_FETCH=true`) and
set `SEC_CONTACT_EMAIL` to a real contact address. No subscription
or paid key. Without this address, EDGAR requests are refused locally;
the failure is reported by the circuit breaker. Local mode only rereads SQLite.

The `ingest_insider` job runs at 06:30 in the scheduler's configured time zone
(default Europe/Paris), with the existing locking and recovery mechanisms.
The connector spaces EDGAR request starts by 150 ms within this process.
This does not coordinate several instances; the product targets one local instance.
The SEC network is not reachable from this session's execution
environment: tests on simulated responses and native transport to a local server,
no live SEC certification.

## Data contract

- `transaction_date` = reported date of the transaction; `filing_date` = date of the filing;
  `created_at` = first local insertion, UTC. Do not confuse these events.
- No unknown price replaced with zero. `total_value` is a calculation of quantity × reported
  price, not a market price estimate. The currency is not attested by the connector and the interface assigns no
  currency to amounts. No automatic conversion.
- Identity: accession + filer CIK + XML line type/index. Two identical
  lines in the same filing remain distinct; a NULL value does not break
  idempotence. A filing with several filers produces one line per filer.
  These lines must not be added up as independent transactions.
- `is_10b5_plan` is nullable: `aff10b5One` absent = unknown. The
  `exclude_10b5=true` filter keeps only lines explicitly marked `0`.
- Derivatives are distinguished from non-derivatives. No buy/sell aggregate or predictive
  score is computed; mixing options, shares and co-filers would be misleading.

## API

`GET /api/v1/insider` → `{data, meta:{total,limit,offset}}`.
Filters: `ticker` (normalised to uppercase), `owner_cik`, `transaction_code`,
`from_date`, `to_date`, `min_value`, `exclude_10b5`, `limit` (1–200), `offset` (≥0).
Invalid calendar dates and pagination: 400. The total counts reported lines,
not a number of distinct economic transactions.

`GET /api/v1/insider/ticker/:ticker` → `{data,ticker}` and
`GET /api/v1/insider/owner/:cik` → `{data,owner_cik}`; maximum `limit` 200.
The interface paginates by 50 lines and the API also exposes offset/limit.
The `/insider/:ticker` route opens the filtered view directly.

## Explicit limits

- At most five recent filings per stock per pass; no historical backfill.
- 4/A stored separately: no cancellation/replacement reconciliation yet.
- XML extraction deliberately limited to the usual SEC tags without namespace;
  DTDs and external entities rejected; not a general-purpose XML parser.
- No interpretation of footnotes, price ranges or unusual currencies.
- No retention of the raw XML and no cryptographic proof of the filing.
- `filing_date` is not the precise EDGAR publication/acceptance time; that
  time is not yet retained. `created_at` is not refreshed on each reread.
- A cancellable overall budget now bounds each collection (120 s by default,
  150 s cap under the 180 s scheduler timeout). Lines already acquired remain
  available; unprocessed stocks are reported. Rotation avoids
  always dropping the same last stocks; its priority is now
  persisted in SQLite (migration 010). This is not proof of completeness.
- Partial errors are reported in `sourcesIncomplete`; an absence
  of results never means an absence of insider activity across the whole market.
- No AMF/FR/EU coverage or insider alerts. Political disclosures and descriptive
  cross-referencing added in separately documented modules.
- Simulated DOM tests, Chromium/axe audit run for the new pages (see
  `docs/archive/V8-VERIFICATION.md`), no human screen reader test.


## SEC transport hardening — 2026-12-14

`src/ingestion/secClient.js` isolates each client's contact and cache, while
sharing the network start quota between clients in the same process. The CIK
cache expires after 24 h; a malformed or empty catalogue is never memorized.
Responses are read in chunks, with a stop at 5,000,000 bytes and cancellation
of the reader; the timeout includes the quota wait, the connection and the body.
The client refuses origins other than HTTPS www.sec.gov/data.sec.gov.

`INSIDER_FETCH_BUDGET_MS=120000` controls the total duration of a collection (maximum
150000). A partial expiry returns the lines already acquired and reports
`reason=budget_exhausted` in the `sourcesIncomplete` passed to the job. With no result,
the collection fails instead of claiming an absence of activity. An explicit
external cancellation rejects the whole result of that run.

The XML index is limited to ten candidates and the primary document has priority.
An inconsistent submissions schema is a visible error, not an empty list.
Details and tests: `docs/SEC-RESILIENCE.md` and `tests/43-sec-resilience.test.js`.

Resume after restart: `docs/SEC-CHECKPOINTS.md`, additive migration 010 and tests 44.


## SEC metadata — 2026-12-14

Lines now have form_type, accepted_at and retrieved_at (011), null if unknown. Only null fields are enriched, without overwriting amounts. accepted_at comes from SEC submissions; retrieved_at from the collector's clock after XML retrieval. Neither is proof of instant publication nor 4/A consolidation. Details: docs/SEC-METADATA.md.


## SEC ledger — 2026-12-14

Ledger 012 now keeps filing observations independently of transaction lines, including no_usable_rows and failures. The job handler persists them atomically with the transactions. A no_usable_rows state is never proof of an absence of activity. No previously seen filing is skipped. See docs/SEC-OBSERVATIONS.md for semantics and limits.


## SEC diagnostics — 2026-12-14

Consult the ledger via GET /api/v1/admin/insider/observations, admin:jobs required. Counters and filters apply to a window of 5000 observations; check coverage.history_truncated and next_before_id. This is not a measure of exhaustiveness. Documentation: docs/SEC-DIAGNOSTICS.md. No UI panel added.

## Additional Form 4 fields (migration 023, 2026-12-16)

Code-level comparison with **edgartools** (MIT, commit `76533a3`, `edgar/ownership/table_containers.py`:
`NonDerivativeTable.extract_transactions`, `DerivativeTable.extract_transactions`; `edgar/ownership/core.py`:
`get_footnotes`). No code copied: the fields of the SEC ownership X0508 schema were added to the existing parser.

| Field | XML element | Why |
| --- | --- | --- |
| `acquired_disposed` (A/D) | `transactionAcquiredDisposedCode` | The reported direction; the transaction code alone does not give it for codes M, A, F, G, J… |
| `security_title` | `securityTitle` | Distinguishes share classes (class A, B…) and derivative instruments |
| `transaction_timeliness` (E/L) | `transactionTimeliness` | Late filing as indicated by the filer |
| `deemed_execution_date` | `deemedExecutionDate` | Deemed execution date, distinct from the transaction date |
| `equity_swap_involved` | `equitySwapInvolved` | Transaction carried out through a swap |
| `nature_of_ownership` | `natureOfOwnership` | For indirect holdings: trust, spouse, company… |
| `conversion_or_exercise_price`, `exercise_date`, `expiration_date`, `underlying_security_title`, `underlying_shares` | derivative table elements | Characteristics of the option or right |
| `footnotes_json` | `footnoteId` + `<footnotes>` | Footnote text and **the fields they apply to** (e.g. weighted average price of a range). edgartools attaches footnotes to the transaction; here each footnote also keeps the list of fields that refer to it |

Rules: absent value or non-calendar date → `NULL` (never invented; an exercise date that is only a footnote stays
`NULL` with its footnote). Footnotes are kept as filed, never interpreted: a footnote mentioning a
10b5-1 plan does not fill `is_10b5_plan`, which remains the document's `aff10b5One` box. Lines already stored stay
`NULL`; re-ingesting the same filing fills unknown fields without overwriting a known value (an amendment
is a distinct 4/A form). Interface: direction (A/D), title, indirect holding, "Filed late (L)" and
expandable footnotes. Tests: `tests/38-insider.test.js` (synthetic fixture conforming to the schema, structure checked against a
real filing).
