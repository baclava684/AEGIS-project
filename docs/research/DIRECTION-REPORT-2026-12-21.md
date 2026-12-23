# Report TD-001 — Does the directional signal beat chance? (2026-12-21)

**Short answer: no.** Over 10 years of prices for 528 Paris-listed companies, the direction of AEGIS's
P50 median (up or down relative to the reference price) beats neither chance nor a constant
rule, at all three horizons. The P10–P90 range, however, is correctly calibrated.

Applied consequence (ADR-019): the forecast no longer produces an `acheter` or `vendre` call as long as
no directional signal has been validated. Only the range is published.

## 1. Protocol

| Item | Value |
|---|---|
| Script | `scripts/experiment-signal.js --db data/aegis.db --horizons 30,90,180 --iterations 2000` |
| Raw result | `data/research-artifacts/direction-db-2026-12-21.json` (data sha256: `1735bd19…`) |
| Data | `quotes_daily` excluding demo: 528 stocks, 2016-12-19 → 2026-12-18, raw closes |
| Breaks | series cut at any move > ×2.5 in one trading session (production rule `BREAK_LOG_RETURN`): 116 cuts, 565 series |
| Point-in-time | each forecast uses only closes ≤ issue date (harness `runForecastEvaluation`) |
| Dates | spaced one horizon apart (no overlap): 76 dates at 30 d, 25 at 90 d, 12 at 180 d |
| Chance test | **balanced accuracy** (mean of recalls on up and down outcomes): equals 50% for any constant or random rule, whatever the base rate |
| Trivial rule | best constant rule chosen after the fact on the sample (favorable to the trivial rule) |
| Uncertainty | block bootstrap over dates (2,000 draws, fixed seed), 95% CI |

Models compared (only the composite score varied, everything else equal):

| Model | Role |
|---|---|
| `neutre_couv` | **current production model** when only quotes are available (ADR-013) |
| `neutre` | same model, signal coverage 1 (benchmark reference) |
| `momentum` | former 30-session momentum tilt, removed from production by ADR-013 |
| `momentum_couv1` | that tilt at full strength |

## 2. Results

### 2.1 The production model does not beat chance

| Horizon | Balanced accuracy | 95% CI | Hit rate | Best constant rule | Gap | 95% CI |
|---|---|---|---|---|---|---|
| 30 d | 50.34% | [49.77 ; 50.86] | 54.07% | 54.29% (always down) | −0.21 pt | [−0.97 ; +0.45] |
| 90 d | 50.24% | [49.37 ; 50.98] | 55.93% | 56.38% | −0.45 pt | [−1.74 ; +0.53] |
| 180 d | 49.99% | [48.84 ; 51.21] | 55.82% | 56.64% | −0.83 pt | [−3.56 ; +0.63] |

The 54 to 56% hit rate is misleading: the model calls a fall in 94 to 95% of cases
(32,447 down calls out of 34,693 at 30 d; 94.6% at 90 d; 93.9% at 180 d). This is not a forecast but a mechanical effect: the
median of a log-normal (or Student) distribution is below the reference price whenever the
drift is small relative to volatility (`μ < σ²/2`). Since the sample leans downward (44% rises at
30 d, raw prices excluding dividends), "always down" does just as well, and even slightly better.

### 2.2 The momentum tilt removed by ADR-013 was harmful at 30 days

| Horizon | Effect on direction (momentum − neutre_couv) | p (block permutation) | Effect on interval score | p |
|---|---|---|---|---|
| 30 d | −2.3 pts | 0.022 | +0.19 (worse) | 0.024 |
| 90 d | −1.2 pt | 0.47 | −0.11 | 0.67 |
| 180 d | −1.0 pt | 0.55 | +0.18 | 0.84 |

ADR-013 is confirmed on an independent sample (Paris, 10 years, two bear markets): the tilt
significantly degraded the forecast at 30 days.

### 2.3 A lead, not a result: relative ranking at 90 days

The cross-sectional rank IC of 30-session momentum against the future return is **+0.044 at 90 days**
(positive on 80% of dates, block sign test p = 0.008 over 25 dates) and +0.058 at 180 days
(p = 0.068, 12 dates); it is zero at 30 days (−0.012, p = 0.21). It is a **ranking** signal
between stocks, not of absolute direction, consistent with the literature on cross-sectional momentum. It
is not enough: 25 dates, 12 tests run in this report, current universe (survivorship bias), test
not pre-registered. It justifies a pre-registered test on a point-in-time universe (ADR-013, criterion 1),
not a reactivation.

### 2.4 The P10–P90 range is calibrated

Observed coverage of the nominal 80% interval: 81.5% (30 d), 80.6% (90 d), 77.3% (180 d)
for `neutre`; 83.7 / 82.9 / 79.7% for `neutre_couv`. The range remains publishable; its slight
under-coverage at 180 days is consistent with TD-003/TD-006.

## 3. Fix made to the script

`directionalSummary` read the direction of the call from the capture of the `neutre` model for **all**
models: the per-direction accuracies of the other models (including those published in `docs/BENCHMARKS.md`
§7.8) mixed two models. The direction is now read from the record of the model being evaluated
(`p50 > reference_price`). Overall hit rates and permutation tests were not
affected; the per-model balanced accuracies in §7.8 must be reread in light of this report.

## 4. Decision (ADR-019)

1. **Removal of the directional call**: `acheter`/`vendre` → `surveiller` with an explicit reason
   (`directional_gate` in the recommendation), by default. Can be re-enabled only through
   `DIRECTIONAL_SIGNAL_VALIDATED=true`, backed by a new report that meets the TD-001 exit
   criterion (block CI of balanced accuracy excluding 50%, timestamped data, no leakage).
2. **Kept**: P10–P90, confidence, scenarios, invalidation, information layers (descriptive).
3. **Public track record**: the directional hit rate is always shown next to the best
   constant rule and the balanced accuracy, never alone.

## 5. Limits

- Raw prices (not adjusted for dividends): the upward base rate is underestimated by roughly the
  dividend yield; this does not affect balanced accuracy, which does not depend on the base rate.
- Current universe: delisted stocks are absent (survivorship bias).
- Only quotes feed the evaluated score: the fundamental, news and
  insider layers have no timestamped history in the database and remain unvalidated (TD-001 stays open for them).
- 12 and 25 dates at 180 and 90 days: limited power; "does not beat chance" means "no
  detectable effect larger than ~1 point", not "zero effect proven".
