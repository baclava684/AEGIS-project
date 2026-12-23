# Maintenance and evolution guide

- **Date**: 2026-12-02 (Phase 9 of the ten-phase plan)
- **Audience**: human maintainer or agent working on this repository.
- **Scope**: evolve the code without breaking the invariants;
  day-to-day operations are in `RUNBOOK.md`.

## 1. Non-negotiable protocol (AGENTS.md reminder)

1. Read `AGENTS.md` (conventions, invariants, report format).
2. `npm ci` to install the locked development tools, then `npm run verify:all` **green** before any commit:
   syntax → ESLint → types → contracts → tests → build → smoke.
3. Final report in **7 sections** (changes / tests / incomplete /
   autonomy / access / default decisions / risks).
4. Documentation and UI in **English by default** (French stays selectable in the
   interface settings); `null` (never 0) for missing data; relative URLs on the browser side.

## 2. Where to change what

| Goal | File(s) | Known pitfall |
|---|---|---|
| New statistic | `src/engine/statistics.js` | Pure functions, `null` if the sample is too small, test in `tests/20` |
| Forecasting behavior | `src/engine/forecasting.js` | No data later than `now`; EWMA shared through `ewmaVariance` (do not re-code it inline) |
| Calibration | `src/engine/calibration.js` | Strictly retrospective; `targetCoverage` bounded [0.5; 0.98] |
| Types (`npm run check:types`) | JSDoc in `src/risk`, `src/paper`, `src/http`, `src/security`; rows in `src/db/rows.js` | No `any`, no `@ts-ignore`. A value from a request is `unknown` until checked (ADR-028) |
| Function too complex (ESLint `complexity`) | `config/complexity.json` | Split it; the numbers only go down. After a simplification: `npm run check:complexity -- --tighten` |
| Layer score | `src/engine/pipeline/layers.js` (`LAYER_SIGNALS`, `weighLayer`; `DEFAULT_LAYERS` in `seed.js`) | Sector layer neutralised per ADR-013; never feed a diagnostic into the composite (ADR-010) |
| Descriptive diagnostics | `src/engine/diagnostics.js` | **Never** import pipeline/forecasting; always expose `applicable` |
| Measurement metrics | `scripts/benchmark-algorithm.js` | Frozen seed; adding a metric = neutral control required (§4) |
| Costs / execution | `src/engine/backtest.js`, `strategies.js`, `portfolio.js` | Fees/slippage always modeled; no real order |
| Event-driven simulator | `src/engine/simulation/*` | Decision at `t`, execution at `t+1`; no real order; tests 35 |
| Strategy validation | `src/engine/simulation/validation.js` | Chronological splits, embargo, OOS, costs, ablation; tests 36 |
| Forecast ledger | `src/engine/forecastTracker.js` | Append-only, assumptions/uncertainty/limitations mandatory, no early resolution; tests 37 |
| External evidence | `src/engine/evidence.js` | Untrusted content, never an executed instruction; secrets masked on a best-effort basis |
| Forecasting harness | `src/engine/validation/harness.js` | Alignment by effective date; bounded context without `rows`/`start`; tests 32 and 36 |
| Scorecard | `src/engine/learning.js` | Changing a metric consumed by tests/05, 16, 20 requires a separate validation |
| SQL schema | `migrations/NNN_*.up.sql` + `.down.sql` | Never a migration without `.down`; re-read `DEPENDENCIES.md` |
| API contracts | `openapi.yaml` | Added response fields are additive; error code changes are not |

## 3. Adding a typical feature

1. **Specify** in the right document (ALGORITHM.md for the math,
   ADR for a structural decision, this guide for operations).
2. **Implement** `null`-safe, with JSDoc types on exported functions.
3. **Test**: deterministic unit tests (explicit fixtures, no network) +
   integration if the pipeline is touched.
4. **Measure**: if the feature touches the benchmark, run the neutral control (§4)
   and update `docs/BENCHMARKS.md` + `ALGORITHM.md` §9.
5. **Document**: TESTS.md (line for the new test file). If a limit appears or disappears, `docs/STATUS.md`; if a line of `docs/ROADMAP.md` is
   finished, remove it. Never write a number of tests: `npm run check:docs` refuses it.
6. `npm run verify:all` then commit (current branch only).

### Adding a descriptive diagnostic

1. Pure function in `diagnostics.js` with explicit inputs and a threshold
   documented as a constant.
2. Always return `applicable` (+ `reason` if `false`).
3. Add it to `runDiagnostics()` (the 6 keys are asserted in tests/03 and
   tests/21 — update both).
4. Optional ASCII flag in `diagnosticFlags()` + assertion in tests/21.
5. **No** link to the score — a static test checks this.

## 4. Benchmark neutral control (mandatory)

Any change to `scripts/benchmark-algorithm.js` that claims to be a
**metric addition** (and not a DGP change) must prove its neutrality:

```bash
# 1. Save the reference state
npm run benchmark:algorithm -- --json > /tmp/bench-ref.json
# 2. After the change
npm run benchmark:algorithm -- --json > /tmp/bench-new.json
# 3. Compare: only the NEW fields and generated_at may differ
```

If an **existing** metric changes, it is a DGP change or a
regression — document it explicitly in `BENCHMARKS.md` (as with the
`volatilityPath` fix), never present it as neutral.

## 5. Evolving the diagnostics without distorting the scores

Absolute rule (ADR-010): a diagnostic that would influence `composite_score`
must first be validated experimentally (OOS, scorecard, ablation) in a
separate ADR. Procedure:

1. Experiment on separate data (benchmark or attested history).
2. Measurement: coverage, Brier, pinball, MAE/RMSE before/after.
3. ADR with the figures; only then a possible wiring.
4. Never any silent wiring in a maintenance update.

## 6. Dependencies and security

- **Zero runtime dependency**: any PR adding a `dependencies` entry
  must justify it in `DEPENDENCIES.md` (license checked first —
  `docs/LICENSE-ANALYSIS.md`).
- Secrets only in environment variables (`.env.example` gives the
  names, never real values).
- No external install script, no privilege escalation.

## 7. Code health monitoring

| Signal | Action threshold |
|---|---|
| `npm run verify:all` | Must be green; 1 failure = no commit |
| `npm test` duration | Last local measurement: ~61 s; compare on an equivalent environment and investigate an increase > 50% |
| Tests | Never remove any without written justification |
| Contract document coverage | `check-contracts.js` (mandatory documents, WCAG, HTML budgets) |
| Benchmark `--json` | Compare with `docs/BENCHMARKS.md` §3 at each release |
| Last commit of the studied dependencies | Re-study a repository dormant for > 2 years only if a concrete need appears |

## 8. Resuming after an interruption

The mission state is entirely in the repository: `docs/` (deliverables), `TESTS.md`
(test lines), `ALGORITHM.md` (math), this guide (procedure). To
resume: `git status` → `npm run verify:all` → read `docs/STATUS.md`
(current state and limits), then `docs/ROADMAP.md` (next actions).
