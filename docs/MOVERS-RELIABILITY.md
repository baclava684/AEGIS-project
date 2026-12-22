# Local movers — provenance and robustness

14 December 2026.

## Actual changes

`src/engine/movers.js` now distinguishes `retrieved_at` (null while unknown),
`stored_at` (SQLite creation) and `updated_at` (local update). Neither of these last
two fields proves an external retrieval. The table therefore shows the
missing-data badge instead of a false collection date.

Empty sources are removed from the date selection and from current
observations, like the seed/unverified sources already excluded. A predecessor with
inadmissible provenance excludes the comparison; we do not silently skip
that predecessor to produce a change against another date.

Non-finite changes (arithmetic overflow) are excluded before ranking
and JSON serialization. The `coverage.excluded_by_reason` counter distinguishes:
invalid current close, invalid previous close, inadmissible previous
source and non-finite change. The reasons are exclusive; their sum equals
`coverage.excluded`. Observations already removed in SQL because of their source are
not in this counter: it is not a global measure of database quality.

Responses add `previous_close_attested` and `comparison_attested`: only
a pair whose two closes pass the existing validator is declared
attested. `close_attested` keeps its meaning of current close only.
An attestation remains declarative, not a cryptographic or independent proof.

The internal function requires an integer limit 1–100 and a two-letter uppercase
country (or null). HTTP keeps its existing limit cap and refuses invalid
country formats; a two-letter code is not a full check
against the ISO register. The form omits an empty country and normalises input to uppercase.

## Interface

`src/web/appClient.js` still allows refreshing without a country. The field is limited
to two letters and its pattern accepts lowercase input before normalisation.
`src/web/appHtml.js` gives table links a contrasting text color
and an explicit underline. This fix comes from an axe failure actually
observed on the links of a populated movers table, in dark theme.

OpenAPI documents the country, the time fields, the separate attestations and the
exclusion reasons. No migration, new route, key or runtime dependency.

## Tests actually run

- Suite 40: three additional tests, unknown retrieval vs storage,
  current-only attestation then attested pair, bounds and country, numeric
  overflow, empty source and predecessor not bypassed.
- Suite 42: HTTP 400 on an invalid country or an explicitly passed empty one.
- Final `npm run verify:all`: **377 tests / 23 suites / 0 failed**, syntax 178 JS,
  lint/contracts/build/smoke passed.
- Chromium 158/axe: four combinations 1440/390 px × light/dark, with a
  ranking populated with synthetic prices, display of the missing badge, JSON
  consistency and form refresh without a country (HTTP 200). No axe
  issue detected, no horizontal overflow and no JavaScript error.
  Evidence: `docs/verification/movers-provenance-browser.json`.
- Contracts, whitespace and OpenAPI checked after writing.

A first light-theme check had been launched before the text color had
stabilised: the wait for the theme was made explicit. The real contrast defect of
dark-theme links was then reproduced and fixed, without ignoring any axe rule.

## Unchanged limits

Local SQLite universe, not an exhaustive or real-time league table. The selection still loads
the observations of the local universe to rank them; the number of rows
returned does not bound the SQL cost on a very large database. No
production benchmark claimed.

Changes remain raw, not adjusted for splits/dividends, against the
previous available observation and not necessarily the previous trading session.
No exhaustive exchange calendar or automatic freshness filter added.
Volumes are share counts, not amounts comparable across currencies.
No real network validation, backtest or financial advice in this slice.

Prior research: review of the quotes_daily schema, the hasVerifiedClose validator,
the predecessor queries, tests 40 and the existing routes/form.
The test prices and attestations are synthetic fixtures only.
