# ADR-014 — Fingerprint-validated cached vault index and quiet resync

- **Date**: 2026-12-21
- **Status**: accepted
- **Scope**: `src/vault/vaultClient.js`, `src/vault/storage.js`

## Context

On the real database (528 companies, 2,186 notes), each startup took about 22 s:
`syncAllFromDb()` rewrote all the notes (`updated` field modified) and, for each one,
re-read, parsed and then rewrote `vault_index.json` (1.1 MB), a quadratic cost.
CPU profile: `#saveIndex` 6.5 s, `#loadIndex` 4.6 s, renames 3 s.

## Decision

1. The full resync uses `upsertNote(..., { skipUnchanged: true })` for all
   notes, including news (option propagated by `#upsertWithDistinctName`). A note
   whose AUTO block and managed metadata are unchanged is not rewritten.
2. The index is kept in memory and validated on each read by the file fingerprint
   (device, inode, size, mtime in ns — `FsVaultStorage.signature`). Every write
   goes through an atomic rename: a new inode invalidates the cache, including for a
   write from another process (MCP server, manual edit). Mode 2 (REST) has no
   fingerprint and always re-reads the index. The cache is cleared on any `upsertNote` error.

## Consequences

- Measured real startup: 22 s → 1.9 s; `syncAllFromDb` 18.2 s → 0.7 s; zero note
  writes during an identical resync.
- Unchanged invariants: idempotence by `id`, HUMAN blocks intact, inter-process lock.
- Test: `tests/02-vault.test.js` (resync without writes, cache invalidated by an
  external rewrite; the test fails if fingerprint validation is removed).
