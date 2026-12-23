# Open source research report — 2026-12-23

The 60 repositories of the request, 31 others found along the way, and what AEGIS gains from them. It completes the earlier work
([README](README.md), [comparison of 2026-12-22](COMPARATIF-AEGIS-2026-12-22.md), [evaluation matrix](../archive/REPO-EVALUATION-MATRIX.md)) instead of
redoing it. Every decision is also in [`decisions.json`](decisions.json) and in the [catalogue](CATALOGUE.md).

## 1. Summary

**The best use of large libraries is to check AEGIS, not to join it.** Three reference libraries and one checklist exposed four real
problems in one session. Importing the libraries themselves would have added weight and fixed none of them.

| Pull request | Source | What changes | Measured result |
|---|---|---|---|
| [#71](https://github.com/baclava684/AEGIS-project/pull/71) Trading sessions | exchange_calendars | Holidays of Xetra, shortened sessions of Xetra and London | 46 wrong or missing days out of 5 exchanges and 23 years, now 0 |
| [#72](https://github.com/baclava684/AEGIS-project/pull/72) Property-based tests | fast-check, after Hypothesis | 13 general rules checked on generated inputs; fixes vault notes that could no longer be updated | 1 bug found; 7 of 7 deliberate regressions caught |
| [#74](https://github.com/baclava684/AEGIS-project/pull/74) SPA test | arch, Hansen (2005) | Second opinion next to the Reality Check, for information only | Good strategy among 17 bad ones: seen in 94% of runs instead of 0% |
| [#75](https://github.com/baclava684/AEGIS-project/pull/75) Session cookie and CSP | OWASP ASVS 5.0 | `__Host-` cookie behind HTTPS, `base-uri 'none'` | 2 basic requirements not met, now met |

These pull requests are open: nothing is merged. None adds a runtime dependency. All execution remains simulated.

**The most useful follow-up was not a library.** The simulator ignored the taxes on share purchases, which cost more than all the fees it counted.
[#77](https://github.com/baclava684/AEGIS-project/pull/77) adds them.

## 2. Method and limits

- **Collected on 2026-12-23 for the 91 repositories:** last commit, commits and author addresses over 12 months, version tags, licence files, test
  files, CI files, security policy. One author may use several addresses.
- **Not collected:** stars, issues, pull requests, security advisories. This session may only read other repositories through git, not through
  the GitHub API. The community criterion therefore rests on commits and authors.
- **"Basis" column:** *code* means that the files listed in `decisions.json` were read, not the whole repository. *metadata* means that no code
  was read: such a line says why the project does not fit, not whether it is good.
- **Code executed:** exchange_calendars, holidays, QuantLib, arch, SciPy, statsmodels, PyPortfolioOpt, fast-check, Semgrep, zizmor and
  osv-scanner, from their official packages, outside the repository. Only the parts used as references were read first, not each package in
  full. No code from the small personal repositories was executed.
- **Performance:** no third-party engine was timed against AEGIS. File sizes were measured from the npm packages.

## 3. Best candidate by domain

Effort: S = one or two files, M = one module and its tests, L = several modules or a new process.

| Domain | Options compared | Choice | What to reuse | Effort | Benefit | Risk |
|---|---|---|---|---|---|---|
| Trading sessions | exchange_calendars, holidays, QuantLib | **exchange_calendars** | Dates, as a test reference | S, done | Correct sessions | The three disagree: official circulars decide |
| Multiple testing | arch, Reality Check of AEGIS, StepM (arch) | **SPA** next to the current test | Algorithm | M, done | Sees a good strategy among bad ones | Evidence is synthetic: not used to decide |
| Simulation engine | LEAN, NautilusTrader, current engine | **Keep the current one** | Ideas already taken (rate limiter, states) | — | — | A second runtime (.NET, Rust) for daily bars |
| Portfolio | skfolio, Riskfolio-Lib, PyPortfolioOpt | **skfolio** as reference | Out-of-sample check of covariance forecasts | M | Says whether the risk page underestimates risk | None for the licence (BSD-3) |
| Charts | lightweight-charts, uPlot, ECharts, Plotly | **Keep lightweight-charts** | Whole library, already vendored | — | Latest version | Attribution link to keep |
| Animation | CSS and canvas, auto-animate, Motion, GSAP, Rive | **Keep CSS and canvas** | One idea of GSAP, already taken | — | No weight | — |
| Interface | WAI-ARIA patterns, Radix, shadcn/ui, Tailwind | **WAI-ARIA patterns** | Keyboard rules | M | Accessible menus and dialogs without React | Human check needed |
| Security | ASVS 5.0, Semgrep, Bandit | **ASVS** as checklist, tools already in CI | Requirements | S done, L for a complete review | Gaps that tools do not see | CC-BY-SA: do not copy the text |
| Dependencies | Dependabot, Renovate, Dependency-Check | **Keep Dependabot** | Service, already in place | S | Follow `promo/` and the Docker image | — |
| Tests | fast-check, Hypothesis, Stryker | **fast-check** | Whole package, development only | S, done | Bugs that chosen examples miss | One more development package |
| Monitoring | Prometheus text format, OpenTelemetry, Sentry | **Text format only**, if someone needs it | Format | S | Watch an instance with existing tools | Sentry would receive private data |

## 4. Repositories of the request

*In use*: tool or library already used, or added here. *Reference*: used to check AEGIS. *Ideas*: method reimplemented or read. *Not now*:
sound, but no need found. *Rejected*: licence, stack or quality.

### 4.1 Quantitative finance and trading infrastructure

| Repository | Licence | Commits / authors, 12 months | Test files | Basis | Verdict | Why |
|---|---|---:|---:|---|---|---|
| [QuantConnect/Lean](https://github.com/QuantConnect/Lean) | Apache-2.0 | 548 / 40 | 869 | earlier evaluation | Ideas | Statistics ported earlier. The engine (C#, live connectors) stays out. |
| [nautechsystems/nautilus_trader](https://github.com/nautechsystems/nautilus_trader) | LGPL | 6,196 / 163 | 641 | earlier evaluation | Ideas | Idea of the order rate limiter reused earlier (ADR-022). LGPL: no code copied. |
| [microsoft/qlib](https://github.com/microsoft/qlib) | MIT | 21 / 10 | 55 | earlier evaluation | Ideas | Alpha158 and factor analytics ported earlier. Activity has slowed (21 commits in 12 months). |
| [AI4Finance-Foundation/FinRL](https://github.com/AI4Finance-Foundation/FinRL) | MIT | 234 / 17 | 19 | earlier evaluation | Ideas | Turbulence ported and rejected by validation (ADR-022). Reinforcement learning set aside. |
| [polakowo/vectorbt](https://github.com/polakowo/vectorbt) | Apache-2.0 + Commons Clause | 249 / 34 | 16 | earlier evaluation | Rejected | Apache-2.0 + Commons Clause: resale forbidden, not an open source licence. Ideas only. |
| [kernc/backtesting.py](https://github.com/kernc/backtesting.py) | AGPL-3.0 | 27 / 9 | 3 | earlier evaluation | Rejected | AGPL-3.0, one security at a time. Ideas only. |
| [JasonRaza/Quant](https://github.com/JasonRaza/Quant) | MIT | 39 / 1 | 19 | code | Ideas | Student project, honest and tidy. Purged walk-forward is correct; AEGIS already has it with an embargo. Fills at the close, without volume or partial execution. Nothing to add. |
| [Anish-Guntreddi/quant-research-lab](https://github.com/Anish-Guntreddi/quant-research-lab) | **none** | 213 / 2 | 80 | docs | Rejected | No licence: no right to reuse. Its own notes list ten strategies that return no signal and errors that are silenced. |
| [MehdiLahrach2003/Systematic-trading-and-risk-backtesting-framework](https://github.com/MehdiLahrach2003/Systematic-trading-and-risk-backtesting-framework) | **title only** | 75 / 1 | 1 | code | Rejected | The licence file holds only the words "MIT License": no text, no author, so no clear right. No test. A position held from the first day costs nothing (pos.diff() of the first row), and the Kupiec test multiplies powers that underflow on about fifteen years of daily data; AEGIS uses logarithms. |
| [chetanoid/quant-trading-projects](https://github.com/chetanoid/quant-trading-projects) | MIT | 44 / 2 | 0 | code | Rejected | Portfolio of independent scripts, no test. Falls back silently to 16 prices of 1927-1928 when the network fails: the opposite of the missing-data rule of AEGIS. |
| [gapalacic/ml_quant-trading](https://github.com/gapalacic/ml_quant-trading) | MIT | 66 / 5 | 16 | docs | Rejected | Copy of initial-d/ml-quant-trading under another account. Study the original if needed (GPU factors for Chinese stocks). |
| [Vinayakjain7/Quant-Trading-System](https://github.com/Vinayakjain7/Quant-Trading-System) | MIT | 7 / 1 | 30 | code | Ideas | Seven commits by one person, but useful measurements: flat brokerage fees turned a gross gain into a loss on a small account. Sortino uses the deviation of negative returns only, which is not the usual definition. Includes a broker import, out of scope. |
| [WallStreetPete/awesome-open-source-trading](https://github.com/WallStreetPete/awesome-open-source-trading) | CC0-1.0 | 20 / 8 | 0 | docs | Not now | List of links, used for discovery only. |

**The small projects.** None of the six provides reusable code, and two have no usable licence. Two of their lessons are worth keeping: flat fees
can turn a gain into a loss on a small account (Vinayakjain7), and a failed download must never be replaced silently by other data
(chetanoid, by counter-example).

### 4.2 Portfolio and risk

| Repository | Licence | Commits / authors, 12 months | Test files | Basis | Verdict | Why |
|---|---|---:|---:|---|---|---|
| [dcajasn/Riskfolio-Lib](https://github.com/dcajasn/Riskfolio-Lib) | BSD-3-Clause | 97 / 10 | 269 | earlier evaluation | Ideas | CDaR ported earlier. Active again (last commit 2026-12-22). |
| [PyPortfolio/PyPortfolioOpt](https://github.com/PyPortfolio/PyPortfolioOpt) | MIT | 17 / 7 | 20 | code | Ideas | HRP comparison measured (L1 0.05-0.17); Ledoit-Wolf and minimum variance ported (ADR-022). Release 1.6.0 still fails with SciPy 1.18.1 (retried on 2026-12-23): not a reference to rely on. |
| [skfolio/skfolio](https://github.com/skfolio/skfolio) | BSD-3-Clause | 450 / 49 | 255 | docs | **Reference** | Best reference of the domain today: active, tested, permissive. Its out-of-sample check of covariance forecasts is the next idea worth porting. |

### 4.3 Charts

| Repository | Licence | Commits / authors, 12 months | Test files | Basis | Verdict | Why |
|---|---|---:|---:|---|---|---|
| [tradingview/lightweight-charts](https://github.com/tradingview/lightweight-charts) | Apache-2.0 | 548 / 25 | 1,016 | package measured | **In use** | Vendored since ADR-016, version 5.4.0 is still the latest. |
| [apache/echarts](https://github.com/apache/echarts) | Apache-2.0 | 251 / 38 | 162 | package measured | Not now | Six times the weight of the current library for chart types AEGIS already draws in SVG. |
| [plotly/plotly.js](https://github.com/plotly/plotly.js) | MIT | 1,787 / 54 | 192 | package measured | Rejected | Twenty-three times the weight of the current library. |
| [d3/d3](https://github.com/d3/d3) | ISC | 7 / 5 | 2 | package measured | Not now | A toolbox, not charts. The scales and paths AEGIS needs already exist in src/web/client/10-charts.js. |
| [recharts/recharts](https://github.com/recharts/recharts) | MIT | 1,227 / 176 | 768 | metadata | Rejected | Requires React. |

Measured weight, minified then compressed: uPlot 49 / 21 KB, **lightweight-charts 195 / 61 KB**, D3 274 / 89 KB, ECharts 1,095 / 359 KB, Plotly
4,604 / 1,408 KB. uPlot is lighter, but draws candlesticks through an example plugin that AEGIS would have to maintain, to save
40 KB on one page, loaded on demand.

### 4.4 Animation

| Repository | Licence | Commits / authors, 12 months | Test files | Basis | Verdict | Why |
|---|---|---:|---:|---|---|---|
| [motiondivision/motion](https://github.com/motiondivision/motion) | MIT | 2,436 / 12 | 744 | package measured | Not now | CSS transitions and a hand-written canvas are enough (measured comparison in docs/DESKTOP.md). |
| [greensock/GSAP](https://github.com/greensock/GSAP) | own licence | 2 / 1 | 0 | package measured | Rejected | Own "no charge" licence, not open source. One idea (lagSmoothing) already reused in the launch screen. |
| [theatre-js/theatre](https://github.com/theatre-js/theatre) | Apache-2.0, studio AGPL | 0 / 0 | 47 | docs | Rejected | No public commit since 2024-04-11; the README says development moved to a private repository. Studio under AGPL. |
| [pmndrs/react-spring](https://github.com/pmndrs/react-spring) | MIT | 246 / 15 | 44 | metadata | Rejected | Requires React. |
| [formkit/auto-animate](https://github.com/formkit/auto-animate) | MIT | 43 / 11 | 31 | package measured | Not now | The only light candidate. AEGIS redraws whole tables, and animating them would slow reading: no need found. |
| [rive-app/rive-wasm](https://github.com/rive-app/rive-wasm) | MIT | 1,924 / 24 | 71 | package measured | Rejected | Weight, WebAssembly to load, and a file to draw in its own editor. |
| [pmndrs/react-three-fiber](https://github.com/pmndrs/react-three-fiber) | MIT | 121 / 27 | 19 | metadata | Rejected | Requires React and Three.js: 921 KB in the comparison of docs/DESKTOP.md. |

### 4.5 Interface and components

| Repository | Licence | Commits / authors, 12 months | Test files | Basis | Verdict | Why |
|---|---|---:|---:|---|---|---|
| [radix-ui/primitives](https://github.com/radix-ui/primitives) | MIT | 372 / 75 | 69 | metadata | Not now | Requires React. Its keyboard rules come from the WAI-ARIA patterns, which can be followed without it. |
| [shadcn-ui/ui](https://github.com/shadcn-ui/ui) | MIT | 1,531 / 271 | 472 | metadata | Rejected | Requires React and Tailwind. |
| [tailwindlabs/tailwindcss](https://github.com/tailwindlabs/tailwindcss) | MIT | 435 / 84 | 134 | metadata | Not now | Would add a build step to replace the tokens of src/web/styles.js, which already work and are checked for contrast. |

### 4.6 Security

| Repository | Licence | Commits / authors, 12 months | Test files | Basis | Verdict | Why |
|---|---|---:|---:|---|---|---|
| [OWASP/CheatSheetSeries](https://github.com/OWASP/CheatSheetSeries) | CC-BY-SA | 883 / 197 | 9 | metadata | Ideas | Reference for reviews. CC-BY-SA: text not copied. |
| [OWASP/ASVS](https://github.com/OWASP/ASVS) | CC-BY-SA | 56 / 12 | 0 | docs | **Reference** | Used as a checklist: two basic gaps found and fixed (PR 75). A complete review remains to be done. |
| [semgrep/semgrep](https://github.com/semgrep/semgrep) | LGPL | 985 / 64 | 2,412 | tool run | **Reference** | Run again on 2026-12-23: no finding with the local rules. Public rules not rerun. |
| [aquasecurity/trivy](https://github.com/aquasecurity/trivy) | Apache-2.0 | 545 / 108 | 614 | earlier evaluation | Not now | Useful for the Docker image, which no check scans today. Not run in this session. |
| [google/osv-scanner](https://github.com/google/osv-scanner) | Apache-2.0 | 579 / 59 | 88 | tool run | **In use** | Already in CI in version 2.8.0; 2.8.1 is out. Could not query its database here (network rule). |
| [gitleaks/gitleaks](https://github.com/gitleaks/gitleaks) | MIT | 28 / 4 | 19 | tool run | **In use** | In CI, version up to date. |
| [trufflesecurity/trufflehog](https://github.com/trufflesecurity/trufflehog) | AGPL-3.0 | 520 / 82 | 2,072 | metadata | Not now | AGPL. Its advantage, checking whether a key still works, means sending the key to its service. Gitleaks is enough. |
| [PyCQA/bandit](https://github.com/PyCQA/bandit) | Apache-2.0 | 36 / 4 | 32 | metadata | Rejected | Python only. |
| [pypa/pip-audit](https://github.com/pypa/pip-audit) | Apache-2.0 | 74 / 10 | 28 | metadata | Rejected | Python only. |

### 4.7 Dependencies and supply chain

| Repository | Licence | Commits / authors, 12 months | Test files | Basis | Verdict | Why |
|---|---|---:|---:|---|---|---|
| [renovatebot/renovate](https://github.com/renovatebot/renovate) | AGPL-3.0 | 5,498 / 401 | 1,157 | metadata | Not now | More powerful than Dependabot, but AGPL and one more service to trust, for three package files. |
| [dependabot/dependabot-core](https://github.com/dependabot/dependabot-core) | MIT | 2,636 / 157 | 1,150 | tool run | **In use** | In place for the root, desktop/ and the actions. It does not follow promo/ or the Docker image: see opportunities. |
| [anchore/syft](https://github.com/anchore/syft) | Apache-2.0 | 608 / 108 | 568 | metadata | Not now | scripts/build.js already writes a CycloneDX inventory without a tool. |
| [anchore/grype](https://github.com/anchore/grype) | Apache-2.0 | 471 / 51 | 303 | metadata | Not now | Overlaps with osv-scanner, already in CI. |
| [dependency-check/DependencyCheck](https://github.com/dependency-check/DependencyCheck) | Apache-2.0 | 447 / 35 | 202 | metadata | Rejected | Java tool, built for Java projects. osv-scanner covers npm better. |

### 4.8 Tests

| Repository | Licence | Commits / authors, 12 months | Test files | Basis | Verdict | Why |
|---|---|---:|---:|---|---|---|
| [microsoft/playwright](https://github.com/microsoft/playwright) | Apache-2.0 | 2,994 / 178 | 758 | tool run | **In use** | Used by the desktop checks; browser checks in CI are the subject of PR 73. |
| [vitest-dev/vitest](https://github.com/vitest-dev/vitest) | MIT | 1,305 / 205 | 1,917 | metadata | Not now | node:test does the job: 933 tests in about 80 seconds, with coverage. |
| [pytest-dev/pytest](https://github.com/pytest-dev/pytest) | MIT | 1,043 / 175 | 170 | metadata | Rejected | Python only. |
| [HypothesisWorks/hypothesis](https://github.com/HypothesisWorks/hypothesis) | MPL-2.0 | 1,331 / 49 | 380 | metadata | Ideas | Origin of the method, in Python. fast-check is its JavaScript equivalent. |
| [dequelabs/axe-core](https://github.com/dequelabs/axe-core) | MPL-2.0 | 299 / 40 | 684 | tool run | **In use** | WCAG checks; their place in CI is the subject of PR 73. MPL-2.0: used as a tool, not shipped. |
| [GoogleChrome/lighthouse-ci](https://github.com/GoogleChrome/lighthouse-ci) | Apache-2.0 | 79 / 10 | 85 | metadata | Not now | Made for public sites. AEGIS already limits its page weight in scripts/check-contracts.js. |

### 4.9 Monitoring

| Repository | Licence | Commits / authors, 12 months | Test files | Basis | Verdict | Why |
|---|---|---:|---:|---|---|---|
| [open-telemetry/opentelemetry-collector](https://github.com/open-telemetry/opentelemetry-collector) | Apache-2.0 | 1,213 / 189 | 906 | metadata | Not now | A separate service, for systems made of several services. |
| [prometheus/prometheus](https://github.com/prometheus/prometheus) | Apache-2.0 | 2,960 / 327 | 383 | metadata | Not now | A separate service. Its text format could be offered by AEGIS without it: see opportunities. |
| [grafana/grafana](https://github.com/grafana/grafana) | AGPL-3.0 | 13,407 / 618 | 6,658 | metadata | Rejected | AGPL, separate service. |
| [getsentry/sentry](https://github.com/getsentry/sentry) | FSL | 22,558 / 309 | 6,767 | metadata | Rejected | FSL licence, not open source; would send errors, and possibly private data, elsewhere. |
| [saidRaiss/observability-project](https://github.com/saidRaiss/observability-project) | **none** | 0 / 0 | 0 | docs | Rejected | No licence, no code (Java services are in other repositories), last commit 2024-10-06. |

### 4.10 Repository analysis and lists

| Repository | Licence | Commits / authors, 12 months | Test files | Basis | Verdict | Why |
|---|---|---:|---:|---|---|---|
| [marcelloceschia/repolens](https://github.com/marcelloceschia/repolens) | Apache-2.0 | 61 / 1 | 0 | docs | Rejected | Old copy of TheMorpheus407/RepoLens. Runs AI agents with shell access; its README warns of audits costing hundreds of dollars. |
| [marixxtela/visual-regression-accessibility-testing](https://github.com/marixxtela/visual-regression-accessibility-testing) | **none** | 1 / 1 | 9 | docs | Rejected | One commit, no licence, tests a demo site. Its rule "no automatic new reference image" is sound. |
| [analysis-tools-dev/static-analysis](https://github.com/analysis-tools-dev/static-analysis) | MIT | 240 / 62 | 2 | metadata | Not now | List of tools, used for discovery only. |
| [md8-habibullah/awesome-senior-engineer-resources](https://github.com/md8-habibullah/awesome-senior-engineer-resources) | Apache-2.0 | 1 / 1 | 0 | docs | Rejected | One commit, a README of links. Nothing specific to AEGIS. |

## 5. Repositories found beyond the list

| Repository | Licence | Commits / authors, 12 months | Basis | Verdict | Why |
|---|---|---:|---|---|---|
| [bashtage/arch](https://github.com/bashtage/arch) | NCSA | 899 / 28 | code | **Reference** | Reference implementation of the SPA test: p-values frozen in tests/162 (PR 74). NCSA licence (our classifier used to say MIT). |
| [scikit-learn-contrib/MAPIE](https://github.com/scikit-learn-contrib/MAPIE) | BSD-3-Clause | 173 / 28 | metadata | Not now | Conformal intervals. AEGIS already rescales its P10-P90 band on resolved forecasts (src/engine/calibration.js); to be compared once enough real outcomes exist. |
| [gerrymanoim/exchange_calendars](https://github.com/gerrymanoim/exchange_calendars) | Apache-2.0 | 71 / 14 | code | **Reference** | Reference for trading sessions: 14 wrong Xetra days and 32 unknown shortened sessions found in AEGIS (PR 71). |
| [leeoniya/uPlot](https://github.com/leeoniya/uPlot) | MIT | 341 / 8 | package measured | **Reference** | Lightweight alternative for long time series. Not integrated (no measured need). |
| [dubzzz/fast-check](https://github.com/dubzzz/fast-check) | MIT | 1,190 / 12 | tool run | **In use** | Added as a development dependency (PR 72); found a vault bug on its first run. |
| [doyensec/electronegativity](https://github.com/doyensec/electronegativity) | Apache-2.0 | 1 / 1 | docs | Rejected | Archived by its author, who points to a commercial product. |
| [electron/fuses](https://github.com/electron/fuses) | MIT | 71 / 4 | docs | Not now | Hardens the packaged application, but two switches break AEGIS today: see opportunities. |
| [zizmorcore/zizmor](https://github.com/zizmorcore/zizmor) | MIT | 677 / 66 | tool run | **In use** | In CI, latest version (1.33.1). Run again: no finding. |

Only their metadata and licence were collected for 23 others, without evaluation: `Nixtla/statsforecast` (Apache-2.0), `stefan-jansen/alphalens-reloaded` (Apache-2.0), `stefan-jansen/empyrical-reloaded` (Apache-2.0), `mljs/matrix` (MIT), `simple-statistics/simple-statistics` (ISC), `stdlib-js/stdlib` (Apache-2.0 + MIT + BSD-3-Clause), `uwdata/arquero` (BSD-3-Clause), `duckdb/duckdb-node-neo` (MIT), `benbjohnson/litestream` (Apache-2.0), `stryker-mutator/stryker-js` (Apache-2.0), `mcollina/autocannon` (MIT), `webpro-nl/knip` (ISC), `sverweij/dependency-cruiser` (MIT), `evanw/esbuild` (MIT), `ossf/scorecard` (Apache-2.0), `rhysd/actionlint` (MIT), `CycloneDX/cyclonedx-node-npm` (Apache-2.0), `siimon/prom-client` (Apache-2.0), `pinojs/pino` (MIT), `w3c/aria-practices` (MIT), `pa11y/pa11y` (LGPL), `floating-ui/floating-ui` (MIT), `argyleink/open-props` (MIT).

## 6. Licences and security

**Do not copy code from:** backtesting.py, TruffleHog, Renovate, Grafana, Theatre.js studio (AGPL); NautilusTrader, Semgrep, pa11y (LGPL); vectorbt
(Commons Clause); Sentry (FSL); GSAP (own licence); ASVS and Cheat Sheet Series (CC-BY-SA text). Running a tool separately, as CI does with
Semgrep or axe-core, is a different matter.

**No usable licence:** Anish-Guntreddi/quant-research-lab, saidRaiss/observability-project and marixxtela/visual-regression-accessibility-testing have
none. MehdiLahrach2003 only wrote the title "MIT License". Without a licence, the author keeps all rights.

**Copies under another account:** gapalacic/ml_quant-trading comes from `initial-d/ml-quant-trading`, and marcelloceschia/repolens from
`TheMorpheus407/RepoLens`. Both differ from the current original.

**Checks run on AEGIS on 2026-12-23**

| Check | Result |
|---|---|
| `npm audit` (root, `desktop/`, `promo/`) | 0 known vulnerabilities |
| zizmor 1.33.1 on the workflows | no finding |
| Semgrep, local rules | no finding |
| osv-scanner 2.8.1 | **no result**: its database is not reachable from this session. CI runs it |
| Import cycles in `src/` | 1: `ingestion/universe.js` and `ingestion/live.js` |
| Risk engine importing the analysis modules | none, as required (ADR-020) |

### Adoption record

| Component | What is used | Licence | Validated by |
|---|---|---|---|
| exchange_calendars 4.13.4 | Closed days and closing times, frozen in a fixture | Apache-2.0 | `tests/160` |
| fast-check 5 (and `pure-rand`) | Development package | MIT | `tests/161` |
| arch 9.0.0 | Four p-values, frozen in a fixture. The algorithm is written from Hansen's article | NCSA | `tests/162` |
| OWASP ASVS 5.0 | Requirements 3.3.1, 3.3.3 and 3.4.3 | CC-BY-SA (no text copied) | `tests/163` |

## 7. Remaining opportunities

By usefulness for the user. Only the first one is done.

| # | Opportunity | Evidence | Effort |
|---:|---|---|---|
| 1 | **Taxes on share purchases in the simulator** (France, United Kingdom, Italy) | Done in [#77](https://github.com/baclava684/AEGIS-project/pull/77). The simulator counted 0.18% per order (10 + 8 basis points); the French tax alone is 0.4% on purchases of large French companies. The validation study and the backtests still ignore it | M, done |
| 2 | **US trading calendar** | Unknown exchanges, US included, only skip weekends. The reference used in #71 also covers New York | M |
| 3 | **Decide what to do with five unused modules** | `options`, `credit`, `fixedincome`, `performance` and `crossvalidation` in `src/engine/quant/` (2,377 lines) are used only by their own tests. Connect them to a page or remove them, before adding any new formula | S to L |
| 4 | **SPA instead of the Reality Check** | #74. To be compared on real data first; it would let more candidates through, so the owner decides | S |
| 5 | **Check covariance forecasts out of sample** (idea of skfolio) | Nothing says today whether the risk page underestimates risk | M |
| 6 | **Follow `promo/` and the Docker image** in Dependabot | Only the root, `desktop/` and the actions are followed. The image `node:22-bookworm-slim` is not pinned and not scanned | S |
| 7 | **Complete ASVS level 1 review** | Only cookies and headers, and some session requirements, were compared | L |
| 8 | **Harden the packaged application** (Electron fuses) | Two switches cannot be turned off today: `RunAsNode` is used to check updates (`desktop/main.js`), and `EnableNodeCliInspectArguments` is needed by the Playwright tests. The others need a new installer | M |

## 8. Risks and maintenance

- **References age too.** PyPortfolioOpt 1.6.0 still fails with SciPy 1.18.1. The fixtures are frozen on purpose: regenerate them with `scripts/reference/`
  when a library changes, and read the difference before accepting it.
- **A library is not the truth.** For the 14 Xetra closures, exchange_calendars, holidays and QuantLib gave three different answers. Official circulars
  settled most of them.
- **Future exceptional closures** must still be added by hand in `exchangeCalendar.js`.
- **Refresh the metadata** with `npm run oss:registry -- --only=owner/name`, then `node scripts/oss-catalogue-doc.js`.

### What had aged in the earlier documents

| Earlier statement | Now |
|---|---|
| osv-scanner not in CI | In CI since then; 2.8.1 is available, CI uses 2.8.0 |
| fast-check recommended, version 4 | Version 5, whose interface changed; added in #72 |
| NautilusTrader "licence only" in the catalogue | Its architecture was studied on 2026-12-22: entry corrected |
| Our classifier announced `arch` as MIT | NCSA: rule added in `scripts/oss-licence.js` (tests 79) |
| Three definitions of the Sharpe ratio | Handled by pull request 70 |
