<p align="center">
  <img src="assets/icons/icon-192.png" width="88" height="88" alt="AEGIS logo">
</p>

<h1 align="center">AEGIS</h1>

<p align="center"><strong>The trading research terminal that shows its evidence, its uncertainty and its failures.</strong></p>

<p align="center">
Open source and self-hosted. Explainable P10–P50–P90 forecasts, risk limits no model can override, and paper trading,
all recorded in your own database and Obsidian vault.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/status-work_in_progress-orange" alt="Status: work in progress">
  <img src="https://img.shields.io/badge/orders-simulation_only-346751" alt="Orders: simulation only">
  <a href="https://github.com/baclava684/AEGIS-project/actions/workflows/ci.yml"><img src="https://github.com/baclava684/AEGIS-project/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a>
  <a href="https://nodejs.org/en/download"><img src="https://img.shields.io/badge/Node.js-22.16%2B-346751" alt="Node.js 22.16 or newer"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
</p>

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a> ·
  <a href="#demo"><strong>Demo</strong></a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="LICENSE">License</a> ·
  <a href="SECURITY.md">Security</a>
</p>

![AEGIS company page in demo mode: price chart with a P10, P50 and P90 forecast, the conditions that would invalidate it, and arguments labelled fact, estimate or hypothesis](assets/screenshots/company-analysis.png)

<p align="center"><sub>The real terminal in demo mode. Every price and forecast shown is fictitious.</sub></p>

