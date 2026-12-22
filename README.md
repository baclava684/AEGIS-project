<p align="center">
  <img src="assets/icons/icon-192.png" width="96" height="96" alt="AEGIS logo">
</p>

<h1 align="center">AEGIS</h1>
<p align="center"><strong>Intelligence before action. Protection before performance.</strong></p>
<p align="center">Self-hosted financial intelligence and risk management, in simulation only.</p>

<p align="center">
  <a href="https://github.com/baclava684/Meridian-project/archive/refs/heads/main.zip"><strong>⬇ Download ZIP</strong></a> ·
  <a href="#run-the-demo">Run the demo</a> ·
  <a href="#explore-the-research">Explore the research</a> ·
  <a href="#join-the-project">Join the project</a>
</p>

<p align="center">
  <a href="https://github.com/baclava684/Meridian-project/actions/workflows/ci.yml"><img src="https://github.com/baclava684/Meridian-project/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a>
  <a href="https://nodejs.org/en/download"><img src="https://img.shields.io/badge/Node.js-22.16%2B-346751" alt="Node.js 22.16 or newer"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license"></a>
  <a href="https://github.com/baclava684/Meridian-project/stargazers"><img src="https://img.shields.io/github/stars/baclava684/Meridian-project?style=social" alt="GitHub stars"></a>
</p>

---

AEGIS is a self-hosted equity research terminal for investors who want more than a one-line stock rating. It brings company fundamentals, dividends, macro conditions, news, policy, sector context, and carefully governed community signals into one transparent analysis. Each run produces a dated, probabilistic forecast, records its assumptions, and connects the result to your Obsidian research journal so you can see what worked, what did not, and why.

Designed for independent investors and research teams, AEGIS combines a polished web terminal with a local-first SQLite ledger, an Obsidian knowledge base, a REST API, and an MCP interface for AI assistants. You keep control of your workspace; the method stays inspectable and the forecasts can be checked against outcomes. AEGIS is a decision-support and research tool, not investment advice or a promise of returns.

AEGIS (Autonomous Financial Intelligence & Risk Management System) adds four parts to the research terminal:

- **Command center**: engine, sources, market regime, decisions, portfolio and risk on one page, all read from your database.
- **Decision engine**: twelve independent modules and six possible conclusions, five of which say no.
- **Independent risk engine**: hard limits that no model or administrator can exceed, stress tests, suspension and emergency stop.
- **Paper trading**: a persistent simulated portfolio, filled at the next session with costs. There is no broker connection.

Models that fail validation are shown as rejected and cannot be activated. Today that includes all ten tested strategies, six of them ported from open-source projects, and the forecast itself: see the [validation study](docs/research/AEGIS-VALIDATION-2026-12.md) (`npm run research:validate`).

The project was previously called Méridien. Technical identifiers such as `MERIDIEN_*` and `Méridien-Vault` are [kept on purpose](docs/adr/021-identite-aegis.md).

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [License](LICENSE)

<details>
<summary>On this page</summary>

