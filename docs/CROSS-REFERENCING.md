# Sources side by side — timeline and co-occurrences

`src/engine/crossref.js`, `/cross-ref` and `/cross-ref/:ticker`, dedicated section in
the company brief. `GET /api/v1/cross-ref/:ticker?days=90&as_of=YYYY-MM-DD`; MCP tool
`cross_reference_sources`, `read:data` scope.

## Rules

- Exact symbol, no fuzzy name matching.
- SEC filings: availability by filing date, not by transaction date alone.
- Politics: only human-reviewed imported transactions with a verified
  ticker. The HATVP assets/interests catalogue produces no stock market link.
- News: symbol in the `tickers_json` JSON array, not a substring
  found in the text. Malformed JSON is ignored.
- Exclusion of seed data and data with uncertain legacy provenance.
- Maximum 100 rows per family and an explicit truncation indicator.
- Window 1–366 days, future dates rejected over HTTP.
- Event, filing/publication and collection dates are distinct.

The result contains a deterministic interpretation, not AI-generated:
`kind=descriptive_cooccurrence`, `predictive_score=null`, `causal_claim=false`,
`independent_sources_verified=false`. A number of families is not a measure
of reliability. Two filings may be about the same event, two articles may copy
the same news item. Amendments and co-filers are not consolidated.

## No disguised predictive validation

This module adds no weight to forecasts or strategies. It is not used
as a backtest dataset: filing dates at day granularity only, imports and
corrections known after the fact, no immutable bitemporal ledger.
`as_of` filters the dates of the documents, **not** the state of the database as historically known.
The experimental `evidence.js` ledger is not presented as certifying
these documents. The source links and retained fingerprints help review, but
prove neither their authenticity nor their independence.
