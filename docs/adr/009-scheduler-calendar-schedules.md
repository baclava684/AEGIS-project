# ADR-009: Calendar-based job schedules in an explicit time zone

- **Status**: Accepted
- **Date**: 2026-12-02

## Context
The 13 jobs declared a readable window ("Sunday 18:00 CET", "09:00-17:35 CET on business days") but were all scheduled by a `setInterval` on an `intervalMs`: the weekly report ran 7 days after process startup, prices were fetched at night and on weekends, and a restart shifted every schedule. The `/admin/jobs` header therefore could not expose a reliable next due time.

## Decision
- Each `JOB_SPECS` carries an explicit `schedule`, in three forms: `{ everyMs, days?, from?, to? }`, `{ dailyAt: 'HH:MM' }`, `{ weeklyAt: { weekday, at } }` (0 = Sunday).
- Resolution is done by `src/scheduler/calendar.js` — pure functions, no dependency, tested on daylight saving time changes (UTC+1 / UTC+2): local time → UTC conversion by iteration (`Intl.DateTimeFormat`), business window, allowed days, rollover to the next day.
- The time zone is configurable (`TIMEZONE`, default `Europe/Paris`) and passed from `src/config.js` → `src/app.js` → `JobScheduler({ timezone })`.
- Each job is armed by a `setTimeout` on its next due time, then rearmed after execution; `start()` arms the 13 jobs, `stop()` disarms them. `runJob()` (manual trigger, administration API) deliberately ignores the windows.
- `GET /api/v1/admin/jobs` exposes `schedule` (label), `next_run_at` per job and a global `next_runs`.

## Consequences
- Behavior is deterministic and verifiable without the real clock (`tests/13-scheduler-calendar.test.js`), including daylight saving time.
- The documented windows are now enforced; a job missed while the process was stopped does not catch up on past occurrences (it resumes from the next one), which is the expected behavior for prices and news. Amended by [ADR-042](042-catch-up-of-missed-jobs.md): daily and weekly jobs are run once at start-up when they were missed.
