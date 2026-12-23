# Remaining limitations and roadmap

- **Date**: 2026-12-02 (Phase 10 of the ten-phase plan)
- **Principle**: everything not demonstrated here is explicitly out of
  scope; nothing in this document is presented as operational.

## 1. Demonstrated limitations (with evidence)

| # | Limitation | Evidence / measurement | Impact |
|---|---|---|---|
| L1 | **Walk-forward calibration that does not improve the bench** | 11 configurations tested: all degrade the interval score vs uncalibrated (best: 56.73 vs 56.38 on the old DGP; on the corrected DGP 78.32 vs 65.79). `BENCHMARKS.md` §3.1 | The `CAL_*` defaults remain unchanged; no calibration improvement is claimed |
| L2 | **Under-coverage in the calm regime** | Coverage by regime v2: calm 47.2% / moderate 72.4% / stress 65.3% (`BENCHMARKS.md` §3.1) | The band slides too slowly at the upward volatility transition |
| L3 | **Higher dispersion of risk contributions with HRP** | 6.98 (EW) → 9.42 (constrained HRP), +34.9%, while max RC and volatility fall (`ALGORITHM.md` §10) | No single indicator is sufficient; to be monitored |
| L4 | **Historical bench 100% synthetic** | `synthetic_data: true` in every output of `benchmark-algorithm.js` | **Partly lifted on 2026-12-03**: `scripts/benchmark-real-data.js` measures on 498 real securities (2013-2018), see L10 to L13 |
| L5 | **Only one publication per ticker in the seed** | `fundamentalTrend.applicable === false` asserted in tests/03 | The fundamental trend remains inconclusive as long as the `earnings` history is not actually populated (≥3 periods) |
| L6 | **Production scorecard without MAE/RMSE/stability** | `learning.js` unchanged; the bench measures these metrics first | Extension to be validated separately (rule: no production change without experimental validation) |
| L7 | **No root LICENSE** | `LICENSE-ANALYSIS.md` §3 | Legal decision of the user, not the agent |
| L8 | **Temporal heterogeneity of coverage** | Walk-forward 5 windows (v2): 50.0 / 56.5 / 85.3 / 39.4 / 92.8%, consistency 40% (`BENCHMARKS.md` §3.4) | The gap between halves (8.8 pts) masked much stronger oscillations; none of the 3 models exceeds 2 windows/5 above 70% |
| L9 | **Sharpe gap not established against simple rules** | Overlapping 95% bootstrap CIs: v2 [−0.157; 0.974], inv-vol [−0.200; 0.841], ERC [−0.215; 0.877] (`BENCHMARKS.md` §3.3) | Over 41 windows, the HRP Sharpe advantage over free rules cannot be distinguished from noise |
| L10 | **Survivorship bias of the real dataset** | `all_stocks_5yr.csv` contains only the S&P 500 constituents present at end-2018 (`THIRD_PARTY_NOTICES.md` §5) | The real results (`BENCHMARKS.md` §7.2) are optimistic and not generalizable; a survivorship-free universe is needed for a conclusion |
| L11 | **Single real window, with no bear market** | 2013-02-08 → 2018-02-07: a single bull cycle | No evidence of robustness in a crisis; synthetic DGPs (regimes, GARCH, jumps) are not markets |
| L12 | **Insufficient statistical power at 90 and 180 d** | 11 and 5 independent blocks; p(block) 0.146 and 0.455 | A non-significant gap **does not demonstrate** the absence of a gap; lengthen the history or pool the horizons |
| L13 | **P50 directional rate below chance on real data** | 46.5% / 47.1% / 45.3% at 30 / 90 / 180 d (`BENCHMARKS.md` §7.2) | The composite score is never validated (`compositeScore = 0`); the neutral drift produces a bearish bias. Fixing this requires timestamped fundamental and news data |
| L15 | **The composite score tilt has no demonstrated predictive value** | Rank IC +0.001 / +0.043 / +0.037 (p 0.97 / 0.42 / 0.63); the directional gain reverses when the market falls (`BENCHMARKS.md` §7.8) | **Neutralized on 2026-12-14** by ADR-013: the sector layer is absent from the score as long as a relative sector signal is not validated. Reactivation conditional on the exit criteria |
| L16 | **Simplified, non-integrated event-driven simulator** | `docs/EVENT-SIMULATION.md`: no order book, latency, margin, FX or taxes (the simulated portfolio counts purchase taxes, `docs/PURCHASE-TAXES.md`); adjusted prices required upstream | The results are research diagnostics; no production integration or claim of profitability |
| L17 | **Forecast ledger not fed by production** | `forecastTracker.js` is standalone and tested, but no real forecast is recorded in it yet | The usefulness of the tracking remains to be demonstrated on real matured forecasts, without changing the production model |
| L14 | **v2 advantage specific to one DGP** | v2 beats the old rule on 10/12 seeds under regimes, 3/12 under GARCH, 5/12 under jumps; never significant (`BENCHMARKS.md` §7.1) | Do not present v2 as superior in absolute terms; the real gap at 30 d (p 0.001) is the only independent evidence |

