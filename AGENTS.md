# AGENTS.md — Contribution contract for authorized AIs

This document lets any authorized AI understand, modify and test AEGIS **without rebuilding it**.

## 1. Code conventions

- **Runtime**: Node.js ≥ 22, ES Modules (`"type": "module"`). No front-end framework, no external runtime dependency that is not justified in `DEPENDENCIES.md`.
- **Language**: the interface, CLI, API messages, documentation, Obsidian notes and reports are written in **English by default**; French remains selectable in the interface ("Settings") through `src/web/i18n.js`. Code identifiers and SQL are in English, with consistent snake_case/camelCase.
- **Missing data**: never display `0` for an unknown value; return `null` in the API/DB and show the `Missing data` badge in the UI.
- **Browser URLs**: always relative (`/api/v1/...`, `/health`), never `localhost` or `127.0.0.1`.
- **Absolute URLs**: only in configuration (`.env`, default values of live sources) and in the operations documentation (`RUNBOOK.md`); tests may reach an ephemeral server on `127.0.0.1` with a port allocated by the OS.

## 2. Where to write what

| Need | Location |
|---|---|
| New table / column | `migrations/00X_*.up.sql` + `migrations/00X_*.down.sql` |
| New external connector | `src/ingestion/connectors.js` (adapter + dedicated `CircuitBreaker`); network adapter in `src/ingestion/live.js` + variables in `.env.example` |
| New Discord source | `src/engine/discordSync.js` (only `bot_official` or `authorized_export`) |
| New terminal page / route | fragment `src/web/client/NN-*.js` (rendering), then `npm run build:client` (assembles `src/web/appClient.js`, never edit it directly) + `SPA_ROUTES` in `src/routes/spa.js` + `openapi.yaml` if there is an API |
| New scoring rule / layer | `src/engine/pipeline/layers.js` (`LAYER_SIGNALS`) + `src/engine/validator.js`; order of the five stages in `src/engine/pipeline.js`; statistics in `src/engine/statistics.js`, forecasting in `forecasting.js`, calibration in `calibration.js` |
| New Obsidian note | content from the database in `src/vault/dbNotes.js` (`NOTE_SECTIONS`); written through `upsertNote()` of `src/vault/vaultClient.js` only |
| New periodic job | `src/scheduler/scheduler.js` (`JOB_SPECS` + idempotent handler) |
| New AI / MCP tool | `src/mcp/tools.js` + update `MCP.md` and `openapi.yaml`. Decisions, risk and simulated portfolio: `src/mcp/portfolioTools.js`, reads only; no tool may create an order or change a limit |
| New API route | domain module `src/routes/<domaine>.js` (`handle(c)` returns `true` if the request is handled); the evaluation order is `API_ROUTES` in `src/server.js` (overlapping patterns: do not reorder without checking); response helpers in `src/http/responses.js` |
| New AEGIS analysis module | `src/engine/intelligence/modules.js` (contract `contract.js`), then register it in `createDefaultRegistry()` |
| Local AI: provider, task | `src/ai/providers/` (same four methods) and `src/ai/runtime.js`; task and its instructions in `src/ai/tasks.js`; no import from `src/risk/`, `src/paper/` or `src/engine/pipeline*`, and none in the other direction |
| Source of the search index | `src/knowledge/documents.js`; raise `INDEX_VERSION` in `src/knowledge/store.js` |
| Risk limit | `src/risk/policy.js` (bounds) + `src/risk/engine.js`; no import from `src/engine/intelligence/` or from a model |
| Simulated order | `src/paper/`; transitions in `orders.js` |
| Tax on share purchases | data in `config/purchase-taxes.json` (new French list each December, `docs/PURCHASE-TAXES.md`); rule in `src/engine/purchaseTax.js` |
| Brand and colors | `src/web/brand.js`, `THEME_TOKENS` in `src/web/styles.js`, then `npm run build:brand` |
| Menu page | `src/web/navigation.js` (once only), in addition to the route |
| Desktop application | `desktop/`; launch step = a real `onPhase()` in `src/app.js` + one line in `launch.js`; native text = `desktop/strings.js` (French and English). Installed applications follow `stable`, which the Delivery workflow moves to each commit of `main` whose checks are all green (ADR-025): every green merge reaches them. Increase `aegis.shell` in `desktop/package.json` and `SHELL` in `desktop/boot.js` if a change needs a new installer (Electron, `boot.js`) |
| Promo video of the README | `promo/` (separate Remotion package, see `promo/README.md`); never shipped in the application or the Docker image |
| Limit found or lifted, work to do | `docs/STATUS.md` (the only current state), `docs/ROADMAP.md` (the only list of next actions). A dated report goes to `docs/archive/` and is never rewritten |
| New CLI command (read-only) | `src/cli/aegis.js` (`COMMANDS`) + `docs/CLI.md` + `tests/115-cli.test.js` |

