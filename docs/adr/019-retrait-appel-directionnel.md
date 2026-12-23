# ADR-019 — Withdrawal of the buy/sell directional call (TD-001)

- **Date**: 2026-12-21
- **Status**: accepted
- **Scope**: `src/engine/validator.js` (`applyDirectionalGate`), `src/engine/pipeline.js` (stage 5),
  `src/config.js` (`DIRECTIONAL_SIGNAL_VALIDATED`), report `docs/research/DIRECTION-REPORT-2026-12-21.md`

## Context

The decision stage turned the P50 median into an action: `acheter` if P50 ≥ +4% and confidence
≥ 0.55, `vendre` if P50 ≤ −4%. The 2026-12-21 report (528 Paris stocks, 10 years, point-in-time,
date-block bootstrap) shows that the sign of P50 beats neither chance (balanced accuracy
50.3 / 50.2 / 50.0% at 30 / 90 / 180 days, CI including 50%) nor the best constant rule. The
54-56% "success rate" comes from the fact that the median of a skewed distribution is
mechanically below the reference price when volatility dominates drift.

A buy or sell call shown to the user on this basis is not defensible.

## Decision

- By default, `acheter` and `vendre` become `surveiller`, with `directional_gate.reason` and
  `directional_gate.original_action` in the recommendation (traceability).
- The P10–P90 range, the confidence and the scenarios remain published: their calibration is measured.
- Reactivation: `DIRECTIONAL_SIGNAL_VALIDATED=true` only with a report that meets the exit
  criterion of TD-001 (balanced accuracy whose 95% block CI excludes 50%, timestamped data
  without leakage, bear periods included, comparison with a trivial rule).

## Consequences

- Existing recommendations are not recomputed; new ones no longer issue an unvalidated
  directional call.
- The Discord safeguard is still applied before this safeguard; both reasons are kept.
- The public track record of forecasts always shows the success rate next to the best constant
  rule and the balanced accuracy.
