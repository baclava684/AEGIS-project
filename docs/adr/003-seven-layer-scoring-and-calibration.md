# ADR-003: 7-layer model, Bayesian shrinkage for Discord and bounded recalibration

- **Status**: Accepted
- **Date**: 2026-12-01
- **Change**: the production sector layer has been neutralized since 2026-12-14; see ADR-013.

## Context
Recommendations must avoid arbitrariness, overfitting on small samples and community popularity bias.

## Decision
- 7 weighted layers (25 / 12 / 15 / 15 / 10 / 13 / 10 %) with an exponential decay specific to each layer.
- Discord: Bayesian shrinkage toward 0.5 (`p̂ = (k + 20×0,5) / (n + 20)`), total exclusion of contributors with `n < 20`, individual cap of 0.40 of layer 7, and a safeguard forcing a downgrade to `surveiller` if Discord > 35% without corroboration from a hard layer (1, 2 or 6).
- Weight recalibration: strictly blocked while `n < 30` resolved forecasts in the current regime; bounded to ±0.03 per cycle within `[0,05 ; 0,35]`.
- **Revision v2 (2026-12-02)**: recalibration takes into account signal
  strength (`|direction| × intensité × sérieux × confiance de source`), a
  240-day half-life and Bayesian shrinkage toward the base rate; the
  normalization is exact (largest remainders). The forecast moves from a normal
  distribution with a fixed ±1.28 σ band to an EWMA Student-t with horizon
  aggregation and regime-conditioned empirical calibration. The allocation moves
  from an equal-weighted greedy ranking to a constrained HRP. See
  [docs/ALGORITHM.md](../ALGORITHM.md) and `scripts/benchmark-algorithm.js`.
