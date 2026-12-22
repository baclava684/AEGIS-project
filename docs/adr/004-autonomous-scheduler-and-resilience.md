# ADR-004: Autonomy without a connected AI, scheduler and incident recovery

- **Status**: Accepted
- **Date**: 2026-12-01

## Context
The application must run continuously without depending on an active AI session, handle source outages and recover cleanly after an abrupt stop.

## Decision
- An internal scheduler (`src/scheduler/scheduler.js`) manages the 13 scheduled tasks with a distributed SQLite lock (`job_locks`), a `job_runs` log and exponential backoff (2/8/30 s).
- At startup, `recoverInterruptedJobs()` detects runs left in `running` status, purges their orphaned locks, replays `vault_queue` and restarts the interrupted jobs idempotently.
- External sources are isolated behind circuit breakers (5 failures → OPEN 10 min → HALF_OPEN) and an SWR cache, with a degraded-mode banner visible in the UI.
