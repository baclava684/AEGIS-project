# ADR-042 — Jobs missed while AEGIS was closed or asleep are run once

- **Date**: 2026-12-24
- **Status**: accepted, in force since 2026-12-24 (PR 124). Amends the last consequence of [ADR-009](009-scheduler-calendar-schedules.md)

## Context

ADR-009 gave the jobs a fixed time and accepted that a missed one waits for its next time, "which is the expected behavior for prices and news". It did not look at the
others. The price history is read at 18:45, the forecasts are made at 19:05, the simulation at 19:20, the decisions at 19:35, the backup at 03:00.

Simulated with the calendar of AEGIS, over two weeks, for the 19 daily and weekly jobs:

| AEGIS is open | Jobs that ran at least once, before | After |
|---|---:|---:|
| All the time | 19 | 19 |
| 9:00 to 18:00 | **0** | 19 |
| 21:00 to 23:00 | **0** | 19 |
| 8:00 to 9:30 | **0** | 19 |

On the desktop, closing the window leaves AEGIS in the background by default. The table therefore describes a computer that is switched off, or AEGIS that is quit, before the evening.

Two other cases, simulated as well:

- **The computer sleeps from 17:00 to 23:00.** On Linux, timers do not count the sleep: the forecasts ran at 01:05, the backup of 03:00 at 09:00. On Windows, all the
  timers fire at the wake-up: the forecasts started in the same second as the collection of the prices they need.
- **Jobs repeated every hour or more.** The count starts again at each start: with three hours of use a day, the macro series (every 6 hours) were never collected again.

## Decision

Thirty seconds after the start, or after the wake-up of the computer, each daily or weekly job whose last time went by without a run is run **once**, however long AEGIS was off.
So is a job repeated every hour or more, when its last run is older than its interval.

- One after the other, in the order in which they feed each other: backup, prices, judging of forecasts, forecasts, simulation, decisions, report, long checks.
- A job that ran and failed is not a missed job. A job due within ten minutes waits for its time. The daily and the weekly forecasts are the same work: one run.
- A clock that jumps by more than five minutes means that the computer was asleep: every timer is set again.
- Nothing on the demo data, nor for a job suspended by the user, nor during the first collection of a new installation.
- The home page says so, step by step. `CATCH_UP_MISSED_JOBS=false` restores the former behaviour.

## Consequences

- AEGIS uses the network and the processor after a start. The longest job, the weekly validation of the forecasts, took 34 s with 498 stocks.
- A forecast missed on Friday evening is made on Monday morning, dated Monday, from the prices of Friday. The forecasts of the days when AEGIS stayed closed are **not** made up:
  a forecast is never dated from a day on which it was not made.
- The simulation already treated every session since the last one, in order: orders are carried out at the prices they would have had.

## Rejected

- **Running every missed occurrence**: useless, since each job works on everything that is new, and it would invent forecasts of past days.
- **Starting AEGIS with the computer**: it is not for AEGIS to decide, and a computer switched off at 19:05 would still miss everything.
