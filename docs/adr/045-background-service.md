# ADR-045 — AEGIS can run as a service of the operating system

- **Date**: 2026-12-24
- **Status**: accepted. Completes [ADR-004](004-autonomous-scheduler-and-resilience.md) and [ADR-023](023-application-de-bureau.md)

## Context

The server, the scheduler, the collectors and the notes already run in a process separate from the window, and the desktop application keeps it alive in the notification area.
Three things were missing to run for weeks without anyone: start with the session, start again after a crash, and get out of a freeze.

## Decision

`npm run service -- install` registers `scripts/service-run.js` with the supervisor of the system: systemd (user unit), launchd or Task Scheduler. No administrator rights.

- **One scheduler per database.** The service waits while the port is in use, and takes over when it is free. The desktop application already uses an AEGIS that is running.
- **Watchdog.** A thread stops the process when its main thread has not answered for 30 minutes (`SERVICE_WATCHDOG_MINUTES`). It counts its own ticks: the sleep of a computer is not a freeze.
- **The user comes first.** Lower priority (`Nice`, `CPUWeight`), never a hard memory limit, which would kill a collection.

## Rejected

| Option | Why |
|---|---|
| Celery, Redis, RabbitMQ | A broker to install, watch and back up, for one computer and one database. The leases, retries and recovery of the scheduler are in SQLite |
| One process per collector | Several writers on one SQLite file, for an isolation that the circuit breakers and the separate jobs already give |
| `WatchdogSec` of systemd | Needs a notification that Node cannot send without a dependency, and exists on Linux only |
| Windows service | Needs administrator rights and a third-party wrapper |

## Consequences

- The window becomes a client: closing or updating it does not interrupt the service.
- On Linux, a user service stops when the session closes, unless `loginctl enable-linger` was run.
- The service needs Node on the computer. The installed desktop application does not provide it: see the [roadmap](../ROADMAP.md).
