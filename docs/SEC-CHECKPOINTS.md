# SEC — persistent resumption of collection priority

Date: December 14, 2026.

## Purpose and semantics

The global SEC budget can stop a collection before the end of the watchlist.
Rotation already avoided always dropping the last tickers, but its cursor was
lost on restart. The additive migration `010_ingestion_checkpoints` now keeps
this priority in SQLite.

This is **not** a ledger of collected filings or a certificate of completeness.
No filing is skipped because a cursor exists. The download, financial
idempotency, permission and quota rules remain unchanged.

## Implementation

- `migrations/010_ingestion_checkpoints.up.sql` only creates a table with
  `source` (primary key), a nullable `next_ticker` and `updated_at` in UTC.
- `src/ingestion/checkpoints.js` validates the source and the ticker, then uses
  bound queries and an atomic `INSERT … ON CONFLICT DO UPDATE`.
- `createInsiderAdapter` re-reads the cursor on each run, not only when it is
  constructed: a new adapter, a new connection and a new process therefore share
  the same state if the same database is used.
- After an interruption: priority goes to the ticker following the interrupted one, as before.
- If the saved ticker has left the watchlist, priority goes to the lexical
  successor; if there is no successor, back to the beginning. The whole list is
  then traversed circularly, within the budget.
- After a pass without interruption, `next_ticker` returns to null. This means
  end of traversal, **not** success of every request or exhaustive market coverage.
- Empty watchlist: no change to the state and no network call.
- The same table says where to start again for the world press (`news_gdelt`) and for the European annual
  accounts (`fundamentals_esef`), whose passes also end before the end of a long watchlist.
- A checkpoint read/write error is propagated; there is no silent fallback to a
  volatile state claimed to be durable.

The cursor contains no SEC contact, key, person's name or amount.
It deliberately has no foreign key to companies: deleting a company must not
erase the collector's priority or cause an SQL error.

## Migration and operation

The migration is applied automatically at startup through the existing mechanism.
No activation, new permission or external dependency is needed. SQLite backups
contain the state. Do not apply the down migration on an active database without
following the usual backup procedure: it only removes traversal priorities, not
transactions or prices.

The existing server must be restarted to load the new code and apply 010; no
active instance or user database was modified for this verification.

## Checks performed

`tests/44-ingestion-checkpoints.test.js` adds four tests:

1. input validation, idempotency, isolation between sources, down/up migration,
   preservation of a synthetic price and of existing companies;
2. expired budget, SQLite closed, cursor read in a **second Node process**,
   reopening and a new adapter instance continuing on the right ticker;
3. ticker removed from the watchlist, circular traversal, reset to null and empty list;
4. write error simulated by an SQLite trigger: failure propagated with no fake success.

The historical migration tests were adapted to 010 while keeping their rollback
targets. Suite 43 is kept with an explicit storage double for the purely network
tests. `npm run verify:all` passed at delivery. No live SEC test or new browser check is
claimed: the interface and HTTP contracts are unchanged.

## Remaining limits

- Abrupt stop before the write: the old priority is kept, so repeats are possible
  on restart; transactions remain deduplicated by their keys.
- No per-filing/XML checkpoint, completeness history or high availability.
- The existing job lock is still required; concurrent direct calls to several
  adapters can overwrite the priority (last writer), not their financial data.
  No new distributed orchestration.
- The SEC quota is still shared within the process only. Live network, history,
  exact acceptance time and consolidation of amendments remain open.

SQLite reference consulted before implementation:
https://www.sqlite.org/lang_upsert.html (key conflict and atomic UPSERT).