- [How it works](#how-it-works)
- [Run the demo](#run-the-demo)
- [Explore the research](#explore-the-research)
- [Join the project](#join-the-project)
- [Operate your own instance](#operate-your-own-instance)
- [Integrated financial intelligence](#integrated-financial-intelligence-v8)
- [License](#license)

</details>

**Help shape the next version.** We're building a research terminal where anyone can challenge a forecast, reproduce a result, or make the evidence easier to understand. [Pick a first contribution](#join-the-project) or [propose an idea](https://github.com/baclava684/Meridian-project/issues/new?template=proposal.md). No coding experience required.

## How it works

Suppose you assign a 70% probability to a stock rising over the next month. One correct call tells you little. **Across many comparable forecasts made at 70%, did the stock rise about seven times in ten?** That's the question calibration helps answer.

| Stage | What AEGIS does |
| --- | --- |
| Before a forecast | Reads company notes and previous analyses from your vault. |
| During analysis | Scores the thesis through seven weighted lenses, labels evidence as fact, estimate, or hypothesis, and records the dated forecast and its assumptions in SQLite. |
| At the forecast horizon | Compares predictions with observed outcomes when eligible market data is available. |
| Next review | Learns from resolved forecasts and updates Markdown notes while preserving your designated `HUMAN` sections. |

### Seven layers. One explainable investment thesis.

Instead of letting one headline or metric dominate the decision, AEGIS brings seven complementary perspectives together. Each layer has a transparent baseline weight (neutral regime), a defined role, and a visible contribution to the analysis. The weights are recalibrated cautiously from resolved forecasts; they are never tuned to promise a particular outcome.

| Analysis layer | Baseline weight | What it contributes |
| --- | ---: | --- |
| **Fundamentals** | 25% | Results, cash flows, and balance-sheet context: the company’s financial footing. |
| **Dividends** | 12% | Dividend amount, ex-dividend date, and coverage: income and sustainability context. |
| **Macro** | 15% | Rates, inflation, and energy: the wider forces that can change the investment case. |
| **News** | 15% | News feeds, sentiment, and potential impact: a view of what is changing now. |
| **Policy** | 10% | Regulation, sanctions, and tariffs: policy risks and catalysts. |
| **Sector** | 13% | Relative positioning: how the company sits within its industry. |
| **Community signals** | 10% | Authorized Discord contributors, with Bayesian shrinkage and safeguards against uncorroborated crowd influence. |

*Weights shown are the documented neutral-regime starting weights and total 100%. Missing evidence stays missing; it is not silently replaced with a made-up value. An experimental sector-momentum signal is deliberately neutralized until it is validated.*

The output is more than a score: it includes a P10–P50–P90 forecast range, a dated recommendation, assumptions, and invalidation conditions. Forecasts can then be reviewed against verified outcomes, helping you build a repeatable process rather than relying on memory or hindsight.

Use the web terminal, integrate the [REST API](openapi.yaml), or connect an AI assistant through the [Model Context Protocol (MCP) server](MCP.md).

## Run it with real data

You need [Node.js 22.16 or newer](https://nodejs.org/en/download) with npm. **No `npm install` required; the app has no external runtime dependencies.** The interface is available in French and English (switch in **Settings**).

### 1. Get the source

[Download the latest `main` branch as a ZIP](https://github.com/baclava684/Meridian-project/archive/refs/heads/main.zip), extract it, and open a terminal in the folder containing `package.json`. No Git required.

Prefer Git? Run these commands instead:

```bash
git clone https://github.com/baclava684/Meridian-project.git
cd Meridian-project
```

### 2. Configure a local workspace

Copy `.env.example` to `.env` using your file manager or terminal:

```bash
cp .env.example .env
```

On Windows PowerShell, use `Copy-Item .env.example .env`. The example binds the server to `HOST=127.0.0.1` and runs in **real mode**: `ENABLE_LIVE_FETCH=true` and `SEED_DEMO_DATA=false`. A fresh database receives only the watchlist declared in `config/watchlist.json` (identities: ticker, ISIN, sector — no market values), then the first real data load runs automatically: 10 years of daily prices, dividends, ECB/Eurostat/OECD macro series, AMF regulated publications, official news feeds, ESEF annual fundamentals, then forecasts. If your existing `.env` still says `ENABLE_LIVE_FETCH=false`, change it, and use a new `DB_PATH` if your current database holds demo data.

### 3. Start the terminal

```bash
npm run migrate
npm run bootstrap:real
npm start
```

`npm run bootstrap:real` performs the first real data load in the foreground and prints a summary (about 3–5 minutes); `npm start` alone does the same in the background. Behind an outbound HTTP proxy, set `NODE_USE_ENV_PROXY=1` (and `NODE_EXTRA_CA_CERTS` if the proxy re-signs TLS). The old fictional demo remains available on a separate database with `SEED_DEMO_DATA=true npm run seed`.

Open [the terminal](http://localhost:3000), then visit [Analyses](http://localhost:3000/analyses). Compare a company’s analysis with its Markdown notes in `Méridien-Vault/`. If the page doesn’t load, check [service health](http://localhost:3000/health) and the terminal logs.

Stop with `Ctrl+C`. Next time, just run `npm start`. Prefer a real desktop app, with its own icon and installer? See the [desktop guide](docs/DESKTOP.md).

> **Real mode is the default; demo data is opt-in, fictional and excluded from calibration.** Never seed a production database. AEGIS is a research tool, not investment advice.

## Explore the research

The quantitative research lab tests candidate signals separately from production models. Weekly discovery is off by default and requires verified closing prices. You can reproduce a synthetic benchmark without a live market feed:

```bash
npm run benchmark:algorithm -- --json
```

- **How are forecasts built?** Read the [forecasting algorithm](docs/ALGORITHM.md) and [forecast governance](docs/FORECAST-GOVERNANCE.md).
- **Do the results hold up?** Inspect the [benchmarks and limitations](docs/BENCHMARKS.md), [raw reports](docs/benchmarks/), and [rejected experiments](docs/DISCOVERY-REPORT.md).
- **Want to test a signal?** Start with the [quantitative research guide](docs/QUANTITATIVE-RESEARCH.md) and [event-driven simulation](docs/EVENT-SIMULATION.md).
- **Does the direction of a forecast beat chance?** No — see the [TD-001 report](docs/DIRECTION-REPORT-2026-12-21.md) (528 Paris-listed stocks, 10 years). AEGIS therefore publishes P10–P90 ranges without buy/sell calls ([ADR-019](docs/adr/019-retrait-appel-directionnel.md)); the live record is on the public `/registre` page.
- **Prefer the terminal?** The read-only [`meridien` CLI](docs/CLI.md) prints status, forecasts, the track record and company briefs as tables, JSON or CSV.

## Join the project

Our goal is a community where investors, researchers, designers, and developers build on each other's work, improving the terminal's interface and refining the forecasting algorithm together. One person can spot a confusing forecast, another can reproduce it, and a third can turn that example into a regression test. **You don't have to do all three.**

### Pick your first contribution

| Try this | Share your work |
| --- | --- |
| Open the demo and find one chart or label you can't explain. | [Report a problem](https://github.com/baclava684/Meridian-project/issues/new?template=problem.md) |
| Help someone reproduce a reported issue, even if it works on your machine. | [Find a conversation](https://github.com/baclava684/Meridian-project/issues) |
| Improve a setup step or sketch a clearer way to show uncertainty. | [Suggest an improvement](https://github.com/baclava684/Meridian-project/issues/new?template=proposal.md) |
| Reproduce a benchmark and document where the baseline wins. Negative results count. | [Share an experiment](https://github.com/baclava684/Meridian-project/issues/new?template=experiment.md) |

**Looking for a bigger challenge?** Explore the [roadmap](docs/LIMITATIONS-ROADMAP.md), then propose one small milestone with a way to measure success. Tell others where you need a collaborator: data review, design, implementation, or testing.

### Make your first pull request

Read the [contribution guide](CONTRIBUTING.md) for examples, review guidelines, and how to coordinate with other contributors.

For code changes, [browse issues](https://github.com/baclava684/Meridian-project/issues), fork the repository, and make one focused change. Check the [architecture](ARCHITECTURE.md) and [test guide](TESTS.md), then run:

```bash
npm ci  # Install locked development tools, including ESLint
npm run verify:all
```

`verify:all` runs syntax checks, ESLint, contract checks, the test suite, the build, and an end-to-end smoke test.

Open a pull request describing the problem, your solution, and how you tested it. Include before-and-after screenshots for interface changes or reproducible results for model changes.

**Want to help without writing code?** [Star AEGIS on GitHub](https://github.com/baclava684/Meridian-project) to find it again, or share it with someone who keeps an investment journal. Ask them how they check their old predictions.

## Operate your own instance

Before using real data, start with a clean database and vault. Read the [deployment runbook](RUNBOOK.md) and [security guide](SECURITY.md). The demo settings are not safe for public deployment.

Prefer containers? A minimal `Dockerfile` (Node 22, zero runtime dependencies) is included: `docker build -t meridien .` then `docker run -p 127.0.0.1:3000:3000 -v meridien-data:/app/data meridien`. The image binds `0.0.0.0` inside the container and expects secrets through `-e` variables; never bake a `.env` into it.

- Set `NODE_ENV=production`, replace `DEFAULT_ADMIN_API_KEY`, and generate a strong `SESSION_SECRET` of at least 32 characters. Never commit `.env`.
- Set `SITE_URL` to the public HTTPS origin of the instance (e.g. `https://example.org`): it feeds the sitemap, canonical tags and structured data, and production refuses to start without it.
- Use HTTPS, set `COOKIE_SECURE=true`, and keep `REQUIRE_AUTH_FOR_WRITES=true`. Enable `TRUST_PROXY` only behind a trusted proxy.
- Review [configuration options](.env.example), run `npm run migrate` and `npm run ops:check`, then start with `npm start`.

| Task | Command |
| --- | --- |
| Restart automatically during development | `npm run dev` |
| Run the test suite | `npm test` |
| Run the tests with coverage thresholds | `npm run test:coverage` |
| Import authorized market data | `npm run import:market -- prices.json` |
| Create a verified SQLite backup | `npm run db:backup` |
| Restore with the service stopped | `npm run db:restore -- backup.sqlite` |
| Start the MCP server | `npm run mcp` |
| Run in a container | `docker build -t meridien . && docker run -p 127.0.0.1:3000:3000 -v meridien-data:/app/data meridien` |

[Roadmap](docs/LIMITATIONS-ROADMAP.md) · [Maintenance](docs/MAINTENANCE.md) · [Dependencies](DEPENDENCIES.md) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [All technical docs](docs/)

## License

AEGIS is released under the [MIT License](LICENSE). Third-party components keep their own licenses ([third-party notices](THIRD_PARTY_NOTICES.md)).

## Integrated financial intelligence (V8)

The terminal brings analysis, signals, research, and administration into one navigation. These research views are designed to make their sources and limits visible—not to imply certainty or causation:

- **Insider disclosures** (`/insider`, `/insider/:ticker`): public SEC Form 4 records with sources, transaction/filing/collection dates, filters, and pagination. No fabricated records.
- **Political disclosures** (`/politique`): HATVP document catalogue and manually reviewed US imports, searchable by person, country, type, and title, with source links and pagination.
- **Market movers** (`/movers`): gainers, decliners, and volume from the locally available, non-synthetic universe. This is neither a real-time feed nor a comprehensive screener.
- **Cross-references** (`/cross-ref/:ticker`): a timeline of insider, political, and news documents explicitly linked to a ticker. It does not infer causality or predict price movements.
- **Quantitative research** (`/recherche`): an administrator-only lab for bounded experiment runs, hypotheses, a registry, and results. Models are never promoted automatically.

Live collection is optional. SEC fetching requires a valid `SEC_CONTACT_EMAIL` and `ENABLE_LIVE_FETCH=true`. HATVP collection additionally requires `ENABLE_POLITICAL_FETCH=true`, which is off by default. US political records must be imported by an administrator after human review and verification of access and reuse terms; the project does not accept eFD terms on your behalf. Views remain empty when no eligible data is available.

For scope, verification, and limitations, see the [V8 delivery notes](docs/V8-DELIVERY.md), [insider disclosures](docs/INSIDER.md), [political disclosures](docs/POLITICAL-DISCLOSURES.md), [market movers](docs/MARKET-MOVERS.md), and [cross-referencing guide](docs/CROSS-REFERENCING.md).
