# ADR-020 — Decision, risk and simulation kept separate

- **Date**: 2026-12-22
- **Status**: accepted
- **Scope**: `src/engine/intelligence/`, `src/risk/`, `src/paper/`, `src/engine/validationStudy.js`,
  `src/engine/modelRegistry.js`, `src/routes/command.js`, migration 037

## Context

The project could forecast, calibrate and replay the past. It could not conclude "the evidence is missing", hold a
durable simulated portfolio, or apply a risk limit outside the analysis engine. The repository studies also show
that no directional signal is demonstrated (ADR-013, ADR-019).

## Decision

1. **Modular monolith kept.** A single Node process and a single SQLite database. Heavy computations run in a
   separate thread (`node:worker_threads`): the interface never waits for a study.
2. **Twelve modules, one contract** (`contract.js`). Each module returns a status (`ok`, `unavailable`, `stale`,
   `invalid`), an optional score, a confidence and dated, sourced evidence. Four modules vote, eight give
   context. An output outside the contract becomes `invalid` and is not used.
3. **Six conclusions**, five of them negative. A positive signal is not enough: freshness, coverage, contradiction,
   demonstrated predictive ability, uncertainty, gap net of fees and risk limits are checked one by one.
   A decision never creates an order.
4. **Independent risk.** `evaluateOrder` receives neither score nor confidence; a test checks that `src/risk/` imports
   no model. Missing data blocks a purchase. The absolute bounds are in `policy.js`: neither the API nor an
   administrator can exceed them. Any analyst can stop; only an administrator can resume.
5. **Simulation only.** There is no brokerage connector. An order from day D executes at the earliest at the
   next session, on a closed bar, with fees, slippage and a maximum share of volume. Each session is one
   SQLite transaction, so an interruption resumes without double execution. Reconciliation recomputes cash and
   positions from the log and stops the simulation on any discrepancy.
6. **Model registry with gates.** The status comes from measurement. A rejected model cannot be activated, a
   validated model is only activated by human decision, an active model that fails is demoted.

## Discarded alternatives

- **LEAN or NautilusTrader as engine**: good engines, but another language, a second data set and gateways to
  brokers, hence unnecessary surface for a daily simulation. See `docs/oss/COMPARATIF-AEGIS-2026-12-22.md`.
- **Microservices**: a single machine and a single writer. The operating cost would exceed the gain.
- **Mean-variance optimization**: expected returns not demonstrated; HRP and inverse volatility are enough.

## Consequences

- Today no decision reaches "to try in simulation": the forecast fails its gate
  (Brier gain of 0.0022 for 0.01 required). This is the intended result, not an outage.
- Going live one day would require a new ADR, a separate connector, and a security and compliance review.
