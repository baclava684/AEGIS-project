# ADR-018 — Bias audit (look-ahead, recursive warm-up): freqtrade method reimplemented

- **Date**: 2026-12-21
- **Status**: accepted
- **Scope**: `src/engine/research/biasAudit.js`, `scripts/audit-bias.js` (`npm run research:bias-audit`), `tests/107-bias-audit.test.js`

## Context

freqtrade (<https://github.com/freqtrade/freqtrade>) offers two checks useful to any quantitative
research engine: `lookahead-analysis` (does a value computed at t change when the bars after t are
removed?) and `recursive-analysis` (does the last value of an indicator depend on the length of
history loaded?). AEGIS only had case-by-case no-leak tests
(walk-forward, `forecastTracker`), no generic check of columns.

freqtrade is distributed under **GPL-3.0**. Copying or porting its code would force distributing
AEGIS (MIT) under GPL-3.0. The rest of the freqtrade stack (crypto order execution bot, exchange
management, profit-oriented hyperopt) does not match the scope of AEGIS, which does not execute
orders.

## Decision

- **Clean-room reimplementation** of both protocols, from their public description
  only; no line of freqtrade code is read for the writing or reused. The module therefore
  does not appear in the inventory of derived portions in `THIRD_PARTY_NOTICES.md` (§1), which
  only mentions the inspiration.
- Adaptation: the audit covers numeric columns produced by a pure function
  `compute(slice)` (no backtest or signals). Missing values (`null`/`NaN`) stay
  missing; a value present on the full series but absent on the truncated series is a
  look-ahead.
- The check script exits with code 1 if a look-ahead is detected. It is wired into
  `npm run verify:all` (step `check:bias`, deterministic synthetic series), so it is run by CI
  (`.github/workflows/ci.yml`) and by the local protocol of AGENTS.md §4.

## Initial finding (synthetic series of 1,000 sessions)

- No look-ahead in the 7 technical indicators or in the 157 Alpha158 factors.
- Stable warm-up (gap < 0.1%): SMA/Bollinger 20 sessions, EMA 20 ≈ 40, RSI 14 ≈ 80,
  MACD (12, 26, 9) ≈ 150. However, `src/engine/chartSeries.js` computed the indicators on the
  displayed window only: the first few dozen sessions of RSI/MACD on the chart were therefore approximate.
  **Fixed**: `INDICATOR_WARMUP_SESSIONS = 150` earlier sessions are loaded, the indicators
  computed on that history and then cut to the window; `meta.indicator_warmup_sessions` exposes
  the actual warm-up and a warning reports a partial warm-up. Regression test:
  `tests/99-chart-ai-usage.test.js` (values stable to 0.1% between windows of 30 and 200 sessions).

## Consequences

- Any new indicator or factor can be audited in one line in a test.
- Limit: the audit detects a gap, not its cause; a non-deterministic indicator (unseeded randomness)
  would be wrongly reported.
