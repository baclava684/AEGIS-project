# Session notes — audit and work (2026-12-03)

Working file: progress, decisions, remaining tasks. Consolidated in
`docs/AUDIT-2026-12-03.md` and `docs/BENCHMARKS.md` §7.

## Verified starting state (not assumed)

- `npm test`: **200 tests, 23 suites, 0 failures**, 46.3 s (Node v22.22.3).
- `npm run benchmark:algorithm`: 12.0 s, reproduces **exactly** the documented
  figures (seed 20261202): coverage 64.66 %, interval score 65.7875.
- Repository: 1 single commit (`e0eb9ec`, merge of PR #17), ~18,079 lines in `src/`,
  7,665 lines of tests, 0 runtime dependencies.
- Existing docs: `AUDIT-INITIAL`, `RESEARCH-SIX-REPOS`, `LICENSE-ANALYSIS`,
  `TARGET-ARCHITECTURE`, `PLAN-PRISE`, `BENCHMARKS`, `ALGORITHM`,
  `MAINTENANCE`, `LIMITATIONS-ROADMAP`, 10 ADRs.

## Audit findings

Details and measurements: `docs/AUDIT-2026-12-03.md` (A1 to A10). Summary:

| # | Finding | Status |
|---|---|---|
| A1 | `src/engine/quant/` (4,600 lines) orphaned, undocumented | **partly corrected** — `risk.js`/`varbacktest.js` in production via `riskModel.js`; `timeseries.js`/`linalg.js` used by the volatility experiment |
| A2 | MIT / BSD-3 licence texts absent from the repository | **corrected** — `THIRD_PARTY_NOTICES.md` |
| A3 | `regimeMultiplier`: dead code (regimes that do not exist) | **corrected** — removed, regression test |
| A4 | Benchmark without independent observations; invalid p-values | **corrected** — block inference (`validation/metrics.js`), robustness bench |
| A5 | “v2 beats the old rule” true on one DGP only | **documented** — 10/12 seeds under regimes, 3/12 under GARCH, 5/12 under jumps |
| A6 | “Under-coverage in a calm regime” = seed artefact | **documented** — 77.5 % on average over 12 seeds; real defect = unannounced transition |
| A7 | Composite score never validated (`compositeScore = 0`) | **open** — real directional hit rate 45–47 %; requires timestamped fundamental data |
| A8 | Layer 6 “sector” = the stock’s own momentum | **open** — not validable without sector data |
| A9 | LLM engine active by default (data leak to third parties) | **corrected** — `ENABLE_LLM=false` by default |
| A10 | `buildMarketFeatures` in O(n² log n) | **corrected** — 11.41 → 1.66 ms, bit-identical output |
| A11 | Drawdown constraint inverted (`proposeStrategy`) | **corrected** — 5 % max drawdown → cap 21 % (45.5 % before) |
| A12 | Selection correlation paired by index, not by date | **corrected** — `alignedCorrelation` on common dates |
| A13 | Published position cap ≠ applied cap | **corrected** — effective cap published + disclosure |
| A14 | Macro signal with a future period accepted (look-ahead) | **corrected** — future or non-calendar periods rejected |

## Measured results (2026-12-03)

### Robustness — `scripts/benchmark-robustness.js` (12 seeds × 3 DGPs)
- Regimes: v2 72.07 ± 11.25 % / IS 74.40; old 63.64 ± 11.63 % / IS 79.55;
  v2 wins 10/12, median p(block) 0.3696, significant 1/12.
- GARCH: v2 80.80 ± 4.89 / 42.97; old 80.90 ± 5.88 / 42.84; v2 wins 3/12.
- Jumps: v2 74.91 ± 7.21 / 60.58; old 75.73 ± 10.44 / 60.70; v2 wins 5/12.
- Calibrated (walk-forward): stabilises coverage under regimes
  (78.70 ± 5.14 %) but degrades IS under GARCH (47.38) and jumps (65.19).

### Real data — `scripts/benchmark-real-data.js` (498 stocks, non-overlapping)
- H30: v2 82.14 %, IS 28.399; old IS 30.837; ΔIS −2.3984, p 0.001.
- H90: v2 82.53 %, IS 49.113; old IS 55.607; ΔIS −6.3455, p 0.1459.
- H180: v2 84.19 %, IS 70.662; old IS 92.059; ΔIS −21.049, p 0.4545.
- P50 direction: 46.47 / 47.09 / 45.32 % — below chance.
- Real walk-forward calibration: ΔIS +0.023 (p 0.93) at 30 d;
  −1.087 (p 0.53) at 90 d; coverage 80.92 % / 82.14 %.

### Volatility estimator experiment — `scripts/experiment-volatility.js`
- 8 alternatives tested (EWMA 0.94/0.90, long 780 d, mean reversion ρ 0.97/0.98,
  HAR-RV, GARCH, floor) on real data (30/180 d) and 3 DGPs × 12 seeds.
- **No estimator robustly beats v2**: the significant gains observed on one DGP
  are contradicted on the others or on real data.
- Decision: v2 estimator kept. Fallbacks counted (HAR 653, others 125–141).

### Risk model — `src/engine/riskModel.js`
- Rolling historical VaR (250 d, 95 %) + Kupiec / Christoffersen / conditional
  coverage / traffic-light zone; exposed in
  `methodology.risk_metrics.var_model_validation`.
- Gaussian iid: 58 exceedances / 1,250 (expected 62.5), Kupiec p 0.55.
- Volatility × 5 in sample: 90 / 1,250, Kupiec p 0.0008 → rejected.
- 5 tests, including a no-leakage test (a shock at `t` does not enter the VaR judged at `t`).

### Performance
- `buildMarketFeatures`: 11.406 → 1.664 ms/call (600 rows); 35 feature sets
  pinned, SHA-256 `19adeb93…3092` unchanged.
- Historical benchmark: 12.0 s → 3.3 s. Real bench with identical configuration:
  H30 191.0 → 33.0 s; H90 61.2 → 10.6 s; H180 27.6 → 4.7 s (total 279.8 → 48.3 s).
- The generator in `validation/synthetic.js` is **bit-for-bit identical** to the one in
  `scripts/benchmark-algorithm.js` (verified by direct comparison of the
  6 stocks, 1,072 sessions, first close SYN1 = 137.481).

### Predictive value of the composite score tilt — `scripts/experiment-signal.js`
- Real (498 stocks): ΔIS +0.213 (p 0.097) at 30 d, +0.011 (p 0.97) at 90 d,
  +0.316 (p 0.50) at 180 d → no effect on the interval score.
- Rank IC tilt → return: +0.001 (p 0.97) / +0.043 (p 0.42) / +0.037
  (p 0.63) → no ranking.
- Directional hit rate: +5.8 pts (p 0.0075) at 30 d, +11.1 pts (p 0.0039) at 90 d,
  but balanced accuracy **reverses** on bearish dates
  (57.2 → 49.7 %), and the “always bullish” rule (59–66 %) dominates all
  models.
- Synthetic without momentum: mean IC +0.005 / +0.016 / −0.000; balanced
  accuracy +1.7 / +2.2 / −2.4 pts → gaps of the same magnitude with no signal.
- Conclusion: no demonstrated predictive value; `compositeScore = 0` is
  justified in the bench; no production change.

### Strategy risk constraints
- A11: requested position cap 21 / 23.33 / 35 / 45.5 / 45.5 % for drawdown
  targets of 5 / 10 / 15 / 25 / 35 % (before: 45.5 / 45.5 / 35 /
  21 / 21 %).
- A12: correlation on common dates (−1 on the constructed case) instead of
  index pairing (+1).
- A13: effective cap published (25 % when 21 % requested with 4 positions) +
  disclosure.
- `tests/34-strategy-constraints.test.js`: 3 tests, fail against the previous behaviour.

### Test suite
- `npm test`: **231 tests, 23 suites, 0 failures** (200 at session start).
- `npm run check:syntax`: OK (107 JS files + `aegis.html`).
- `npm run check:contracts`: OK (11 WCAG pairs, 15 docs).

## Decisions

1. **Volatility estimator v2 kept** — no alternative wins on ≥ 2 test grounds.
   Negative result published.
2. **Calibration not enabled by default** — stabilises coverage under
   regimes, neutral on real data, degrades IS under GARCH/jumps.
3. **LLM disabled by default** — egress to unauthenticated third parties,
   non-reproducible tilt, no measured gain. Re-enabling = user decision.
4. **Dead code removed rather than reactivated** (A3) — no model change without
   experimental validation.
5. **Real CSV not committed** — `data/external/` added to `.gitignore`; JSON
   reports archived in `docs/benchmarks/`.
6. **No root LICENSE** — legal decision for the user.

## Remaining tasks

1. [ ] Resynchronise `README.md`, `ARCHITECTURE.md`, `TESTS.md`,
       `RESEARCH-SIX-REPOS.md`, `LIMITATIONS-ROADMAP.md` (test counts, new
       modules, robustness limits).
2. [ ] Finish the audit reading: `strategies.js`, `diagnostics.js`,
       `learning.js`, ingestion, db, scheduler, security, API/web.
3. [x] A7: predictive value of the tilt measured (`experiment-signal.js`) —
       **negative**: zero IC, directional gain explained by the market drift.
       Remains open: a composite score based on timestamped fundamental and
       news data (absent from the repository).
4. [ ] A8: layer 6 — correct only if verifiable sector data becomes available.
5. [ ] Verify the research on the 6 repositories (counts, architectures) and
       complete `RESEARCH-SIX-REPOS.md`.
6. [ ] Full `npm run verify:all` after documentation resynchronisation.
7. [ ] Final audit.

---

## Continuation 2026-12-03 — branch `arena/1e360d95`

### Completed and verified

- Forecast harness: alignment by effective date, counted exclusions, rejection of
  non-chronological series, bounded context without `rows`/`start`, zero
  direction excluded from pairs, causal regimes added.
- `scripts/experiment-signal.js`: removal of the direct reading of the future;
  realised value attached from the scored records. Control synthetic run succeeded.
- New independent event-driven simulator (`src/engine/simulation/`): deferred
  execution, costs/liquidity, targets/orders, risk, metrics,
  baselines, walk-forward, OOS, sensitivities, ablation, regimes, bootstrap and
  run cards. No real orders.
- Governance: `forecastTracker.js` (chained ledger, controlled resolution,
  evaluation, atomic persistence) and `evidence.js` (untrusted evidence,
  citations, secret masking).
- Reproducible synthetic bench: `scripts/benchmark-simulation.js`, report
  `docs/benchmarks/event-simulation-synthetic.json`.
- Documentation: `EVENT-SIMULATION.md`, `FORECAST-GOVERNANCE.md`,
  `AUDIT-ADDENDUM-2026-12-03.md`, ADR-011/012, TESTS/README/MAINTENANCE/
  TARGET-ARCHITECTURE/LIMITATIONS/BENCHMARKS updated.
- `npm run verify:all`: syntax 122 files OK, contracts OK, **274 tests,
  23 suites, 0 failures**, build OK, E2E smoke OK.

### Remaining (not claimed)

- Run the real bench once `data/external/all_stocks_5yr.csv` is available
  (absent here); do not extrapolate the synthetic results.
- Extend the simulator bench to several DGPs/seeds and to a significance test
  between strategies, without selecting the best backtest.
- Feed the ledger with real matured forecasts; then decide, on evidence,
  whether to integrate into the pipeline. Production unchanged.
- Re-verify the revisions/licences of the six repositories if code integration
  is considered; the existing documents remain the reference, but this
  session did not re-clone the external repositories.

---

## Maintenance update — 2026-12-14

- `src/engine/research/validation.js` now rejects bars with invalid, duplicate or
  non-chronological dates; regression test added.
- The `secteur` score layer has been neutralised in the pipeline: an individual
  momentum is no longer presented as a sector signal nor passed to the score.
  Decision and reactivation criteria: `docs/adr/013-neutralisation-momentum-non-valide.md`.
- A targeted ESLint check (`no-undef`, unused variables and selected static
  errors) has been added with `eslint` and `globals` as development
  dependencies, locked by `package-lock.json`. CI installs via
  `npm ci` before `verify:all`.
- The check also exposed a `momentumScore` export that called a non-existent
  function; the implementation now honours `lookback` and `skip`, with tests for
  insufficient history and invalid parameters.
- Several dead imports, variables and functions have been removed; the floating
  tenors test has been made unambiguous, and an accrued-interest test has been
  added.
- Licence: the repository still has no root-level general licence. The README and
  the licence analysis state this explicitly; the decision rests with the owner.
- Verification: `npm run verify:all` — **330 tests, 0 failures**, syntax, lint,
  contracts, build and smoke passed; about 72 s in this environment.
