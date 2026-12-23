# DEPENDENCIES.md — Inventory and justifications

**Contractual budget (§11.2)**: ≤ 25 external runtime packages.
**Actual state**: **0 external runtime packages** (`dependencies: {}`); five development dependencies: `eslint` and `globals` for targeted static rules, `fast-check` for property-based tests, `playwright-core` and `axe-core` for browser checks. `package-lock.json` pins the development tree.

**Vendored browser library (1)**: TradingView Lightweight Charts™ 5.4.0 (Apache-2.0), copied into
`vendor/lightweight-charts/` from the official npm package (`sha512` integrity of the tarball recorded in
`manifest.json`). It is not a runtime npm package: no `dependencies` entry, no CDN.

| Library | Role | Justification | Safeguards |
|---|---|---|---|
| `lightweight-charts` 5.4.0 (200 KB, zero dependencies, `fancy-canvas` included in the standalone bundle) | Candlestick/volume/averages/forecast fan chart of the company brief | A performant canvas engine (zoom, scroll, crosshair, scales) over 10 years of trading sessions goes beyond what hand-built SVG can offer; ECharts (~1 MB) and Plotly (~3.5 MB) rejected for their weight, visx for its React dependency. | Served from the same origin under a versioned URL; SHA-256 checked by the server before sending (503 otherwise); loaded on demand on the company brief only; SVG fallback if unavailable; NOTICE and TradingView attribution link displayed on the chart (licence requirement). |


## Native Node.js 22 modules used

| Native module | Role | Third-party alternative rejected and why |
|---|---|---|
| `node:sqlite` (`DatabaseSync`) | Transactional SQLite storage (WAL, migrations, distributed locks) | `better-sqlite3` / `prisma` — fragile native C++ compilation, needless supply-chain surface. |
| `node:http` | HTTP server, REST API, `/health`, security headers | `express` / `fastify` — unnecessary layer for ~20 typed routes. |
| `node:crypto` | SHA-256 (vault hashes & API keys), HMAC-SHA256 (sessions), CSP nonces | `bcryptjs` / `jsonwebtoken` — not needed for random 192-bit keys. |
| `node:test` + `node:assert` | Unit, integration and resilience tests | `jest` / `vitest` — 200+ sub-dependencies for the same result. |
| `node:fs` / `node:child_process` | Direct Obsidian vault access (Mode 1) + local Git commits (on approval: `git_backup`) | — |
| `fetch` (runtime) | Live connectors and Discord bot synchronization, only if enabled | `axios` / `undici` — `fetch` is native and sufficient. |
| SVG + CSS + vanilla JS | Data visualization and CDN-free interface (fallback for the interactive chart) | `chart.js` / `d3` / `gsap` — dependencies not justified given the budget. |
| JS typed arrays + `node:crypto` | Lightweight vectorized computation, features, symbolic AST and dataset hashing | NumPy/Pandas would introduce a second runtime stack for series that are currently limited. |

## Development tool

| Package | Role | Limit |
|---|---|---|
| `eslint` + `globals` (`devDependencies`) | Unused variables, undefined identifiers and targeted static rules via `npm run check:lint`; versions locked by `package-lock.json` | No full style lint. Not required to run the service. |
| `fast-check` 5 (MIT, one dependency: `pure-rand`, MIT) | Property-based tests (`tests/161`): inputs are generated, then a failing one is reduced to its simplest form. Writing this reduction by hand would be a project of its own. On its first run it found that a note whose identifier looks like a number could not be updated | Fixed seed: a run is reproducible. 476 KB installed, never shipped. Alternatives: hand-written random loops (no reduction), Hypothesis (Python) |
| `playwright-core` 1.66.1 (Apache-2.0, `devDependencies`) | Drives a real Chromium in `npm run check:browser` and in the CI job `browser`. Same version as in `desktop/`. No own dependency, no install script | Exact version: it decides which Chromium is downloaded, by a separate command. Never loaded by the server or the interface. |
| `axe-core` 4.14.1 (MPL-2.0, `devDependencies`) | Accessibility rules (WCAG 2.2 AA) run inside the checked pages. No own dependency | Finds only what a program can find. Used unmodified and never shipped in the installers, so the MPL adds no obligation to AEGIS. |
| `typescript` 7.1.2 (Apache-2.0, `devDependencies`) | Checks the types written in the comments (`npm run check:types`, ADR-028). Nothing is compiled: the application runs the original files. Node only removes types, it never checks them | Exact version: a new one can report new errors. One native program per system, installed by npm. 35 MB, never shipped. |
| `@types/node` 22 (MIT, one dependency: `undici-types`, MIT) | Describes the Node functions to TypeScript, `node:sqlite` included | Follows the major version of Node required by AEGIS. |

