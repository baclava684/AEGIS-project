# Political disclosures: scope, use and operation

## What works

Migration 009, transactional storage, paginated search, filters by country/nature/stock/
name/person, `/politique` page, person views and links to cross-referencing.
Collector for the **HATVP document catalogue**, protected and audited human US import,
`ingest_political` job on Mondays at 06:40 in the configured time zone.

HATVP publishes declarations of interests and assets. We derive from them no
purchases, sales, transaction dates, amounts or ticker matches.
The documents stay `record_kind=document`, with the transaction fields null.
The catalogue is normalised according to the columns actually consulted on 14/12/2026:
`prenom`, `nom`, `qualite`, `type_document`, `date_publication`, `date_depot`,
`nom_fichier`, `url_dossier`, etc. Unpublished records are excluded.

## Sources consulted and decisions

- https://www.hatvp.fr/open-data/ : CSV catalogue and XML content, Licence Ouverte.
- https://www.hatvp.fr/livraison/opendata/liste.csv : header and first rows
  consulted; no full collection run or retained during this session.
- https://disclosures-clerk.house.gov/FinancialDisclosure : public documents and
  annual archives; transactions are in the reports, not in a JSON feed.
- https://efdsearch.senate.gov/search/home/ : prior agreement and explicit
  restrictions, notably on commercial use and solicitation.

**Decision: no eFD scraper that accepts terms on the user's behalf.**
No CAPTCHA circumvention and no PDF extraction wrongly presented as
reliable. The US importer only receives lines obtained through lawful access
and checked by a human. Financial/commercial use requires a legal
review by the operator; the attestation box does not authorize it.
This choice is not an implementation of the House/Senate PDF scraping originally
planned. That part is deferred and explicitly not delivered.

## HATVP configuration

```
ENABLE_LIVE_FETCH=true
ENABLE_POLITICAL_FETCH=true
```

The second setting is **disabled by default**, so that no collection of
named individuals starts without a choice by the operator. Body limited to 32 MB, network timeout,
no redirects, circuit breaker and generic logging of failures.
The job can also be started from the jobs console by an administrator.
A non-conforming response does not replace the existing valid catalogue.

A complete non-empty snapshot deactivates references that left the catalogue
(`is_current=0`) without deleting history. Public reads show
only current references. The history purge/retention policy
remains to be defined by the operator; no automatic destructive deletion.

## US import

`POST /api/v1/political/import`, `admin:jobs` scope, key or administrator session
with anti-CSRF. 1 to 200 lines, body limited to 256 KiB, validation before writing,
SQLite transaction and a `political_import` event in `audit_log` without a copy of the
personal content. `read:data` access is not sufficient.

Object sent: `{ "records": [ ... ] }`. The `/politique` form sends
this object through the existing Admin console session. For each line:

| Field | Rule |
|---|---|
| `source` | `house_clerk` or `senate_efd` |
| `source_id` | stable identifier of document **and line**, 150 characters maximum |
| `person_id`, `person_name`, `document_type` | required strings, taken from the document |
| `record_kind` | `document` or `transaction` |
| `source_url` | HTTPS, matching official host, without credentials |
| `reviewed`, `lawful_access_confirmed` | booleans explicitly true |
| `filing_date` | filing calendar date required |
| `publication_date` | publication date if known, otherwise null |
| `transaction_date`, `transaction_type`, `asset_name` | required for a transaction; type purchase/sale/exchange/other |
| `ticker`, `ticker_verified` | optional symbol; if provided, human confirmation required |
| `amount_min`, `amount_max` | independent numeric bounds, possibly null, never an invented midpoint |
| `currency` | three-letter ISO code if known, otherwise null |

A document without transaction lines must have no ticker, amount or
transaction date. The platform does not certify the human review:
`verification_status=human_reviewed`, never `verified_by_platform`.
Future filings and publications are rejected. SHA-256 fingerprint of the normalised
line to identify the imported provenance, not proof of its authenticity.

## API and limits

- `GET /api/v1/political` → `{data,meta,coverage}`; `limit` 1–200, `offset` ≥0,
  `country`, `kind`, `ticker`, `person_id`, `search`.
- `GET /api/v1/political/ticker/:ticker` and `/person/:person_id`, identical pagination.
- MCP tool `list_political_disclosures`, `read:data` scope, call audited.

US coverage limited to imports. No automatic PDF/OCR parsing, no annual House
inventory, no live US feed. No analysis of detailed assets or of the HATVP XML.
No promise that legal deadlines were met, nor of exhaustiveness. Identity of persons
based on source identifiers, no fuzzy merging by name.

## Owner and printed range (migration 024, 2026-12-16)

Comparison with `LuxAlgo/market-trackers` (MIT, commit `1ecfcca`, `packages/core/src/schema/congress-trade.ts`) and
`DMulajkar/Quantgress` (MIT, commit `49f7b13`, `schema.py : parse_amount`):

- `owner_type` (`self`, `spouse`, `joint`, `dependent`): distinguishes the official, their spouse, joint ownership and a
  dependent (V7 §5.2 requirement). Not provided = `NULL` (unknown), never assumed to be the official.
- `amount_range_text`: the range exactly as printed. `parseDisclosedRange` (reimplementation of the idea
  of `parse_amount`) derives the bounds from it; an open range ("Over $50,000,000", "$50,000,001 + ") keeps a
  `NULL` upper bound. Never a midpoint or exact amount. If bounds are also entered, they must
  match the text, otherwise the import is refused.
- A document (assets, interests) can carry neither a transaction owner nor a range.
- Interface: "Printed: …", "no upper bound", owner badge.
Tests: `tests/39-political.test.js`.
