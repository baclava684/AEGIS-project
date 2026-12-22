# ADR-010: Strictly non-decisional descriptive diagnostics

- **Status**: Accepted
- **Date**: 2026-12-02

## Context

The audit diagnosis (Phase 1) found a total absence of detection of statistical
anomalies, price/fundamentals divergences, contradictory signals and
fundamental trends in `src/engine/`: volumes were stored and read without ever
being analyzed, the `earnings` table was only queried with `LIMIT 1` (no trend
possible), and no robust z threshold existed.
The mission requires these detections without turning the composite score into
a black box: any new signal source not validated experimentally would increase
the risk of over-optimization (changing production behavior without validation
is forbidden).

## Decision

Create a purely descriptive module `src/engine/diagnostics.js` exposing six
diagnostics, with the following guarantees:

1. **No link to the score calculator.** The module imports neither the
   pipeline, nor the forecasting engine, nor `addLayer`; a test
   (`tests/21-diagnostics.test.js`) statically checks this separation. No
   diagnostic enters `composite_score`, the layer contributions or the
   `acheter/vendre/conserver` decision.
2. **`applicable: false` instead of a conclusion without data.** Each
   diagnostic returns a boolean `applicable`; `false` means "not enough data to
   conclude" and never "nothing to report". Missing values remain `null`
   (AGENTS.md convention), never 0.
3. **Exposure at three levels** (additive, non-intrusive):
   - `artifacts.stages.analysis.diagnostics` — full object for the API and
     human review;
   - `forecast.epistemic.diagnostics` — persisted with the forecast
     (`epistemic_json`) for temporal audit;
   - `model_json.diagnostic_flags` — compact ASCII flags
     (`volume_anormal`, `signes_contradictoires`, …) for machine
     querying.
4. **Explicit, documented thresholds**: robust z ≥ 3.5 (normalized MAD),
   contradiction minority ≥ 25% of total weight, 63-day momentum ≥ 5% for
   divergence, P/E < 15 or yield ≥ 4% for undervaluation,
   change ≥ 5% for the earnings trend (≥ 3 publications required).
5. **Purity**: no database reads, no mutation of the inputs
   (checked by JSON snapshot in the tests).

## Consequences

- The diagnostics are visible in the analysis artifact, the epistemic note
  and `model_json`, so a human or a review tool can use them without ever
  skewing a score.
- The gain is **observability**: an analyst sees that a volume is abnormal,
  that the layers contradict each other or that earnings are deteriorating, and
  decides. This is not a demonstrated statistical edge — it is not presented
  as one.
- Any future change that would bring a diagnostic into the score should first
  be validated experimentally (scorecard, OOS) in a separate ADR, in accordance
  with the ban on changing production behavior without validation.
