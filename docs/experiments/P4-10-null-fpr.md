# P4-10 — False positive rate of the discovery engine (null worlds)

Date: December 15, 2026 · script `scripts/benchmark-null-fpr.js` (`npm run benchmark:null-fpr`).

## Protocol

- Synthetic panel **without signal** (`syntheticPanel`, 16 symbols × 420 sessions, `predictive: false`),
  a distinct seed per run (seeds not used by the calibration benchmark).
- Full pipeline unchanged: screening → search (successive halving, budget 8) → independent
  validation (disjoint window, Benjamini-Yekutieli FDR α = 0.10, PSR, PBO, Reality Check p ≤ 0.10).
- Configuration identical to the `benchmark:discovery` §6 benchmark. **No threshold changed** before or after measurement.
- Run-level false positive: at least one "independently validated" candidate in a null world (family-wise
  error rate at run level). Exact 95% Clopper-Pearson CI; Wilson given for comparison.

## Results

| Configuration | Runs | False positives | Rate | 95% Clopper-Pearson CI | Statistical detections (FDR + CI > 0) |
|---|---|---|---|---|---|
| Default (horizon 5, long-only), seeds 1000–1299 | 300/300 | 5 | 1.67% | [0.54% ; 3.85%] | 21/300 |
| "Matched" (horizon 1, long-short, costs 3 + 1 bp), seeds 2000–2299 | 300/300 | 9 | 3.00% | [1.38% ; 5.62%] | 20/300 |

Raw per-run data: `null-fpr-default-2026-12-15.json` (3 workers, 373 s) and
`null-fpr-matched-2026-12-15.json` (442 s). Each of the 5 false positive runs has **one** validated candidate, with Reality
Check p-values between 0.001 and 0.027 and a PBO of 0 or 0.33.

## Side finding

In "matched", run 2233 validates a false positive while PBO and Reality Check are `null` (not
computed: disabled below 8 aligned dates). The validator (`src/engine/discovery/engine.js`, checks
`pbo_ok` and `reality_check`) treats a **missing check as passed**. This behavior was not changed
(it is a methodological decision, to be settled before any real campaign); it is recorded in
`docs/archive/TASK_BACKLOG.md`.

## Option `requireComputableChecks`: paired measurement (same seeds)

| World ("matched" config) | Historical mode | Strict mode | Difference |
|---|---|---|---|
| Null, seeds 2000–2299 | 9/300 = 3.00% [1.38% ; 5.62%] | 8/300 = 2.67% [1.16% ; 5.19%] | −1 false positive: seed 2233, the only case with non-computable PBO/RC; the other 8 identical |
| Injected signal, seeds 3000–3099 | 68/100 = 68.0% [57.9% ; 77.0%] | 68/100 = 68.0% [57.9% ; 77.0%] | 0: same 68 seeds detected |

Files: `null-fpr-matched-strict-2026-12-15.json`, `signal-power-matched-2026-12-15.json`,
`signal-power-matched-strict-2026-12-15.json`. Statistical detections (FDR + CI > 0) are 100/100 in the
world with signal: the gap to 68% comes from the other checks (PSR, PBO, Reality Check, Sharpe after costs).

**Recommendation**: enable `requireComputableChecks` by default. In this measurement, it removes one false positive
without losing any detection. Limit: only one case affected out of 300; the real effect will depend on how often
windows are too short on real data. Enabling the option changes the protocol fingerprint (new runs
re-evaluate their candidates; old ones remain stored).

**Decision (December 15, 2026, user)**: option enabled by default in the engine
(`requireComputableChecks: true`). The script reproduces the old behavior with `--historical`.
A larger campaign was then run to confirm the effect (next section).

## Extended campaign (C), paired — after the decision

| World ("matched" config) | Strict mode (default) | Historical mode | Differing seeds |
|---|---|---|---|
| Null, seeds 10000–10999 | 23/1,000 = 2.30% [1.46% ; 3.43%] | 23/1,000 = 2.30% [1.46% ; 3.43%] | none |
| Injected signal, seeds 30000–30299 | 215/300 = 71.7% [66.2% ; 76.7%] | 215/300 = 71.7% [66.2% ; 76.7%] | none |

Files: `c-null-strict-1000.json`, `c-null-historical-1000.json`, `c-signal-strict-300.json`,
`c-signal-historical-300.json`.

**Honest reading**: over 1,300 additional runs, no case of non-computable PBO / Reality Check occurred;
both modes give exactly the same decisions. The effect seen at 300 runs (one false positive removed) therefore corresponds to
a rare situation, not to a measurable rate gain. Strict mode costs no detection in these measurements and
remains a safeguard for short validation windows (frequent with shallow real data); it is
not presented as a quantified improvement. The false positive rate in the "matched" configuration is estimated at
2.30% [1.46% ; 3.43%], below the nominal level α = 0.10.

## Re-measurement after the PBO fix (P4-12) — 2026-12-15

Same seeds as the extended campaign (null 10000–10999, signal 30000–30299), strict mode, fixed PBO
(all C(S, S/2) combinations):

| World | Before fix | After fix | Differing seeds |
| --- | --- | --- | --- |
| Null (1,000 runs) | 23/1000 = 2.30% [1.46 ; 3.43] | 23/1000 = 2.30% [1.46 ; 3.43] | 0 |
| Signal (300 runs) | 215/300 = 71.67% [66.20 ; 76.70] | 215/300 = 71.67% [66.20 ; 76.70] | 0 |

PBO is identical on all 1,300 runs: with at most 3 finalists, partial enumeration and full
enumeration give the same proportion. The fix matters for campaigns with more finalists, not for this one.
Files: `d-null-strict-pbofix-1000.json`, `d-signal-strict-pbofix-300.json`.

**Insertion order (P4-9 fix of the same day).** `listExperiments` sorted by millisecond timestamp then
by hashed identifier: two writes in the same millisecond changed order depending on execution time.
After switching to insertion order, 100 null seeds rerun (10000–10099) give results identical
field by field to the campaign above: the published figures are not affected.

## Reading

- The earlier finding "0 false positives out of 8 runs" was compatible with this rate: 8 runs could not
  reveal it. The rate **is not zero**.
- The "matched" configuration, used to detect the benchmark's injected signal, has a higher rate
  (3.00%, upper bound 5.62%); the intervals overlap, so the gap is not established.
- Both remain below the nominal level of the tests (α = 0.10): the protocol is conservative in this setting,
  without being error-free. A single validation on real data must therefore still be presented as
  a hypothesis to confirm, never as an established discovery.
- Scope: this synthetic generator and this configuration only; no generalization to the market.

## Reproduce

```bash
node scripts/benchmark-null-fpr.js --runs 300 --concurrency 3 --config default --seed-base 1000 --out docs/experiments/null-fpr-default-2026-12-15.json
```

```bash
node scripts/benchmark-null-fpr.js --runs 300 --concurrency 3 --config matched --seed-base 2000 --out docs/experiments/null-fpr-matched-2026-12-15.json
```
