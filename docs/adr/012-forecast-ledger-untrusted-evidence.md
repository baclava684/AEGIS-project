# ADR-012 — Chained forecast ledger and untrusted evidence

- **Date**: 2026-12-03
- **Status**: accepted, experimental
- **Scope**: `src/engine/forecastTracker.js`, `src/engine/evidence.js`

## Context

The existing learning loop measures production forecasts, but experiments
need a standalone, falsifiable and verifiable medium. Obsidian notes and
Discord messages can contain errors or malicious instructions.
TradingAgents inspires the decision/outcome memory, with no code reuse.

## Decision

1. Append-only JSON ledger: each entry carries `ledger_sequence`,
   `previous_hash` and `entry_hash` (canonical SHA-256).
2. A forecast requires horizon, target, P10/P50/P90 interval, assumptions,
   uncertainty, limits, model and citations.
3. A resolution is a new entry; it cannot precede the target and
   cannot be duplicated.
4. Evidence is `untrusted`, normalized, bounded, redacted on a best-effort
   basis of usual secrets and cited by fingerprint. Its content is never executed.
5. Atomic persistence (`temp + rename`, mode 0600) and verification on
   read.
6. No automatic connection to the production model.

## Consequences

- Tampering with a forecast or an outcome is detectable.
- Evaluation distinguishes resolved and pending forecasts, and does not invent
  a metric without an outcome.
- The ledger proves neither the quality of a source nor the profitability of a
  forecast. Feeding it with real forecasts remains a later step, subject to
  validation.