## 2. Accepted structural limitations

- **No prediction of unannounced breaks**: no model anticipates an
  unforeseen regime change (`ALGORITHM.md` §10).
- **Retrospective backtest**: inherent look-ahead bias; replaces neither
  extended paper trading nor real OOS validation.
- **Obsidian as a knowledge base**: the vault is a source of *history keeping*,
  not a source of *truth*; the `HUMAN` blocks are the only truly
  reliable part, the rest is reconstruction (`AGENTS.md` §3).
- **Discord as evidence**: Discord forecasts are only scored at
  n ≥ 20 with attestation; below that, no statistic is produced
  (anti-noise threshold, not a guarantee of quality).
- **Zero dependencies**: everything is written by hand (statistics, calibration,
  HRP): maximum maintainability, but no "battle-tested library"
  behind each formula. The tests (274 as of 2026-12-03) carry this
  responsibility.
- **Composite score not validated** (L13): the predictive quality of the
  directional signal is not measured anywhere, for lack of timestamped fundamental
  and news data in the repository. The bench measures the **distribution**
  (coverage, interval score), not the **direction**.

## 3. Rejected features (and why)

| Feature | Reason for rejection |
|---|---|
| Real orders / trading connector | **Forbidden by the mission**, no exception |
| Integration of Backtrader code (GPL-3.0) | GPL contamination; zero dependencies |
| Integration of StockSharp code | Proprietary EULA |
| Multiple LLM agents such as TradingAgents | Runtime dependency + unbounded cost + no tests on their side + ban on changing model behavior without validation |
| "Forced" calibration to inflate the bench | The data says the opposite; forcing it would be a false demonstration |
| Dedicated SQL persistence of diagnostics | `epistemic_json`/`model_json` are enough; migration = risk without value |
| Model ensembles (mean/median blending) | Requires multiple real data and an independent OOS, not demonstrable here |
| Alternative volatility estimators (fast EWMA, HAR-RV, GARCH, reversion, floor) | **Tested on 2026-12-03** on real data and 3 DGPs × 12 seeds: none beats the current estimator robustly (`BENCHMARKS.md` §7.4) |
| Reactivation of the regime multiplier (`crise`/`expansion`) | Dead code removed (A3): the regimes produced by `detectMarketRegime` do not match; reintroducing a regime effect requires dedicated validation |
| Keyless LLM engine active by default | Egress to unauthenticated third parties, non-reproducible tilt, no measured gain; `ENABLE_LLM=false` by default (A9) |
| Scorecard extended at the same time as the bench | Extending a measurement artifact consumed by 3 tests without separating validation = methodological debt |

## 4. Prioritized roadmap

### Short term (next iteration)

1. ~~**Fix L2**~~ — **RECLASSIFIED on 2026-12-03**: under-coverage in the
   calm regime is a single-seed artifact (77.5% on average over 12
   seeds). 8 alternative volatility estimators were tested
   (`scripts/experiment-volatility.js`): **none wins robustly**,
   the current estimator is kept. The real issue is the unannounced regime
   transition, which is a matter of detection and not of the estimator.
2. **Extend the scorecard** (L6): MAE/RMSE/hit rate/stability in
   `learning.js` with migration of the tests/05, 16, 20 assertions, a separate
   effort, tested in isolation.
