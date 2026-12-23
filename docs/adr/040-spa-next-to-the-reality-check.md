# ADR-040 — SPA test next to the Reality Check, for information only

- **Date**: 2026-12-23
- **Status**: accepted for the measurement; replacing the Reality Check is left to the owner

## Context

The discovery engine tests several candidates, so the best one can look good by luck. White's Reality Check (2000) protects against this, and a
candidate is validated only if its p-value is at most 5%.

This test compares raw returns. A few bad and volatile candidates are enough to make it blind to a good one. Hansen (2005) described the
problem and corrected it with the SPA test. It was found here by comparing AEGIS with the Python library `arch`.

## Measurement

Reproducible: `node scripts/benchmark-reality-check.js` (1,000 synthetic runs per line, 5% level).

| Situation | Reality Check | SPA |
|---|---:|---:|
| **No signal** (should be about 5%) | | |
| 3 candidates | 5.4% | 5.8% |
| 3 candidates, fat tails and autocorrelation | 9.0% | 7.6% |
| 20 candidates | 5.0% | 4.5% |
| 20 candidates, 17 of them bad and volatile | 0.0% | 3.8% |
| **One real signal** (higher is better) | | |
| 3 candidates | 67.5% | 64.1% |
| 3 candidates, fat tails and autocorrelation | 31.4% | 25.3% |
| 20 candidates | 88.6% | 88.4% |
| 20 candidates, 17 of them bad and volatile | **0.0%** | **94.0%** |

On the discovery engine itself (`scripts/benchmark-null-fpr.js`, 40 synthetic worlds of each kind, seeds from 3000):

| World | Reality Check ≤ 5% | SPA ≤ 5% |
|---|---:|---:|
| With a signal | 25 of 40 | 40 of 40 |
| Without a signal (38 computable) | 3 of 38 | 0 of 38 |

Between comparable candidates the Reality Check is as good, even slightly better. SPA is not better everywhere.

## Decision

1. Compute SPA next to the Reality Check and store its p-value with each validation (`superior_predictive_ability`, `informative_only: true`).
2. **Do not use it to accept or reject.** Replacing the Reality Check would let more candidates through. This is a change of a safeguard, which
   belongs to the owner, and the evidence above is synthetic.
3. Independent implementation from the article, without dependency. `arch` is only a reference: its p-values are frozen in a fixture (tests 162).

## Consequences

- No decision changes: on the 80 worlds above, results are identical to the previous version.
- To replace the Reality Check later: compare both on real, point-in-time data first, then change `independentValidationChecks` and the protocol
  fingerprint, so that earlier validations are not mixed with new ones.
- Both tests exceed 5% with fat tails and autocorrelation. A block length adapted to the data (Politis and White, 2004) is a lead, not tested.