> [!IMPORTANT]
> **Work in progress.** AEGIS is a research tool, not investment advice. It has no broker connection and cannot place a real order. An integrated trading bot is planned; it is not available. No return is promised, and [our own tests](#what-we-tested-and-what-failed) have not found a strategy that beats a simple benchmark.

## What you get

| | Available today |
| --- | --- |
| **Explainable forecasts** | A P10–P50–P90 range per horizon, with its assumptions, sources and invalidation conditions. Each argument is labelled fact, estimate or hypothesis. |
| **Independent risk control** | Position, exposure, drawdown, liquidity and correlation limits, stress tests and an emergency stop. The risk engine never sees a model's score, and neither the API nor an administrator can exceed its hard bounds. |
| **Paper trading** | A persistent simulated portfolio. Orders fill at the next session at the earliest, with fees, slippage and a volume cap. |
| **Public track record** | Published forecasts compared with attested closing prices, and a hash chain that lets anyone who kept an earlier fingerprint detect a rewrite. |
| **Obsidian vault** | Company, forecast and strategy notes in Markdown. Your `HUMAN` sections are never modified. |
| **MCP server, REST API, CLI** | Connect an [AI assistant](MCP.md) with scoped keys, use the [REST API](openapi.yaml), or read results from the [command line](docs/CLI.md). |

**Planned, not available:** the integrated trading bot. Moving beyond simulation would first need its own design decision, a separate connector and a security and compliance review ([ADR-020](docs/adr/020-aegis-decision-risque-simulation.md)).

## What we tested, and what failed

A model that fails validation is displayed as rejected and cannot be activated. That is the current state of most of them.

| Question | Result | Evidence |
| --- | --- | --- |
| Does a tested strategy beat an equal-weight benchmark? | **No.** 10 strategies tested, 10 rejected, including methods ported from Qlib, FinRL, PyPortfolioOpt and Riskfolio-Lib. | [Validation study](docs/research/AEGIS-VALIDATION-2026-12.md) |
| Does the forecast direction beat chance? | **No.** 50.3% balanced accuracy at 30 days, 95% CI [49.8, 50.9]. AEGIS therefore publishes ranges, not buy or sell calls. | [Direction report](docs/DIRECTION-REPORT-2026-12-21.md) |
| Is the forecast strong enough to drive decisions? | **No.** Brier skill gain of 0.0022; the gate requires 0.01. | [Validation study](docs/research/AEGIS-VALIDATION-2026-12.md) |
| Do the P10–P90 ranges hold? | **Approximately.** The nominal 80% band covered 83.7%, 82.9% and 79.7% of outcomes at 30, 90 and 180 days. | [Direction report](docs/DIRECTION-REPORT-2026-12-21.md) |
| Does the volatility regime carry information? | **Yes, on this sample.** High-volatility states preceded volatility 10.6 points higher over 21 sessions, interval [5.6, 16.7]. | [Validation study](docs/research/AEGIS-VALIDATION-2026-12.md) |

**Read these with care.** The direction report covers 528 Paris-listed stocks over 10 years; the validation study covers 40 liquid stocks from 2018 to 2026. Both use only companies still listed today, so absolute returns are overstated. A wide interval means "not demonstrated", not "proven to be zero". See the [known limits](docs/LIMITATIONS-ROADMAP.md) and the [benchmarks](docs/BENCHMARKS.md).

## Demo

The demo runs **on your machine only**; there is no hosted version. It uses fictitious data, makes no market-data request and needs no account. You need [Node.js 22.16 or newer](https://nodejs.org/en/download) and nothing else: there is no `npm install` step.

```bash
git clone https://github.com/baclava684/AEGIS-project.git
```

```bash
cd AEGIS-project
```

Linux and macOS:

```bash
SEED_DEMO_DATA=true ENABLE_LIVE_FETCH=false DB_PATH=./data/demo.db OBSIDIAN_VAULT_PATH=./Demo-Vault npm start
```

Windows PowerShell:

```powershell
$env:SEED_DEMO_DATA="true"; $env:ENABLE_LIVE_FETCH="false"; $env:DB_PATH="./data/demo.db"; $env:OBSIDIAN_VAULT_PATH="./Demo-Vault"; npm start
```

Open <http://localhost:3000/analyses/AIR.PA>. A banner reminds you on every page that the figures are fictitious. Stop with `Ctrl+C`. To remove the demo, delete `data/demo.db*` and `Demo-Vault/`.

No Git? [Download the ZIP](https://github.com/baclava684/AEGIS-project/archive/refs/heads/main.zip), extract it and run the last command in that folder.

## Quick start

This runs AEGIS with real data. Get the code as in the [demo](#demo), then, in the project folder:

1. Create your configuration. The example file listens on `127.0.0.1` only and enables live collection. On PowerShell, use `Copy-Item .env.example .env`.

   ```bash
   cp .env.example .env
   ```

2. Load the first real data set: 10 years of daily prices, dividends, ECB, Eurostat and OECD series, regulated publications, news and annual fundamentals for the companies in [`config/watchlist.json`](config/watchlist.json). Allow 5 to 15 minutes, depending on your network and machine. Each step prints its status, and a source that does not answer is reported, not hidden.

   ```bash
   npm run bootstrap:real
   ```

3. Start the terminal and open <http://localhost:3000>.

   ```bash
   npm start
   ```

Next time, `npm start` is enough. If a page does not load, check <http://localhost:3000/health> and the terminal logs. Behind an outbound proxy, set `NODE_USE_ENV_PROXY=1`, and `NODE_EXTRA_CA_CERTS` if it re-signs TLS.

The interface is in English by default; French is available in **Settings**. Prefer a desktop application, with its own icon and installer? See the [desktop guide](docs/DESKTOP.md).

## How it works

| Stage | What AEGIS does |
| --- | --- |
| Before a forecast | Reads the company's notes and past analyses from your vault. |
| Analysis | Weighs seven layers, labels the evidence, and records the dated forecast and its assumptions in SQLite. |
| Decision | Checks freshness, coverage, contradictions, demonstrated skill, costs and risk limits. Six conclusions are possible; five of them say no. |
| At the horizon | Compares the forecast with an attested closing price, when one is available. |
| Next review | Learns cautiously from resolved forecasts and updates the notes. |

<details>
<summary>The seven analysis layers and their starting weights</summary>

| Layer | Weight | Contribution |
| --- | ---: | --- |
| Fundamentals | 25% | Results, cash flow and balance sheet. |
| Macro | 15% | Rates, inflation and energy. |
| News | 15% | Recent items, sentiment and potential impact. |
| Sector | 13% | Relative position in the industry. Currently neutralized: its momentum signal failed validation ([ADR-013](docs/adr/013-neutralisation-momentum-non-valide.md)). |
| Dividends | 12% | Amount, ex-dividend date and coverage. |
| Policy | 10% | Regulation, sanctions and tariffs. |
| Community signals | 10% | Authorized Discord contributors, only after 20 resolved forecasts, with Bayesian shrinkage. |

These are the neutral-regime starting weights. Missing evidence stays missing; it is never replaced with an invented value.

</details>

The terminal also covers [insider transactions](docs/INSIDER.md), [political disclosures](docs/POLITICAL-DISCLOSURES.md), [market movers](docs/MARKET-MOVERS.md), [dividends](docs/DIVIDENDS.md), [alerts](docs/ALERTS.md), a [document timeline per stock](docs/CROSS-REFERENCING.md) and an administrator-only [research lab](docs/QUANTITATIVE-RESEARCH.md). A view stays empty when no eligible data exists.

## Run your own instance

The demo settings are not safe for a public deployment. Read the [runbook](RUNBOOK.md) and the [security policy](SECURITY.md) first, and start from a clean database and vault.

- Set `NODE_ENV=production`, `SITE_URL`, `COOKIE_SECURE=true`, and strong values for `SESSION_SECRET` and `DEFAULT_ADMIN_API_KEY`. Production refuses to start without them.
- Serve it over HTTPS, keep `REQUIRE_AUTH_FOR_WRITES=true`, and never commit `.env`.
- Run `npm run ops:check` before you start.

| Task | Command |
| --- | --- |
| Restart automatically during development | `npm run dev` |
| Create a verified SQLite backup | `npm run db:backup` |
| Restore, with the service stopped | `npm run db:restore -- backup.sqlite` |
| Import market data you are allowed to use | `npm run import:market -- prices.json` |
| Start the MCP server (requires `AEGIS_API_KEY`) | `npm run mcp` |
| Reproduce a synthetic benchmark | `npm run benchmark:algorithm -- --json` |
| Rerun the validation study on your database | `npm run research:validate` |

A minimal [`Dockerfile`](Dockerfile) is included. Pass secrets with `-e`; never copy a `.env` file into the image.

```bash
docker build -t aegis .
```

```bash
docker run --rm -p 127.0.0.1:3000:3000 -v aegis-data:/app/data aegis
```

**Documentation:** [architecture](ARCHITECTURE.md) · [forecasting algorithm](docs/ALGORITHM.md) · [forecast governance](docs/FORECAST-GOVERNANCE.md) · [tests](TESTS.md) · [maintenance](docs/MAINTENANCE.md) · [dependencies](DEPENDENCIES.md) · [all technical docs](docs/)

## Contributing

You do not need to write code to help. Open the demo and [report one label or chart you cannot explain](https://github.com/baclava684/AEGIS-project/issues/new?template=problem.md), [propose an improvement](https://github.com/baclava684/AEGIS-project/issues/new?template=proposal.md), or [share an experiment](https://github.com/baclava684/AEGIS-project/issues/new?template=experiment.md). Negative results count.

For code, read the [contribution guide](CONTRIBUTING.md), then run the full check before you open a pull request:

```bash
npm ci
```

```bash
npm run verify:all
```

## Security

Do not report a vulnerability in a public issue. Follow the [security policy](SECURITY.md).

## License

AEGIS is released under the [MIT License](LICENSE). Third-party components keep their own licenses: see the [third-party notices](THIRD_PARTY_NOTICES.md).
