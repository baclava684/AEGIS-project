# Retention and capacity — diagnostic without purge

December 14, 2026.

## What is delivered

`src/db/retentionReport.js` and `scripts/db-retention-report.js` add a local
diagnostic command **with no delete operation**, without loading `.env`
and without an implicit database path:

```sh
npm run db:retention-report -- --db /chemin/vers/une-copie.sqlite \
  --as-of 2026-12-14 --older-than-days 365 --sample-limit 1000
```

The number 365 is a **simulation example**, not a duration adopted for the data.
Without `--older-than-days`, the threshold and the counters depending on a threshold remain null.
The default date comes from the process UTC clock; `--as-of` sets a reproducible
date for an audit or a test.

`--db` must designate an existing SQLite file. The connection uses
`DatabaseSync(..., { readOnly:true })`. A missing database is not created, an old
database is not migrated. There is no `--apply`, `--delete` or `--force`.
No live source, external key or additional interface is needed.

## Exact content of the JSON report

- `dry_run:true`, `rows_deleted:0`, no deletion approval;
- allocated SQLite pages, page size, freelist and reusable space;
- size of the main/WAL/SHM files when observable, without their paths;
- state of a sample of the SEC queue: pending/needs_review and watchlist presence;
- age of queuing and of discovery of the observations;
- future or uninterpretable dates isolated;
- number of sampled observations linked to work still queued,
  including with a historical non-padded CIK;
- truncation and sampling scope made explicit.

No person's name, document title, ticker, accession, contact, XML body,
audit content, financial amount or absolute database path is exported. CLI
failure messages remain generic and do not reproduce the requested path.

A missing table is reported as unavailable with null metrics, not as
an empty queue or an inventory of zero rows. A table that is present but empty can,
for its part, produce known zero counters.

## Bounds and age calculation

The sample is limited to 1000 rows per table by default, configurable from 1 to
5000, with one additional row to detect truncation. It is taken in
order of the lowest storage identifiers: **not necessarily the oldest
dates**. No global COUNT or full sort by age, no
extrapolation of the total volume is performed.

Observations linked to the queue are identified by canonical CIK and accession via
the existing key. The metrics do not consult financial transactions or
audit details. The SQL read is done in a short read transaction,
closed before returning; a caller transaction is refused so as not to
prolong a snapshot that another caller would control.

For `as_of=2026-12-14` and ten days, the threshold is December 4 at 00:00 UTC.
"Old" means strictly before this threshold; the rest of the day of the 14th is
included in the observed period. The future begins on the 15th at 00:00 UTC. A timestamp
without a time zone or with an impossible calendar date is unknown, not interpreted in the local
time zone. No threshold is reconstructed if the operator does not provide one.

## What sizes do not prove

Freelist pages are **reusable** by SQLite. They are not
a promise of space returned to the file system. `estimated_deletion_savings_bytes`
remains null. No VACUUM, checkpoint, backup or file move is triggered.

File sizes are read separately from the SQL snapshot and can
change with concurrent activity; the report says so. Read-only opening
adds no application or schema write. SQLite may nevertheless use
its locks and auxiliary files depending on WAL mode and environment; this
report does not certify the absence of any low-level engine activity.

It is neither an integrity check, nor a growth forecast, nor a load
test. Prefer a consistent SQLite copy/backup for the analysis. Do not copy
only the main file of an active WAL database thinking you are getting a snapshot.
The existing verified backup mechanism remains separate.

## Conservative rules, without an invented legal decision

| Category | Handling by this tool |
|---|---|
| SEC queue pending or needs_review | Protected; age or removal from the watchlist does not authorize its deletion |
| Observations linked to unfinished work | Link reported, no deletion approved |
| Other SEC observations | Simulated age only; traceability need to be assessed before any policy |
| Transactions, prices, political disclosures | Not inspected for deletion and never modified |
| Review audit | No detail read, no purge proposal |
| Backups and archives | Out of scope; no implicit deletion |

No new legal or contractual duration is imposed. Existing retention
is not declared compliant by default: purposes, licenses and data protection
requirements must be established to choose an appropriate duration.
Any future erasure requires an explicit policy, a verified backup,
simulation and validation of its effects on recovery, provenance and applicable rights.

## Checks executed

`tests/51-retention-report.test.js` adds **five tests**:

1. UTC threshold, exact boundary, explicit time zone, future/invalid dates and protected old work;
2. no invented threshold, missing tables null, parameters and caller transaction refused;
3. truncated read and absence of personal content/identifiers in the JSON;
4. main file with the same hash before/after, schema version and content preserved,
   no missing database created;
5. real CLI execution: valid JSON, refusal of deletion options/repeated arguments,
   errors without disclosed path and no change to the main file.

Latest `npm run verify:all`: **400 tests / 23 suites / 0 failed**, syntax 187 JS,
lint, contracts, build and HTTP smoke passed. Synthetic fixtures only.
No diagnostic run on an active user database, no data deleted,
no live check or new browser test claimed.

CLI codes: 0 for report/help, 2 for invalid argument syntax, 1 for invalid diagnostic
parameters or unusable database. Node SQLite experimental warnings
may appear on stderr independently of the JSON on stdout.

## Remaining limitations

No purge executor, retention schedule, reliable estimate of reclaimed
space, growth history or legal verification. The report does not
replace the collection and concurrency limitations of the other modules.

Prior research: review of the existing backups, of schemas 012/013 and of
the SQLite PRAGMA documentation, notably page_count/page_size/freelist_count:
https://www.sqlite.org/pragma.html.
