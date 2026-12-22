# Jobs: SQLite fencing, pauses and shared SEC quota

December 14, 2026. Complements the recovery and inter-process test reports.

## Code actually delivered

### SQLite write barrier

`src/scheduler/writeFence.js` installs on the scheduler connection TEMP
BEFORE INSERT/UPDATE/DELETE triggers, for the main tables existing after migration,
excluding SQLite internal tables and `job_locks`. The triggers are local to the connection:
no application function is needed to open the database with an external tool.

The handler's AsyncLocalStorage context carries job, owner and generation
`acquired_at`. At the time of each row mutation, the trigger requires:

- same job, same owner, same generation;
- lease not expired by wall clock;
- local validity not lost and monotonic deadline not exceeded.

Otherwise SQLite refuses the mutation with `JOB_LEASE_LOST`. The check and the write
share the SQLite transaction lock: it is not merely a precheck SELECT
separate from the write. Asynchronous callbacks descending from the handler
keep this context, even after the scheduler's logical timeout.

Writes outside a scheduler context keep their usual checks. This
mechanism is not a sandbox against malicious code able to drop the
triggers, nor a barrier for a new connection opened inside a handler,
a table created after installation, an attached table or an external SQL tool.
Migrations must precede construction of the scheduler; do not modify
the schema while running. `job_locks` is reserved for the lease protocol and is not fenced
by these triggers, so that renewal can work.

The generation is `acquired_at`, made strictly increasing per scheduler
instance, including two acquisitions in the same millisecond. The owner distinguishes
instances. Release of runs now also compares this generation,
to prevent an old run from releasing a new acquisition by the same scheduler.

### Lease lifecycle

`src/scheduler/scheduler.js` renews the lease during the normal handler, the backoff
between retries and, as before, the handler surviving the timeout. Renewal
compares owner AND generation AND expiry still in the future: it does not resurrect
an already expired lease. A renewal failure marks validity as lost and forbids
new attempts. The check is repeated before declaring success.

The local delay uses `performance.now()`; a backward step of the wall clock
therefore does not by itself make a handler valid indefinitely. SQLite expiry
remains indispensable: a successor that took over after a clock jump forward cannot
be ignored by an old worker whose monotonic delay would still be valid.
This is not a certification of clocks across all systems/hibernations.

### Shared EDGAR quota

Migration **014_sec_shared_quota**, reversible, without financial modification.
`src/ingestion/secQuota.js` grants a departure under BEGIN IMMEDIATE and imposes 150 ms
before the next departure granted on the same database. No accumulated credits, nor
reservation of future slots that would bunch up after a pause.

`createInsiderAdapter` injects its database into `createSecClient`. Its catalog,
submissions, index and XML requests therefore share the same quota row across processes.
The client's timeout and cancellation also bound this wait. Quota database
absent/unavailable: no silent fallback to an unregulated network departure.

A clock set back increases the wait, bounded by the timeout; a jump forward allows at
most one departure before resetting the interval, not a batch of caught-up credits.
The client also checks the handler's lease just before starting a SEC fetch.

**Important scope**: the quota coordinates adapters using the same database.
Standalone clients created without `quotaDb` keep their historical per-process
limit. Distinct databases, external applications or other machines sharing
the same IP are not automatically coordinated. The 150 ms separate the
**authorizations**: an OS suspension between authorization and network call remains
possible; it is not an absolute real-time guarantee of the rate seen by the SEC.
A real contact and live validation remain necessary; no live call was made.

## Checks executed

`tests/54-scheduler-processes.test.js` now has five OS tests. In addition to the
three previous ones:

1. real SIGSTOP of a handler, 600 ms wait with a 300 ms test lease,
   acquisition by a successor, SIGCONT then refusal of the stale write; only the
   successor writes, and its lock survives the end of the old worker. No lease
   timestamp is forced in this new evidence: the expiry is real.
2. Four processes simultaneously request a quota authorization, with the same
   controlled test time: a single grant, other requests waiting, no
   future reservation. This test proves shared arbitration, not network latency.

Ten repetitions of the five tests: **50/50 checks passed**. These are not fifty
additional tests in the suite total.

`tests/55-write-fence-quota.test.js`, five tests:

- INSERT/UPDATE/DELETE refused after a change of generation, same owner;
- expiry, lost owner, lost monotonic validity, rollback and scope outside the handler;
- quota: boundary, clock set back and clock jump forward without accumulated credits;
- cancellable quota wait and missing storage without a network departure;
- heartbeat during backoff, valid new attempt then refusal of a false success
  after loss of ownership.

Migration tests and old rollback tests adjusted to descend to the same business
schema as before the addition of 014, without weakening the financial preservation assertions.
The first full run flagged five rollback fixtures offset by one
version; they were fixed and the full chain re-run successfully.

**Latest `npm run verify:all`: 416 tests / 23 suites / 0 failed**, syntax 193 JS,
lint, contracts, build and HTTP smoke passed. No new browser or live source
test. All databases used are temporary and synthetic.

## Installation / operation

Back up the database before startup/migration, as for any schema change.
014 will be applied by the normal migrator. No migration of an active user
database was executed in this session. No additional package or secret.

Do not run an old unfenced version alongside a new version thinking
that both share the same protections. All supported worker connections
must build their scheduler after migration and share the database
for the quota. Single-instance deployment remains the production recommendation
until the boundaries below have been validated.

## What remains outside the guarantee — unambiguously

The implemented barrier protects handlers' SQLite mutations, not a remote
effect already accepted or a vault write. A precheck just before a fetch
does not cancel a fetch already sent and is not atomic fencing at the server.
No external exactly-once guarantee: it requires an idempotency key or
transactional cooperation at the destination.

Remaining before global multi-worker support: fencing/idempotence of files and
remote effects, concurrency between different jobs sharing an effect, cross-database/IP
coordination, simultaneous migrations/startup, prolonged load, tests on the deployment
platform and independent review. Complete coverage of all these areas
cannot be declared on the basis of local scheduler tests alone.

Technical reference consulted for the review of TEMP triggers and RAISE:
https://www.sqlite.org/lang_createtrigger.html. See also
`docs/SCHEDULER-PROCESS-VERIFICATION.md` for the distinction between lock and exactly-once.
