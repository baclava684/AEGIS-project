# Background services

One process does the work, whether the window is open or not. The decision and the rejected options are in [ADR-045](../adr/045-background-service.md).

```
 desktop window ─┐
 browser ────────┼─ HTTP ─► AEGIS server ─► scheduler ─► collectors, analyses, notes, backups
 MCP client ─────┘              ▲                            (one lease, one timeout and one retry policy per job)
                                │ starts it, starts it again
          systemd · launchd · Task Scheduler · Docker · desktop application
```

## What keeps it running

| Event | What happens | Where |
|---|---|---|
| The process crashes | The supervisor starts it again after 15 s (1 min on Windows) | `src/operations/serviceFiles.js` |
| The process is frozen | The watchdog stops it, then as above | `src/operations/watchdog.js` |
| A job was interrupted | Its lease is released, and it runs again at the start | `src/scheduler/scheduler.js`, `recoverInterruptedJobs` |
| The computer was off or asleep | Each missed daily or weekly job runs once | [ADR-042](../adr/042-catch-up-of-missed-jobs.md) |
| A source fails | Its circuit breaker opens; the other sources go on | `src/ingestion/circuitBreaker.js` |
| The notes cannot be written | They wait in `vault_queue`; the data is already in SQLite | [ADR-002](../adr/002-obsidian-vault-sync-and-locking.md) |
| A job is too long | It is marked failed, keeps its lease until its real end, and never runs twice at once | [Scheduler fencing](../SCHEDULER-FENCING-AND-QUOTA.md) |
| The local model is absent, slow or wrong | Its work waits or is set aside in `work_items`; the collection and the index go on | `src/ai/service.js`, `src/queue/workQueue.js` |
| The service is stopped | 6 s for the running jobs, then they are given back for the next start | `shutdownServer` in `src/server.js` |

## What was verified

| | State |
|---|---|
| Start, brutal stop, start again on the same data, clean stop (Linux) | Tested with the real entry point, `tests/230-background-service.test.js` |
| Watchdog on a process that is really frozen | Tested |
| systemd file accepted by `systemd-analyze verify` | Tested where systemd is installed |
| Installation through `systemctl`, `launchctl` and `schtasks` | **Not run on a real session.** The commands are tested with a simulated system |
| Weeks without interruption | **Not demonstrated.** No long run has been made |
