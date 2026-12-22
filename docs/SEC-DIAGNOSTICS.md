# SEC — bounded diagnostics API for the ledger

Delivery of December 14, 2026, after the 012 observation ledger.

## Use and scope

`GET /api/v1/admin/insider/observations` exposes a local read of the ledger.
Authentication by API key or session is mandatory, scope **admin:jobs**. Demo
mode does not bypass this protection. Responses have `Cache-Control: no-store`
and are subject to the existing shared administrative limit.

No network collection, financial write, new permission or additional migration.
The diagnostics now also have a panel in `/admin`; see
`docs/SEC-DIAGNOSTICS-UI.md`.

## Strict parameters

| Parameter | Rule |
|---|---|
| `limit` | Integer 1–200, default 50; exceeding it is refused, not silently truncated |
| `offset` | Integer 0–5000, default 0; pagination inside the window |
| `before_id` | Positive storage identifier, exclusive; navigation to an older window |
| `ticker` | Symbol of 1–24 characters, normalized to upper case |
| `accession_number` | Dashed SEC format `0000000000-00-000000` |
| `status` | discovered, fetch_failed, parse_failed, no_usable_rows or parsed |
| `from_date`, `to_date` | Inclusive ISO calendar dates of **local UTC discovery**, not of filing |

Unknown or repeated parameters are refused (400), as are impossible dates, an
inverted range, decimals, exponential notation or excessive pagination.
Authentication precedes validation: without access, even an invalid request
returns 401. A plain `read:data` reader gets 403.

Relative example, without a secret identifier:

```text
/api/v1/admin/insider/observations?status=fetch_failed&limit=50
```

## Bounded read: essential contract

`src/ingestion/secDiagnostics.js` performs **a single read**: the last 5000
observations stored before `before_id`, plus one detection row. The order is
`rowid DESC`, not the filing date or discovery time. The cursor uses the existing
SQLite integer key: no temporary sort and no historical COUNT.

The filters are then applied to this window. This bounds the number of rows loaded
to 5001, even if the history grows or a filter finds no row.
It is not a measure of production load, and the size of values in a manually
modified database is not certified by this row bound.

The response contains:

- `data`: at most 200 observations and their local storage `observation_id`;
- `pagination.total_in_window` and `has_more_in_window`: filtered results **within
  this window**, not in the whole history;
- `coverage.scanned`: number of observations examined before filters, at most 5000;
- `coverage.history_truncated`: an older part remains to be explored;
- `coverage.next_before_id`: cursor to continue, even if no result matches the
  filters of the current window;
- `summary`: observations, attempts and distinct filings (CIK/accession pair),
  with counters per status, only on the filtered results of the window;
- `filters`: normalized filters; `warnings`: explicit interpretation limits.

`complete_market_coverage` stays **false**, including for an empty database or a
non-truncated window. The end of the local history does not mean SEC has been
collected exhaustively. A filing observed three times counts as three
observations, but only one distinct filing; `parsed` does not count the new rows inserted.

## Traversing the history

1. Read the first window and paginate its results with `offset` if needed.
2. If `history_truncated` is true, resume with `before_id=next_before_id`, the
   same filters and `offset=0` to examine the previous window.
3. Continue until `history_truncated=false`.

A response with no filtered results can still supply `next_before_id`: continue
if the goal is to explore older observations. More recent insertions do not shift
the older windows traversed by this exclusive cursor.
However, several offset requests without an initial bound are not an atomic
snapshot: a new insertion can shift the first window.
For a traversal stable against insertions, set a `before_id` bound from the start
(most recent identifier received + 1, within the limit of safe integers).

The cursor is an internal navigation identifier, not a durable SEC identifier.
After a restore or a destructive migration, restart the read from the beginning.
No commitment to a multi-request snapshot or to retention after manual deletion is added.

## Checks performed

`tests/47-sec-diagnostics.test.js` adds four tests:

1. empty database, filters, discovery dates, pagination and the distinction
   between observations/attempts/distinct filings;
2. 5001 synthetic observations, truncated window, exclusive navigation after an
   insertion, SQLite plan using the integer key without a temporary sort;
3. refusal of invalid parameters and absence of side effects;
4. real HTTP server: 401, 403, admin access, session, no-store, validation and no
   modification of the ledger or transactions, even in demo mode.

The HTTP smoke also checks 401 then 200 with an empty ledger. Last run of
`npm run verify:all`: **371 tests, 23 suites, 0 failed**, syntax on 178 JS files,
lint, contracts, build and smoke passed. OpenAPI 3.1 validated with Swagger Parser:
**51 paths**. `git diff --check` and documentation contracts checked after writing.

The first HTTP run of the test detected the absence of an initial key on a
database created with skipSeed; the fixture now creates its admin key explicitly.
No production code protection was relaxed to make this test pass.

## Limits and next steps

The diagnostics do not fix the collection limits documented in
`docs/SEC-OBSERVATIONS.md`: no pre-request journal, complete SEC history,
consolidation of amendments or live validation. No additional browser check is
claimed, since no interface changed.

Retention and disk capacity still have to be defined. The bounded read avoids
full historical aggregations in this endpoint; it does not replace a backup
policy and deletes nothing automatically. A future UI must carry these warnings
over and must not turn the local counters into success or market coverage rates.

Prior research: review of the admin routes, scope and pagination checks,
constraints of the 012 ledger and SQLite query plan. Choosing a bounded storage
window avoids an index migration and unbounded COUNT queries.
