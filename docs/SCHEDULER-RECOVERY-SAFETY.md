# Scheduler recovery — respecting leases at startup

December 14, 2026.

## Defect observed and fix

`recoverInterruptedJobs()` treated all `running` runs as interrupted and
deleted their lock by job name, regardless of its owner or its
expiry. A second startup could therefore remove the lock of a live worker.

In `src/scheduler/scheduler.js`, run selection, lease reading and changes
are now combined in a `BEGIN IMMEDIATE` transaction:

- lease present with a future expiry: run and lock unchanged, recovery deferred;
- unreadable expiry: same conservative refusal;
- lease absent or expired: run marked recovered and expired lock deleted with a
  comparison of its owner and expiry;
- storage error: rollback of all changes of this phase.

The result adds `deferred_count` and keeps `recovered_count`,
`replayed_vault_writes` and `rerun_results`. Several old runs of the same job
trigger only one relaunch of that name in this call. The relaunch still uses
`runJob` and its normal lock acquisition, after commit of the decision phase.
Pending vault writes are still replayed by the existing mechanism.

## Operation

A startup immediately after a crash may therefore defer a run whose lease has not
yet expired. This is deliberate: absence of proof of abandonment does not grant the right to
remove a lock.

Since 26 December 2026 the scheduler looks again at the runs it deferred, and at no other, once their lease has ended: in the minute that follows, with the clock it
already has. If the lease was renewed meanwhile, another AEGIS is at work and the run is left alone again. Before, nothing took the job up: the forecasts of an evening cut
at 19:06, with AEGIS started again at 19:07, were made on the next day, and the catch-up of missed jobs (ADR-042) counted them as done, since a run had started.

The job is not run a second time when a later run did the same work, and it waits while missed jobs are being caught up, so that forecasts never come before the prices.

With the scheduler disabled, an operator must plan a new controlled recovery after expiry.

Do not manually delete the locks of an instance whose shutdown has not been
established. A lease with a corrupted timestamp requires human diagnosis; it will not be
automatically considered abandoned by this method.

No schema change, service activation or action on a user database.

## Tests executed

`tests/52-recovery-lock.test.js`, three tests:

1. two SQLite connections on the same file: a future lease remains intact from
   the other connection; after controlled expiry, recovery then no second classification;
2. unreadable lease kept; absence of a lease recovered; job names deduplicated;
3. failure trigger on the second run: rollback of the first change and of the
   lock deletion, transaction properly closed.

The existing resilience test 06 used a supposedly dead worker but a lease expiring
in 2099. It now uses a genuinely expired lease; the new test explicitly covers
the refusal to take over a future lease, rather than hiding this case.

`npm run verify:all` passed at delivery. No new browser check,
load, network failure or OS multi-process test performed in this increment: the
new test uses two connections in a single process.

## Limitations explicitly maintained

This fix is **not** a multi-worker certification nor an exactly-once guarantee.
Leases rely on the process clock; clock jumps, prolonged suspension,
loop blocking and expiry before the actual end of a handler remain risks.
The existing renewal for handlers continuing after a timeout is not a
fencing barrier on every write. The SEC queue does not acquire a lease per filing.
Vault replay and external effects keep their concurrency limitations.

Keep the recommended local single-instance deployment. A genuine multi-process
extension requires an end-to-end lease/fencing protocol, inter-process crash
tests and validation of external effects, not just this fix.

## Addendum: acquisition and ledger failure

The same conservative rule now applies to `acquireLock`: a lease whose
expiry cannot be interpreted is not taken over. This state must be diagnosed
rather than automatically treating the corrupted data as expired.

If the initial INSERT into `job_runs` fails after acquisition, `runJob` releases its
own lock before propagating the failure; the handler does not start. The deletion
remains conditional on `owner`, so an old owner cannot delete
its successor's lease. If the database itself has become totally inaccessible,
the release can obviously fail too; recovery by expiry remains
necessary. The acquisition and the ledger INSERT are not a single transaction:
a crash between the two can still leave a lease without a run until expiry.

Three additional tests in `tests/53-lock-lifecycle.test.js` verify:

- refusal of an unreadable expiry and acquisition after a past expiry;
- ledger refusing the INSERT via trigger: no handler, no residual lock,
  then successful normal launch after removing the trigger;
- release by an old owner without loss of its successor's lock.

`npm run verify:all` passed at delivery. No OS multi-process or new
browser test claimed; the single-instance/fencing limitations set out above remain
applicable. No migration or dependency added.


## Later development — fencing and quota

The historical limitations concerning the absence of SQLite fencing, the absence of real pause tests and a purely per-process quota are now partially lifted: SQLite handlers fenced, SIGSTOP/SIGCONT with real expiry tested and SEC adapters with shared quota 014. See `docs/SCHEDULER-FENCING-AND-QUOTA.md` for the exact scope and the remaining limitations (external/vault/cross-database effects).
