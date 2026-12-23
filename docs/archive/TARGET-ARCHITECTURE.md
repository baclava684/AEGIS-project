# Target architecture

- **Date**: 2026-12-02 (Phase 4 of the ten-phase plan)
- **State**: the target architecture is being **reached progressively**; this document
  describes the intended state and what is already in place at the end of phases 5–6.

## 1. Overview

The existing 5-stage pipeline remains the backbone; the target architecture
enriches it with three cross-cutting invariants: descriptive diagnostics
separated from scoring, measured chronological validation, and an auditable
learning loop.

```
┌─────────────────────────────────────────────────────────────────┐
│ 1 INGEST    ingestion/validation/historization/anomalies        │
│    quotes_daily (volume included) → marketQuotes → validator    │
├─────────────────────────────────────────────────────────────────┤
│ 2 CONTEXT   Obsidian vault (HUMAN lessons) + company context    │
├─────────────────────────────────────────────────────────────────┤
│ 3 ANALYSIS  7 weighted layers → composite_score [-1,1]          │
│    + DESCRIPTIVE DIAGNOSTICS (ADR-010) — never in the score     │
│    volume · returns · contradiction · divergence ·              │
│    fundamental trend (8 publications) · undervaluation          │
├─────────────────────────────────────────────────────────────────┤
│ 4 FORECAST  Student-t + EWMA λ0.965 + retrospective calibration │
│    P10/P50/P90 · scenarios · epistemics (facts/estimates/       │
│    hypotheses + diagnostics) · invalidations                    │
├─────────────────────────────────────────────────────────────────┤
│ 5 DECISION  validated recommendation + Discord safeguard n≥20   │
└─────────────────────────────────────────────────────────────────┘
         │                                    │
         ▼                                    ▼
   scorecard (learning.js)            measurement bench (benchmark)
   coverage/Brier/pinball             + MAE/RMSE/hit rate/stability
                                       + Sharpe/Sortino/Calmar
                                       + coverage by regime
```

## 2. Separation of responsibilities (target vs actual)

| Block | Target | State |
|---|---|---|
| Ingestion / normalization / validation / historization | Layer 1 + `marketQuotes` + `validator` | ✅ in place |
| Statistical anomalies (volume, returns) | `diagnostics.js`, descriptive | ✅ added (Phase 6) |
| Quantitative analysis | 7 layers, bounded composite | ✅ in place |
| Fundamental analysis | `fondamentaux` layer + `fundamentalTrend` (8 publications) | ✅ extended (Phase 6) |
| "Multi-agent" analysis (independent hypotheses, contradiction, traced synthesis) | `epistemic` block (facts/estimates/hypotheses) + `signalContradiction` | ✅ extended (Phase 6) |
| Probabilistic forecast (horizons, hypotheses, uncertainty, limits) | `forecasting.js` + `ALGORITHM.md` §3–4 | ✅ in place |
| Backtest without real execution | `backtest.js` + synthetic bench; event-driven simulator `simulation/` (research) | ✅ in place; simulator 🧪 experimental |
| Risk (volatility, drawdown, exposure, concentration, correlation) | `portfolio.js` (constrained HRP) + bench metrics | ✅ enriched (Sharpe/Sortino/Calmar) |
| Chronological validation / walk-forward / OOS | profile rebuilt on previously resolved results + half-sample stability + coverage by regime; `simulation/validation.js` for strategies | ✅ measured; strategy protocols 🧪 experimental |
| Regime change detection | `detectMarketRegime` (descriptive) + bench regimes | ✅ in place / measured |
| Auditable learning loop (forecasts → outcomes → errors → reassessment) | `learning.js` + `recalibration.js` + vault | ✅ in place |
| Governance of forecasts and evidence | `forecastTracker.js` + `evidence.js`: chained ledger, untrusted citations, evaluation | 🧪 experimental, not wired into production |
| Ensemble / quant-fundamental hybrids | — | ⏳ roadmap (`LIMITATIONS-ROADMAP.md`) |

## 3. Invariant rules maintained

1. `null` = absent data, never 0 (including in the new diagnostics).
2. Relative URLs on the browser side, no CDN dependency.
3. `HUMAN` vault blocks, Discord threshold n≥20, bounded lessons penalty.
4. Strictly retrospective calibration (no result later than issuance).
5. Descriptive diagnostics **never** in the score (ADR-010, static test).
6. No real financial order possible: backtest and paper trading only.
   The event-driven simulator and the forecast ledger are isolated research
   modules; integrating them into the pipeline requires dedicated validation.
7. `npm run verify:all` green before any commit.

## 4. Accepted residual debt

- The production scorecard (`learning.js`) does not yet have MAE/RMSE/stability;
  the bench measures them first (demonstrated before extension).
- Diagnostics are not persisted in dedicated SQL columns (JSON in
  `epistemic_json` / `model_json` is enough, no migration).
- No model ensemble (mean/median stacking): see roadmap.
