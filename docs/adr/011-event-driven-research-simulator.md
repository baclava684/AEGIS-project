# ADR-011 — Isolated event-driven research simulator

- **Date**: 2026-12-03
- **Status**: accepted, experimental
- **Scope**: `src/engine/simulation/`, `scripts/benchmark-simulation.js`

## Context

The forecasting bench measures P10/P50/P90 distributions, but not the execution
of a portfolio. The Zipline/LEAN studies show the value of a causal clock and
deferred execution; Backtrader separates decision and measurement;
Vibe-Trading provides run cards. Backtrader is GPL-3.0 and StockSharp is
under a EULA: no code from these repositories is reused.

## Decision

Implement an independent simulator, with no dependency, limited to research
and paper trading:

1. decision after the close of `t`, execution at the open of `t+1`;
2. bounded and frozen history, no access to the future series;
3. explicit fees, slippage, impact and volume;
4. weight targets and orders kept separate, full log of orders/executions;
5. run cards and data fingerprints;
6. chronological validation protocols and baselines;
7. `real_orders_enabled: false` and no brokerage connector.

The module is not imported by the production pipeline.

## Consequences

- Strategy backtests become possible without touching the forecasting
  engine.
- Metrics are net of simulated costs, but the execution model remains
  simplified (no order book, latency, margin, FX or taxes).
- Any future integration requires experimental validation and a new ADR.
- Prices must be adjusted upstream; the synthetic DGPs demonstrate
  no real performance.
