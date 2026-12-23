# ADR-025 — Only checked versions reach the installed applications

- **Date**: 2026-12-23
- **Status**: accepted
- **Amends**: ADR-024, decision 1 ("follow `main`")

## Context

The installed application followed the last commit of `main`, whatever its checks said.

- `main` is not protected, so a commit can be on it with red checks. It happened: after pull request 65, run 51217347602 failed and `main`
  stayed red for about 40 minutes. Automatic updates arrived later, in 1.1.0, so no installation received that commit.
- The desktop tests ran only when `desktop/` changed. The application contains the whole program: pull request 65 changed `src/` and was
  never tried in the installed application.

That red run was an unstable test, not a merge conflict: the merged files were identical to those of the pull request. A test waited 20 ms
for a request to arrive before stopping the server. On a slow machine the server stopped first. Fixed by commit `c661811`.

## Decision

1. **The application follows the branch `stable`.** Nobody works on it. It only points to a commit of `main`.
2. **Only the checks move it.** The "Delivery" workflow runs on each commit of `main`: `verify`, `browser`, `workflow-security`,
   `secrets` and the desktop tests on Windows and Linux. If all are green, on that exact commit, `scripts/advance-stable.js` moves `stable` to it.
3. **It only moves forward**, along `main`, and in the order of the commit dates. The script never forces and refuses anything else.
4. **An installation never goes back to an older version.** An installer can be ahead of `stable`. It waits there, because an older program
   must not open a database that a newer one has migrated. The application compares the dates of the two commits.
5. **No `stable` branch means no update.** The application says that no checked version is published. It never falls back to `main`.
6. **Same checks everywhere.** Pull requests and releases run the same list, desktop tests included. A test fails if a check is removed from
   the list, can be skipped, or is allowed to fail.

## Rejected alternatives

- **GitHub merge queue**, which tests the exact commit before it enters `main`. It would also have covered applications 1.1.0. GitHub offers
  it only to repositories owned by an organization, and this one belongs to a personal account.
- **The application asks GitHub for the result of the checks.** The names of the checks would be frozen in every installation, the anonymous
  limit is 60 requests per hour for each address, and a private copy of the repository would need a token.
- **Follow the releases.** Each update would wait for a manual release. ADR-024 rejected it for that reason.
- **Know the order of commits from the history** (`merge-base` on a partial clone). Tried and dropped: when a commit is missing, Git starts
  itself again without end. Dates need no history, and they stay the same when it is rewritten, which happened to `main` on 2026-12-23.

## Applications 1.1.0 already installed

They only know `main`. They receive this change through it, like any other commit, and follow `stable` from the next start.

- Until that start, they can still receive a commit of `main` that failed its checks. This happens once at most: that commit contains the new
  rule too.
- Nothing installed before can be changed from here. Two things reduce the risk: protect `main`, and publish a new installer.
- The start code (`boot.js`) and `state.json` do not change, so no new installer is required and going back works as before.

## Consequences

- An update arrives after the checks, about five minutes after the merge, instead of at once.
- A red commit blocks delivery until a later commit is green. Repair with a new commit, or a revert. Moving `stable` back by hand stops a
  version for those who do not have it yet; the others keep it.
- An unstable test now delays a delivery. It must be fixed, not run again until it passes.
- Every pull request runs the desktop tests: about four minutes in parallel with the others.
- The job that moves `stable` is the only one of this workflow that can write to the repository. It installs no dependency.
- Whoever can write to the repository can still move `stable` by hand. See
  [security operations](../SECURITY-OPERATIONS.md#automatic-updates-of-the-desktop-application).
