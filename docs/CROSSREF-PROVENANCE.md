# Cross-references — time provenance and reliable limits

14 December 2026.

## Fixes made

`src/engine/crossref.js` was still using the SQLite insertion as the SEC retrieval,
although metadata 011 was available. Cross-references now pass on:

- `retrieved_at`: known XML retrieval for SEC, otherwise null;
- `stored_at`: local insertion, separate from retrieval;
- `accepted_at` and `form_type`: known SEC metadata, otherwise null;
- `retrieval_basis`: `xml_retrieved_at`, `disclosure_retrieved_at` or `unknown`.

For news, `news.created` does not prove an external retrieval: it is
exposed as `stored_at` and `retrieved_at` stays null. Political disclosures
keep their existing retrieval timestamp, with separate storage.

The filing day remains the SEC filtering basis. The UTC-normalised acceptance does not
replace that day: an acceptance can fall on the following UTC day. No
amendment relationship or instant public availability is inferred.

Another anomaly was fixed: demo/unverified SEC sources
were excluded in JavaScript after the SQL LIMIT. They could therefore hide
admissible rows and distort truncation. The exclusion now happens in
the query, before LIMIT. Empty sources are also removed for SEC/news.

The cross-reference function now validates its internal `limit` parameter: integer
1–100. A negative value can no longer turn LIMIT into an unbounded read.
This internal limit does not become a new public HTTP parameter.

## Contracts and interface

HTTP reads, MCP reads and company brief intelligence share this function.
OpenAPI specifies the fields and the time semantics. The existing interface shows
its missing-data badge when retrieval is unknown; no artificial
date is added to fill the table.

This change can therefore replace a previously displayed date with "Missing
data". It is a provenance fix, not a data loss: the insertion
date remains accessible in the JSON `stored_at`.

## Checks run

- Suite 41: three tests added for retrieval/storage separation, 4/A,
  UTC acceptance, old null rows, exclusion before LIMIT/truncation,
  strict limit and unknown news retrieval.
- Suite 38: HTTP cross-reference assertions on metadata coming from persistence.
- `npm run verify:all`: **374 tests / 23 suites / 0 failed**, syntax 178 JS,
  lint, contracts, build and HTTP smoke passed.
- Chromium 158 and axe: four combinations (1440/390 px × light/dark), two
  synthetic transactions including one without a known retrieval, display of the
  badge and JSON consistency, zero JS error, axe violation detected or overflow.
  Evidence: `docs/verification/crossref-dates-browser.json`.
- Documentation contracts, diff whitespace and OpenAPI validated after writing.

The first browser check was corrected to account for the text displayed
in uppercase by CSS and for the real theme key; no business code or safeguard
was relaxed to obtain a green result.

## Limits

These timelines remain documentary, not point-in-time. `as_of` filters the dates
of the documents in the data available today, not the state actually known
on that date. Do not use in a backtest. No predictive score or causality.

Unknown metadata is not reconstructed, news does not acquire
a retrieval history in this slice. No 4/A consolidation,
no real SEC network check and no validation of independent sources.
The targeted browser tests do not replace a human or multi-browser audit.

Prior research: review of schemas 008–012, the parser, the HTTP/MCP reads,
date rendering and truncation scenarios. No external access needed
to reproduce these inconsistencies, no live service enabled.
