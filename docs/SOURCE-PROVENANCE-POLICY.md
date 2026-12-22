# Intelligence — common source provenance policy

December 14, 2026. Node executed: v22.22.3.

## Reproduced defect

Movers and cross-references rejected the seed/unverified prefixes, but not all
demo markers recognized elsewhere by `isDemoSource`. Labels
such as `vendor/demo/feed` or `fixture démonstration` could therefore enter these
reads. In addition, attestation classification rejected only the
`unverified:legacy` subtype, not all unverified prefixes.

## Fix

- `src/engine/marketQuotes.js`: markers evaluated without surrounding spaces,
  recognition of French/English demo labels and rejection of any
  `unverified:` prefix in `isUntrustedSource`.
- `src/engine/sourcePolicy.js`: common rule `isEligibleIntelligenceSource`:
  a non-empty string not marked fictitious/unverified. The same function is installed
  as `aegis_source_eligible` on the SQLite connection in use.
- `src/engine/movers.js`: common rule for the selected date, current observation
  and predecessor. A rejected predecessor is not skipped to compute another pair.
- `src/engine/crossref.js`: common rule for SEC transactions and news,
  **before LIMIT**, to preserve eligible results and the truncation state.

The demo rule keeps the delimited demo markers already recognized;
it does not reject `demographics:research` or `vendor:democracy` merely because
of their first letters. Prefixes and markers are case-insensitive.

The `coverage.source_policy` field states the policy applied in both
responses. Warnings indicate that a source without an exclusion marker
is **not** automatically certified or independently validated.

## SQLite and security

Registered only once per connection object, tracked by WeakSet. No
additional schema, data file, index, migration, key or dependency.
Registration also works on a connection opened read-only.

The SQLite function is deterministic and `directOnly`: it cannot be
invoked indirectly by a view or a trigger. Its name is constant, the values
are SQL arguments, never an interpolation of provenance into a query.
No network call or file access in the callback.

The files remain readable by SQLite tools without this function: no
persisted view or constraint references it. A consumer that copies the
new SQL queries outside these functions will have to install the policy itself.

## Effect on existing attestations

`hasVerifiedClose` reuses `isUntrustedSource`: a provenance of `unverified:manual`,
or one surrounded by spaces, can no longer be attested by the mere presence of metadata.
This may reduce the number of closes judged eligible in subsequent computations.
No stored result, amount, attestation or report is rewritten by this increment.
The safeguards on market, time zone and closing time are not relaxed.

## Tests executed

`tests/48-source-policy.test.js` adds five tests:

1. matrix of accepted/rejected values identical in JS and SQLite; double
   registration without error and refusal of invocation by a view;
2. demo/rejection helpers and attestation safeguards;
3. mover date selection and predecessor according to the same policy;
4. demo filings/news more recent than the eligible rows, with
   a one-row limit: results not masked and correct truncation;
5. new raw read-only connection, movers/crossref reads and unchanged schema
   version; SQL writes still refused.

`npm run verify:all`: **382 tests / 23 suites / 0 failed**, syntax 180 JS,
lint/contracts/build/smoke passed. The tests use fixtures only.
No new browser check is claimed: the interface structure is
unchanged; the previous UI evidence remains separate verification.

## Unmasked limitations

This policy detects **markers**, not the authenticity of data. A
mislabeled fictitious source can get through; a real provider carrying an excluded
marker may be conservatively rejected. No provider is certified by
this rule. The policy is not an allowlist or a license check.

The diagnostic ledger keeps the observations received and does not become a ledger
of certified data. Political disclosures are subject to their existing closed
model of sources and human review, not to a new certification.
No claim of live validation, full coverage or point-in-time validity.

## Prior research

Review of the uses of `isDemoSource`, `isUntrustedSource`, the close validator,
the MCP read-only connections and the SQL filters. Node SQLite documentation consulted:
https://nodejs.org/api/sqlite.html. The options actually used were
executed and tested under Node v22.22.3; no API of the newer asynchronous module
is used.
