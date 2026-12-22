# Scheduler — inter-process verification and scope of guarantees

December 14, 2026.

## Delivery summary

The earlier checks used two connections in one process. The new
`tests/54-scheduler-processes.test.js` now launches separate Node processes
via `fork`, each with its own scheduler, owner and connection to the same temporary
SQLite WAL file. The synthetic worker is versioned in
`tests/fixtures/scheduler-worker.mjs`. No server, network source or secret required.

This increment adds reproducible evidence; it does not change production
code and does not turn an expiring lease into an infallible distributed lock.

## Scenarios executed

| Scenario | Observed result | Limits of the evidence |
|---|---|---|
| Four workers request the same lease via IPC, without waiting for the others' results | A single success, four distinct owners | Scheduling controlled by the OS, no nanosecond synchronization; local SQLite |
| Successor acquires after expiry; old owner releases | Successor's lease kept | Stored expiry changed explicitly by the test |
| One worker executes a handler; the other attempts a recovery at startup | Run and lease kept, concurrent execution refused | Synthetic handler without external effects |
| Active worker stopped by SIGKILL | Process actually terminated; future lease still respected | This is not a machine failure or a power cut |
| After the crash, lease made expired, recovery then new launch | One run classified recovered, second recovery without a new classification, new handler completed successfully | Simulated expiry; non-standard fixture name, handler relaunch verified separately after the recovery |
| Scheduler timeout during an unfinished handler | Job failed but lock present; other worker refused; after completion and drain, new launch possible | The test does not measure renewal over a whole long lease duration |

Each test cleans up its workers and temporary database, including when an assertion
fails. IPC messages have a guard timeout. The tests do not retrieve any
database path or user key from the application configuration.

## Executed results

- `node --test tests/54-scheduler-processes.test.js`: **3/3 passed**;
- same command repeated **10 times**, **30/30 checks passed**;
- `npm run verify:all`: **409 tests / 23 suites / 0 failed**, syntax 190 JS,
  lint, contracts, build and HTTP smoke passed;
- `git diff --check` passed.

The 30 repetitions are an additional check, not 30 tests added to the total of 409.
No new browser, prolonged load or live source test in this increment.

## What we can assert

On the local Linux/Node/SQLite environment tested, acquisition of the same lock
by several processes is exclusive as long as the observed lease is valid. A
second process does not force the recovery of a run whose lease is valid. A
crash leaves the lease in place until expiry; recovery and the next
launch are then possible. Release is conditional on the owner.

These guarantees are **per job name**, not per SEC filing, HTTP request or external
effect. Two jobs with different names do not automatically exclude each other. A direct
call to a collector does not necessarily go through this scheduler lock.

## Why this is still not exactly-once

Consider a remote effect accepted, followed by a crash before its local success was
recorded. After recovery, the system cannot distinguish "effect never accepted"
from "effect accepted but acknowledgment lost" without a protocol specific to that recipient.
Not replaying risks losing the action; replaying risks duplicating it.

An effective guarantee requires at least:

1. a stable identity of the operation, saved before the attempt;
2. atomic deduplication on the target state side or an idempotency key supported by the service;
3. a record of the intent and the acknowledgment, with recovery after each crash boundary;
4. for workers likely to survive their lease, a fencing token checked
   on every target write, not only at the start of the handler;
5. evidence of crash, concurrency, pauses and recoveries specific to each effect.

A SQLite transaction can protect the rows of **this database** together; it
does not make a network request, a vault file and a SQLite write atomic.
The SEC queue and conditional acknowledgment provide their local protections,
but do not constitute a universal uniqueness promise for all jobs.

## Conditions still required before supported multi-worker

- unambiguously associate lease generation, run and authorization of each mutation;
- renewal and stop/refusal of writes after loss of the lease, including backoff;
- fencing or idempotence at the SQLite/vault/services boundaries;
- tests of prolonged suspension, real expiry, clock, contention and stop
  between write steps, not only SIGKILL of a waiting handler;
- coordination of SEC limits across all processes and entry points;
- an explicit policy for vault recovery and tasks with different names sharing an effect;
- operational validation of the deployment platform.

**Recommended deployment: single instance.** The multi-process tests of this increment
are stronger targeted evidence, not a multi-worker production certification.
The limitations and instructions of the `docs/SCHEDULER-RECOVERY-SAFETY.md` report remain valid.


## Later development — fencing and quota

The historical limitations concerning the absence of SQLite fencing, the absence of real pause tests and a purely per-process quota are now partially lifted: SQLite handlers fenced, SIGSTOP/SIGCONT with real expiry tested and SEC adapters with shared quota 014. See `docs/SCHEDULER-FENCING-AND-QUOTA.md` for the exact scope and the remaining limitations (external/vault/cross-database effects). Latest total: 416 tests / 0 failed.
