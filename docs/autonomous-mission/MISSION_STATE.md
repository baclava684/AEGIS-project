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

## Decision of the owner, 25 December, 01:04 UTC

"Débrouille-toi tout seul et arrête de me demander la permission." From then on, this session merges its own pull requests without asking, when every check is green, there is no conflict nor comment, and the code is the one tested. The limits of the brief stay: no live trading, no broker, no protection turned off, no destructive migration, and an independent review before a change of financial mathematics, of security or of access rights. A merge that the automatic check of permissions refuses is not worked around.

## Limits of this environment

- The session works while a turn is running, then sleeps until the next scheduled wake-up. It does not work continuously for 72 hours, and time asleep is never reported as work.
- The weekly usage allowance was already in its warning zone at the start. It resets on 2026-12-26 at 02:00 UTC. If it runs out, wake-ups before that time may do nothing.
- Stooq does not answer from here. Yahoo answers normally **when the client name has the form that AEGIS uses** (`Mozilla/5.0 (compatible; …)`); it refuses a bare name after four requests. The test tools now keep the form and replace only the name.

## Current phase

Thirty-seventh cycle. `main` is at `aeb5a76` (PR 179 to 203), delivered. PR 204 to 210 are merged and delivered (`main` is at `dd48d5c`). PR 211 to 241 are merged (`main` is at `b23a3d6`); eight branches wait for their turn, in this order: `data-slow-ecb` (PR 242), `frontend-dividend-rhythm`, `quant-review-flag`, `frontend-leaving-a-page`, `reliability-odd-requests`, `data-impossible-prices`, `testing-random-portfolios`, `data-own-properties` (under review, to be added to the queue once its review is read) (see NEXT_ACTIONS). Next free numbers: test 301, migration 044, ADR-054.

- The owner approved PR 115, 153 and 155 in this conversation; all are merged. The owner merged PR 114 (03:41), 120 (04:41) and 124 (05:41) on 24 December. Also useful to know: does the AMF source work on their computer?
- Another Claude session of the same account reviews and merges pull requests. What it says is information, not an answer of the owner.
- Never run the browser checks and the full test suite at the same time: three tests fail from the load alone.
- Chained branches: merge only if `git merge-tree` of `main` and the branch gives exactly the tree that CI tested.

## Tools of this session

In the scratchpad, lost with the container; the method is what matters:

- a database of 505 stocks and 5 years (from `all_stocks_5yr.csv`, dates moved to the last Paris sessions), to time routes and jobs at real size;
- a script that runs everything of `npm run verify:all` on a branch, in its own checkout, **with Node 22.16.0** (the version of CI and the oldest one supported).
