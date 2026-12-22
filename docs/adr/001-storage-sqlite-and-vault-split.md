# ADR-001: Dual storage: transactional SQLite + Obsidian vault

- **Status**: Accepted
- **Date**: 2026-12-01

## Context
The requirements call both for transactional robustness for price series, job locks and recovery queues, and for the use of Obsidian as an autonomous central memory and knowledge graph.

## Decision
SQLite (`node:sqlite`, WAL mode, foreign keys enabled) is the **transactional source of truth** for numeric data, locks and logs. The Obsidian vault (`OBSIDIAN_VAULT_PATH`) is the **durable memory and knowledge graph**, continuously synchronized one way DB→vault for market data, and in a controlled two-way manner for human notes (`HUMAN`).

## Consequences
- No risk of price corruption or lost writes in case of a crash.
- No dependency on an external Postgres server for the private instance, while keeping standard SQL that is easy to migrate.
