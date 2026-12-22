# ADR-002: Obsidian synchronization, locked sections and conflicts

- **Status**: Accepted
- **Date**: 2026-12-01

## Context
The engine must automatically enrich existing notes without ever creating a duplicate or overwriting the investor's personal annotations.

## Decision
1. Each entity has a stable global `id` indexed in `vault_index.json` (path → id → SHA-256 hash). `upsertNote()` always reuses the existing path for that `id`.
2. Each note strictly separates `<!-- AUTO:START:* --> ... <!-- AUTO:END:* -->` and `<!-- HUMAN:START --> ... <!-- HUMAN:END -->`. The engine never rewrites outside an `AUTO` block.
3. If a manual change is detected in an `AUTO` block (`auto_hash` divergence), the human content is saved to `00_Inbox/conflicts/CONFLICT--*.md` without any loss.
4. If the vault is locked or unavailable, writes are persisted in `vault_queue` and replayed at startup or on the next cycle.