## 3. Invariants that MUST NOT be broken

1. **Vault `HUMAN` blocks**: no function may ever modify the inside of `<!-- HUMAN:START --> ... <!-- HUMAN:END -->`.
2. **Vault idempotence**: every write goes through `upsertNote()` indexed by `id`; running twice = zero duplicates.
3. **Read the vault first**: step 2 (`vault.getCompanyContext(ticker)`) is mandatory before any forecast.
4. **Discord threshold**: no contributor with `n_resolved < 20` may be classed `reliable` or receive a `layer_weight > 0`.
5. **Weekly report validator**: never relax the 1200-word floor, the 9 mandatory sections or the list of banned platitudes.
6. **Accessibility safeguards & budgets**: contrasts ≥ WCAG 2.2 AA, `prefers-reduced-motion`, zero CDN in `aegis.html`, zero banned terms ("guaranteed return", "risk-free", "unbeatable" and their French equivalents).
7. **Secrets**: never a real key, Discord token or password committed to the repository.
8. **Authenticated writes**: every API write requires a scoped key or a session (anti-CSRF included). Demo mode (`REQUIRE_AUTH_FOR_WRITES=false`) is an explicit option and must never become the default; administration and the MCP bridge always remain protected.
9. **Standalone landing page**: `aegis.html` must keep working offline; every API call in it is conditional on an http(s) `location.protocol` and has a local fallback.
10. **Sector signal**: a stock's own momentum must not be labelled or used as a sector signal. The `secteur` layer stays unavailable in the score until a point-in-time relative signal is validated in accordance with ADR-013.

11. **Simulation only**: no brokerage connector, no live mode. The risk engine stays independent of the models, a decision never creates an order and a rejected model cannot be activated (ADR-020).

12. **Generated text stays apart**: what a local model writes is marked as generated, keeps its model and sources, and never enters the index, a forecast, a decision or the risk engine. A local model has no tool and never answers from a remote server (ADR-046).

## 4. Mandatory protocol before any commit

```bash
npm ci
npm run verify:all
# Runs in order:
# 1. npm run check:syntax    (JS syntax, JSON-LD, zero CDN, zero browser localhost)
# 1a. npm run check:client   (src/web/appClient.js identical to the assembly of src/web/client/*.js)
# 1b. npm run check:secrets  (secrets: values in .env.example, token formats in tracked files)
# 2. npm run check:lint      (ESLint: unused variables, selected static errors, complexity limit)
# 2a. npm run check:types    (TypeScript on the files that start with // @ts-check; nothing is compiled, ADR-028)
# 3. npm run check:contracts (WCAG AA contrasts, budgets, mandatory docs; not a type check)
# 3a. npm run check:docs     (called by 3: links, files named by the living documents, no number of tests written by hand)
# 3b. npm run check:bias     (no look-ahead in the indicators and Alpha158; ADR-018)
# 4. npm run test:coverage   (full unit + integration + resilience suite, coverage thresholds)
# 5. npm run build           (dist/ artifacts + SHA-256 manifest)
# 6. npm run smoke           (end-to-end HTTP E2E run)
npm run audit:static   # Optional add-on, recommended before a security delivery:
                       # semgrep (config/semgrep-rules.yml) + detect-secrets (reviewed baseline).
                       # Requires the Python tools in the PATH (pipx install semgrep detect-secrets);
                       # code 2 = missing tool (or --optional for an explicit SKIP).
```

## 5. Required report format

Every final report must strictly follow the 7 sections of §22:
1. Changes actually made (real paths)
2. Tests and checks run (commands + real excerpts)
3. Incomplete or unverified features
4. Autonomy: what runs on its own / what requires a human or an AI
5. Access, services, configuration needed
6. Decisions taken by default
7. Known risks and accepted technical debt
