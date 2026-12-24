# SEC — durable work before XML retrieval and resumption after a crash

December 14, 2026. Additive migration **013_sec_filing_queue**.

## Delivered guarantee and exact boundary

Once the submissions metadata has been received, the collector records the filings
to process in SQLite and **commits before any archive/index/XML request for those
filings**. An attempt intent is also written before retrieval.
A new run can resume this work without requesting the catalog or submissions
again for the ticker concerned.

This does not journal the catalog/submissions requests made before an accession
is known. A crash before the initial commit can still require rediscovery. A
machine/disk failure is not equivalent to the SIGKILL test performed here: no
absolute guarantee of hardware durability is claimed.

## Model and flow

`sec_filing_queue` keeps the canonical ten-digit CIK + accession as the key,
ticker, filing date/type, known acceptance, preferred document, enqueue date,
attempt/failure counters, last intent and controlled error code.
No XML, SEC contact, key or financial amount is stored in this queue.

1. For each watchlist ticker, read at most five `pending` entries.
2. If there are none, discover the existing five recent filings, enqueue them
   without overwriting the entries already present, then re-read the `pending` work.
3. Before retrieval, record the pass identifier and increment the attempt.
4. Extract the document and return transactions/observations to the existing service.
5. Under the same SAVEPOINT: write the transactions and observations, then
   acknowledge the queue for the `parsed` and `no_usable_rows` states only.

For `parsed`, the acknowledgement checks that all the rows announced by the result
are actually present with their financial identity. If a row was rejected and is
not already stored, the batch is rolled back instead of losing the work.
An XML carrying an issuer CIK other than the requested one is refused by the collector.

The acknowledgement also requires the same `last_attempt_id`: an old response
cannot erase the work of a more recent attempt. The same batch can be persisted
several times without duplicating transactions or observations.

The collector refuses to operate inside a caller's transaction: a nested RELEASE
would not guarantee the commit before the network. It never keeps an SQL
transaction open during a network await. A journal failure is propagated as
`SEC_JOURNAL_FAILED`, including through `fetchInsider`, rather than becoming an
empty success or a plain remote outage hiding the local problem.

## Resumptions, failures and cancellation

- After a crash or a non-persisted result: the filing stays `pending`, and may be
  downloaded again. Repeated retrieval is accepted; no network exactly-once.
- After a retrieval or extraction failure: the failure counter is incremented.
- After **three failures**: state `needs_review`, kept but no longer retried automatically.
  This threshold is an explicit technical default, not a financial conclusion.
- New discoveries can then progress; a ticker with a filing under review is still
  reported as degraded, even if new transactions are retrieved.
- An external cancellation leaves the durable work and its intent available, but
  publishes neither accumulated transactions nor observations; it does not
  increment the filing's failure counter.
- A ticker removed from the watchlist is no longer retrieved. Its work is kept,
  with no implicit purge or bypass of the user's scope.

`no_usable_rows` acknowledges the parsing work of the pass, not financial
completeness. Its degraded observation stays in the 012 ledger. It never
certifies the absence of a transaction.

The SEC also lists under a company the Form 4 that it files itself, as a holder of another company (Berkshire, banks,
funds). They end as `no_usable_rows`, without marking the company as incomplete: they say nothing of its own insiders.
A document of another issuer where the company is not a filer is still refused.

## Operation

Back up the database before applying 013 at the next startup of the new code.
No active instance or user database was migrated for the tests. The databases of
the temporary previews do not prove that the latest backend/migration is present.

Local diagnostic read on a copy or an authorized connection:

```sql
SELECT ticker, cik, accession_number, state, queued_at, attempt_count,
       failure_count, last_attempt_at, last_error_code
FROM sec_filing_queue
ORDER BY queued_at, cik, accession_number;
```

The current admin panel shows the 012 observation ledger, **not** this queue.
An operational view of the queue and an admin command to requeue after review
remain to be added. Do not modify/delete entries in production without a backup
and a review of the document/error. No automatic reset or purge was added.

A down migration of 013 deletes the unacknowledged work: an operation to reserve
for authorized maintenance with a backup. It does not delete transactions or
observations; their preservation is tested.

## Checks performed

`tests/49-sec-queue.test.js` adds **seven tests**:

1. presence in the database before the first archive request, acknowledgement
   only after storage, rollback on financial error and refusal to acknowledge without rows;
2. process actually killed by **SIGKILL** after the intent is written, new
   connection, resumption without catalog/submissions and no duplicate;
3. three failures then review, new discovery not blocked and ticker staying degraded;
4. storage failure/enclosing transaction refused before XML; cancellation without
   publication and work kept;
5. removed ticker, metadata validation, down/up preserving a transaction;
6. old attempt unable to acknowledge a more recent one;
7. XML from another issuer refused and journal failure propagated to the service.

The historical tests 01/21/44/45/46 keep their rollback targets with one
additional level. Network suite 43 now uses in-memory SQLite instead of a double
limited to a few methods; its connections are closed at the end of the suite.
The 46 ledger correctly expects only the filings still in failure during a
priority resumption, rather than a rediscovery of all already acknowledged filings.

`npm run verify:all` passed at delivery. Simulated network tests only.
No new browser check, graphical change or live SEC access is claimed.

## Remaining limits

No inter-process lease, distributed quota or shared scheduler: keep the existing
job lock. Concurrent direct calls can request the same filing again; the attempt
check only prevents a stale acknowledgement.

A resumption processes at most five entries per ticker. It favors known work over
recent discovery; no guarantee of historical completeness or freshness delay.
No complete log of metadata changes and no 4/A consolidation. An existing entry
keeps the metadata of its first enqueue.

Durability depends on SQLite, the file system and backups. Attempt observations
preceding a crash are not reconstructed as confirmed failures: the queue shows an
unfinished intent, not the cause of the crash.
Retention/capacity and review tooling still have to be designed explicitly.

Prior research: SQLite SAVEPOINT documentation consulted before implementation,
in particular the difference between a nested RELEASE and an outer commit:
https://www.sqlite.org/lang_savepoint.html.


## Update — queue review

The durable queue now has its own admin panel and a requeue command after confirmation, with version/watchlist checks and strict audit. No immediate download. See `docs/SEC-QUEUE-REVIEW.md`; the retention and multi-process limits remain open.