3. **Populate the `earnings` history** (L5): import ≥3 real periods
   attested by an authorized connector to make `fundamentalTrend`
   applicable in production.
4. **Calibration**: either accept L1 as a documented default, or test
   (dedicated experiment) a shrinkage of `interval_scale` toward 1 when nEff is
   low, never wired in without figures.

### Medium term

5. **Cross-validation on real data**: the
   Vibe-Trading methods (permutation p-values, Sharpe bootstrap CI, MIT)
   are now **coded in the bench** (`scripts/benchmark-algorithm.js`,
   see `BENCHMARKS.md` §3.3); what remains is applying them to the
   real forecasts accumulated in the scorecard.
6. ~~**Improved regime change detection**~~ — **DONE**:
   Schmitt hysteresis (Vibe-Trading concept, MIT) coded in
   `detectMarketRegime` (`src/engine/forecasting.js`), 30–38% dead band,
   tested in `tests/20-algorithm-core.test.js`.
7. **Light ensembles**: compare median vs mean of the P10/P50/P90 scenarios,
   only if a real OOS justifies it.
8. **Extended paper trading**: log forecasts under real conditions
   without execution, for a true non-synthetic reliability curve;
   use the simulator run cards and the chained ledger, without wiring in
   any real order or automatically changing the model.

### Long term

9. **Measured quant/fundamental hybrid**: assess the contribution of the fundamental
   diagnostics (`fundamentalTrend`, `undervaluationSignal`) as *features*
   of a dedicated experiment, never directly in the score.
10. **Plugin architecture** (LEAN concept): make the layers of the
    ANALYSIS stage replaceable by configuration if the need arises.
11. **LICENSE**: the user's decision, `LICENSE-ANALYSIS.md` provides
    the compatibility analysis.

## 5. Exit criteria for each limitation

| Limitation | Closing condition |
|---|---|
| L1 | A configuration wins the interval score vs uncalibrated on ≥2 DGPs, with OOS, otherwise stays open |
| L2 | Calm regime coverage ≥ 60% without degrading the overall interval score by > 5% |
| L3 | RC dispersion ≤ that of EW, or documented justification |
| L4 | Reliability curve on real attested forecasts (n ≥ 100), **partly lifted**: real bench of 498 securities, but with survivorship (L10) |
| L10 | Real universe without survivorship bias, or demonstration that the v2/old ranking is invariant to the removal of delisted securities |
| L11 | Real period covering at least one bear market (2007-2009 or 2020) with licensed data |
| L12 | p(block) < 0.05 on ≥ 20 independent blocks at 90 d |
| L13 | Directional rate > 50% with block CI excluding 50%, on timestamped data without leakage |
| L15 | **Already neutralized** by ADR-013; closure only after OOS validation of a true relative sector signal on ≥ 2 horizons, stable in a bear market |
| L14 | Significant v2 advantage (p(block) < 0.05) on ≥ 2 DGP families |
| L5 | ≥3 attested `earnings` periods per ticker in the database |
| L6 | Scorecard extended, 3 test suites updated, `verify:all` green |
| L8 | Coverage in each walk-forward window between 60% and 90% (consistency ≥ 80%) on ≥2 DGPs |
| L9 | Non-overlapping Sharpe bootstrap CIs, or documented abandonment of the Sharpe criterion in favor of the pair (RC dispersion, turnover) |

## L18 — V8 document intelligence (2026-12-14)

Implemented: SEC insiders, opt-in HATVP political catalog/human US import,
local non-fictitious rankings, cross-referenced timeline and laboratory interface.
The tests certify neither the financial data nor the reuse rights.

Still not delivered: AMF/FR/EU insider transactions, House/Senate PDF/OCR scraper,
detailed HATVP XML content, exhaustive NASDAQ/Euronext screener, independent
reconciliation of identities/sources, cross-source alerts and predictive validation.
SEC amendments are not consolidated and the exact acceptance timestamp is not
kept. The modules do not form a historical point-in-time dataset.
Producing market orders remains out of scope: no financial execution.

See `docs/V8-DELIVERY.md`, `docs/INSIDER.md`, `docs/POLITICAL-DISCLOSURES.md`,
`docs/MARKET-MOVERS.md`, `docs/CROSS-REFERENCING.md` for details.
