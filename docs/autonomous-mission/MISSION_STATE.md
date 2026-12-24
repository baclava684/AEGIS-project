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

Thirteenth cycle. `main` is at `414c5e7`.

- **Waiting for the owner, never merge without an answer:** PR 114 (while the notes folder is missing, no forecast: right, or go on without the notes?) and PR 115 (removes old copies of the notes: allowed?). Both are green or in CI, and merge together without conflict. Also useful to know: does the AMF source work on their computer?
- Never run the browser checks and the full test suite at the same time: three tests fail from the load alone.
- Chained branches: merge only if `git merge-tree` of `main` and the branch gives exactly the tree that CI tested.

## Tools of this session

In the scratchpad, lost with the container; the method is what matters:

- a database of 505 stocks and 5 years (from `all_stocks_5yr.csv`, dates moved to the last Paris sessions), to time routes and jobs at real size;
- a script that runs everything of `npm run verify:all` on a branch, in its own checkout, **with Node 22.16.0** (the version of CI and the oldest one supported).
