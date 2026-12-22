# ADR-017 — Alpha158 factors: descriptive research layer, outside the score

- **Date**: 2026-12-21
- **Status**: accepted
- **Scope**: `src/engine/research/alpha158.js`, `scripts/research-alpha158.js`, company brief

## Context

The port of Alpha158 (Qlib, MIT) provides 157 factors. A first study on 515 companies
listed in Paris (2023-12 → 2026-12, horizon 5 sessions, label without look-ahead) finds 83
significant factors after Benjamini-Hochberg correction, dominated by low volatility and
short-term mean reversion.

## Decision

- The factors and the study are exposed as **descriptive research**: vault note
  `RECHERCHE--Alpha158-IC`, route `GET /api/v1/companies/{ticker}/factors`, card on the company
  brief with an explicit warning.
- They do **not** enter the composite score or the recommendations, like the sector
  layer (ADR-013), until an out-of-sample validation (walk-forward, universe without
  survivorship bias, costs and liquidity) has been done.

## Consequences

- No risk of presenting a historical IC as a forecast.
- Documented known biases: survivorship, bid-ask bounce on small caps, correlated
  factors (non-independent tests).
