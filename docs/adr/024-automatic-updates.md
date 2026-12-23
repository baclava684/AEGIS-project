# ADR-024 — The desktop application follows the repository

- **Date**: 2026-12-23
- **Status**: accepted; decision 1 amended by [ADR-025](025-only-checked-versions-are-delivered.md): the application follows `stable`, not `main`
- **Completes**: ADR-023

> **Note of 2026-12-23**: the repository is public today. The two reasons below that rest on a private repository no longer hold by themselves.
> Git stays, for the other reasons: one mechanism for a public repository and for a private copy, 12 MB per version instead of an installer, and
> no token in AEGIS. The limits of the GitHub API without a token are in ADR-025.

## Context

The installed application contained its own copy of the program: after each change, a new installer had to be built, downloaded and run. The
owner asked for the installed version to update itself at every change of the repository, which is private.

## Decision

1. **Follow `main` with Git.** Git already holds the access of the user to the private repository. AEGIS asks for no token.
2. **One folder per version**, in the profile of the application. The data folder and the project folder of the user are never written.
3. **Try before use.** The new service starts on an empty folder, without network, and serves its interface; the code of the window is
   at least parsed. A version that fails is refused for good.
4. **Never under the user.** A version takes over at a launch, at a click, or when the window comes back from the background.
5. **Go back alone.** A new version is on trial until its interface is displayed. Two launches without it, or a service that stops for no known
   reason, bring the previous one back. A full disk or a locked database is not held against it.
6. **One file cannot be updated**: `boot.js`, which chooses the version. A number (`aegis.shell`) says when a new installer is needed.

## Rejected alternatives

- **`electron-updater` and releases**: a 115 MB download for each change, one release per merge, and a GitHub token on the computer as long as
  the repository is private.
- **`git pull` in the project folder of the user**: it would mix with their own changes and could fail halfway.
- **Downloading an archive over HTTPS**: simpler without Git, but impossible with a private repository.
- **Partial clone** (`--filter=blob:none`): Git then asks for files one by one; several minutes instead of 1.5 s on this repository.

## Consequences

- Every merge into `main` reaches the installed applications. Write access to `main` is access to these computers: see
  [security operations](../SECURITY-OPERATIONS.md#automatic-updates-of-the-desktop-application).
- A change that starts but behaves badly is delivered too. The check of the pull request remains the real barrier.
- A database migration applied by a new version stays if the previous one comes back, which ignores it. The database is saved every night.
- About 30 MB for the history, then 12 MB for each of the two versions kept.
