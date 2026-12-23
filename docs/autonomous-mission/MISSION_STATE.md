# Mission state

| Item | Value |
|---|---|
| Start (UTC) | 2026-12-23T21:39:29Z |
| Absolute deadline (UTC) | 2026-12-26T21:39:29Z |
| Starting commit | `eebdd56` (`main`) |
| Journal branch | `improvement/mission-journal`, never merged: `npm run check:docs` refuses a second list of next actions on `main` |
| Work checkout | `.worktrees/work` (feature branches); journal checkout: `.worktrees/mission` |
| Resumption | Scheduled task "AEGIS mission: resume the improvement loop", every two hours, wakes the same session |

## Rules decided at the start

- A green merge to `main` moves `stable`, which installed applications follow (ADR-025). **A merge is a release.**
- Merged without waiting: documentation, tests, CI, tooling, and interface or performance changes with every CI job green.
- Left open for the owner: risk rules, financial mathematics, authentication, secrets, security boundaries, migrations, removal of features.

## Limits of this environment

- The session works while a turn is running, then sleeps until the next scheduled wake-up. It does not work continuously for 72 hours, and time asleep is never reported as work.
- The weekly usage allowance was already in its warning zone at the start. It resets on 2026-12-26 at 02:00 UTC. If it runs out, wake-ups before that time may do nothing.
- Yahoo Finance answers 429 and Stooq does not answer from here: live prices cannot be verified.

## Current phase

First cycle: baseline, then highest-value defects.