`playwright-core` and `axe-core` need a real browser: Node has no equivalent, and a simulated page measures neither a width, nor a contrast, nor a keyboard focus.

**Desktop application (`desktop/`, separate package)**: Electron 45 (MIT, window and embedded Node), electron-builder 26 (MIT, installers) and
playwright-core (Apache-2.0, tests). The server and the interface do not depend on it. `overrides` forces fixed versions of `tar`, `plist`,
`semver` and `minimatch`: `npm audit` reports nothing. Reasons in ADR-023, comparison of animations in `docs/DESKTOP.md`.

**Promo video (`promo/`, separate package)**: Remotion 4.0.551 (`remotion`, `@remotion/bundler`, `@remotion/cli`, `@remotion/renderer`), React 19 (MIT)
and TypeScript (Apache-2.0), used only to render `assets/promo.mp4`. Nothing else depends on it, and it is not shipped. **Remotion is not MIT**: its own
license is free for individuals, non-profits and for-profit organizations of up to 3 employees; larger ones need a company license
(`promo/node_modules/remotion/LICENSE.md`). It covers the tool, not the use of AEGIS.

**Vendored font**: IBM Plex (SIL OFL 1.1), 6 WOFF2 files in `vendor/ibm-plex/`, taken from the `@fontsource` npm packages.
The fingerprints are in `manifest.json`, checked before sending. No CDN.

**AEGIS (2026-12-22)**: no package added. Comparison of 8 projects: `docs/oss/COMPARATIF-AEGIS-2026-12-22.md`.

## Evaluation of research frameworks (decision 2026-12-03)

| Technology | Possible use | Current decision |
|---|---|---|
| Ray / Dask | Parallel/distributed experiment execution | **Deferred**: the current corpus and research budgets do not justify a cluster; the API bounds the work. The experiment interface must remain separable before a future adoption. |
| Polars | Transformations of large panels, columnar expressions | **Deferred**: no benchmark on a historical universe without bias; the current service volume is modest. To be re-evaluated if preparation becomes the dominant cost. |
| DuckDB | Local columnar/Parquet analytics | **Deferred**: SQLite remains the transactional register; an analytical engine can be evaluated if versioned external datasets grow. |
| PyTorch / JAX | Self-supervised representation, temporal networks, GPU acceleration | **Not integrated**: no evidence that depth is justified by the amount of independent data. No trained Transformer/TCN/RNN model or claimed performance. |
| LightGBM / CatBoost, GBDT libraries | Non-linear tabular baseline | **Not integrated**: a source of runtime and/or distribution dependency not available in the core; a multi-asset point-in-time validation and an OOS benchmark are needed first. |

The local helpers cover a lazy grid, random search, a discrete TPE-like sampler, evolutionary mutations, successive halving, FDR correction, DSR and PBO. They are experimental primitives tested by the repository, not the full equivalent of Optuna, Hyperband, Ray Tune or an industrial research stack.

The reproducible reference point `npm run benchmark:quant-research` runs features + validation on 10,000 synthetic bars and 128 candidates in 2,237 ms in the sandbox (excluding generation, DB and attestation). It justifies keeping the bounded local engine for this precise profile; it does not allow any conclusion about a real multi-asset universe. No external framework was compared or integrated.

## First browser validation (2026-12-14)

`playwright-core`, `@sparticuz/chromium`, `axe-core` and Swagger Parser were used
**outside the repository**, in temporary directories, to check respectively the
browser/accessibility and OpenAPI. They are neither runtime dependencies nor
packages installed by `npm ci` here (since the CI job `browser`, `playwright-core` and `axe-core` are
`devDependencies`, see "Development tool"). Browser/axe versions of that validation are in
`docs/verification/v8-browser.json`, the procedure in `docs/archive/V8-VERIFICATION.md`.
`npm run check:browser` now prepares its own isolated instances; it stays outside `verify:all`, because it
needs a browser.

## Open source tools used outside the repository (2026-12-15/16)

No runtime or development dependency added. Used in temporary directories, binaries with a verified
SHA-256 sum: gitleaks 8.30.1 (MIT, also downloaded by the CI job `secrets`), osv-scanner 2.7.1 (Apache-2.0),
Semgrep 1.189.0 (LGPL, venv), quantstats 0.0.86 and PyPortfolioOpt 1.6.0 (venv, reference values frozen in
`tests/fixtures/quantstats-reference.json` via `scripts/reference/quantstats_reference.py`). Details:
`docs/oss/README.md`, `docs/oss/SECURITY-SCAN.md`, `docs/oss/QUANT-REFERENCE-COMPARISON.md`.
