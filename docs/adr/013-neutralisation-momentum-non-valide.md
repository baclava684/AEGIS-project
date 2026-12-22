# ADR-013 — Neutralization of the unvalidated individual momentum

- **Date**: 2026-12-14
- **Status**: accepted
- **Scope**: layer 6 of the forecasting pipeline

## Context

The layer named `secteur` computed `mom30` from the prices of the analyzed
stock, then displayed the number of peers followed without comparing their
returns. It was therefore not sector-based. The measurement report
`docs/BENCHMARKS.md` §7.8 does not demonstrate a robust predictive value for this
tilt: the rank IC is close to zero at all three horizons and the observed
effect depends on the upward drift of the market.

This signal nevertheless entered the production composite score and could
influence the forecast as the only active layer when the other data was
missing.

## Decision

The `secteur` layer is now marked unavailable (`null`) in the pipeline.
It is excluded from the score and reported in `missing_layers`; analyses that
have no other sufficient coverage therefore remain explicitly degraded.
The descriptive momentum diagnostic remains available separately, but does not
confirm a Discord signal or a forecast.

The layer will only be reactivated after:

1. a truly relative sector measure, built from comparable series
   available at the issue date;
2. an independent out-of-sample validation, including bear periods
   and a comparison against a simple baseline;
3. look-ahead tests and an update of the documentation of limits
   and performance.

## Consequences

- The composite score and the forecasts may change compared with previous
  versions; historical results are not recomputed.
- Coverage drops in the absence of other valid layers, which is
  preferable to presenting an individual momentum as sector evidence.
- The Discord safeguard can no longer be corroborated by this missing layer;
  fundamentals or dividends must suffice, otherwise the action is downgraded.
- No real order or automatic promotion is introduced.
