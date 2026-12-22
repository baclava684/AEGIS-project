# ADR-022 — Methods ported from open source projects

- **Date**: 2026-12-22
- **Status**: accepted

## Context

The projects cited in the initial request contain useful methods, but AEGIS must not activate anything without evidence.

## Decision

1. **Port the formulas, not the dependencies.** Qlib (linear model, TopkDropout), FinRL (turbulence), PyPortfolioOpt
   (Ledoit-Wolf, minimum variance) and Riskfolio-Lib (CDaR) are rewritten in JavaScript and tested.
2. **A gate specific to protection methods**, set before the computation: losses smaller than the benchmark at the same
   exposure, at least 60% of periods won, Sharpe not degraded.
3. **Rate limiter** inspired by NautilusTrader: 20 purchases requested per day by default, rejections included. A loop
   stops on its own. Sales are never throttled.
4. **Risk contribution and calmest weights** on the Risk page, read-only.
5. A new version of the study removes the old one from the registry.

## Consequences

- All six methods are rejected and cannot be activated. See `docs/research/AEGIS-VALIDATION-2026-12.md`.
- LEAN, vectorbt and backtesting.py bring nothing more here: statistics, sweeps and execution already exist.
- `src/risk/` imports `src/engine/quant/allocation.js`, which contains only mathematics: independence is preserved.
