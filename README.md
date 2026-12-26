<p align="right"><strong>English</strong> · <a href="README.fr.md">Français</a></p>

<p align="center"><img src="assets/icons/icon-192.png" width="88" height="88" alt="AEGIS logo"></p>

<h1 align="center">AEGIS</h1>

<p align="center"><strong>The trading research terminal that shows its evidence, its doubts and its failures.</strong></p>

<p align="center">
  <img src="https://img.shields.io/badge/status-work_in_progress-orange" alt="Status: work in progress">
  <img src="https://img.shields.io/badge/version-1.1.0-2FAE78" alt="Version 1.1.0">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2FAE78" alt="MIT license"></a>
  <a href="https://github.com/baclava684/AEGIS-project/actions/workflows/delivery.yml"><img src="https://github.com/baclava684/AEGIS-project/actions/workflows/delivery.yml/badge.svg?branch=main" alt="CI status"></a>
  <img src="https://img.shields.io/badge/platforms-Windows_%7C_Linux_%7C_macOS-2FAE78" alt="Runs from source on Windows, Linux and macOS">
  <a href="https://nodejs.org/en/download"><img src="https://img.shields.io/badge/Node.js-22.16%2B-2FAE78" alt="Node.js 22.16 or newer"></a>
</p>

<!-- VIDEO: after hosting the video on GitHub, paste its https://github.com/user-attachments/assets/… address alone on the next line. -->

<p align="center">
  <a href="https://github.com/baclava684/AEGIS-project/raw/main/assets/promo.mp4"><img src="assets/promo.webp" width="860" alt="The whole AEGIS video, without sound: the launch animation, the pages of the terminal, a P10 to P90 forecast, and a simulated order refused by the risk engine"></a>
</p>

<p align="center"><sub><a href="https://github.com/baclava684/AEGIS-project/raw/main/assets/promo.mp4"><strong>▶ Download the video with sound</strong></a> (44 s, 8 MB). Real screens in demo mode: every price and forecast is fictitious.</sub></p>

<p align="center">
  <a href="https://github.com/baclava684/AEGIS-project/releases/download/v1.1.0/AEGIS-Setup-1.1.0.exe"><img src="https://img.shields.io/badge/⬇_Download_for_Windows-0F7A50?style=for-the-badge" height="42" alt="Download AEGIS for Windows"></a>
  <a href="https://github.com/baclava684/AEGIS-project/releases/download/v1.1.0/AEGIS-1.1.0.AppImage"><img src="https://img.shields.io/badge/⬇_Download_for_Linux-0F7A50?style=for-the-badge" height="42" alt="Download AEGIS for Linux"></a>
</p>

<p align="center"><sub>Windows 10 and 11 · Linux AppImage, or <a href="https://github.com/baclava684/AEGIS-project/releases/download/v1.1.0/aegis-desktop_1.1.0_amd64.deb">.deb</a> for Debian and Ubuntu · <a href="https://github.com/baclava684/AEGIS-project/releases/latest">all files and checksums</a><br>
Not signed yet: Windows shows "Unknown publisher" (<a href="docs/DESKTOP.md">desktop guide</a>). macOS: use the <a href="#quick-start">quick start</a>.<br>
The application then <a href="docs/DESKTOP.md#automatic-updates">updates itself</a>, with <a href="https://git-scm.com/downloads">Git</a>.</sub></p>

> [!IMPORTANT]
> **Work in progress.** AEGIS is a research tool, not investment advice. It has no broker connection and cannot place a real order. An integrated trading bot is planned; it is not available.

## Why AEGIS?

- **You see the doubt, not only the target.** Each forecast is a P10–P50–P90 range, with the conditions that would prove it wrong.
- **You know what you are reading.** Every argument is labelled fact, estimate or hypothesis. A missing value says so; it is never shown as zero.
- **Risk has the last word.** The risk engine never sees a model's score, and no model can override its limits.
- **Your research stays yours.** AEGIS runs on your machine and keeps its data in your own database and Obsidian vault.
- **Failures are published.** We tested 10 strategies and rejected all 10. [See the results](#what-we-tested).

## Quick start

You need [Git](https://git-scm.com/downloads) and [Node.js 22.16 or newer](https://nodejs.org/en/download). Nothing else to install, no account.

**Linux and macOS**

```bash
git clone https://github.com/baclava684/AEGIS-project.git
cd AEGIS-project
SEED_DEMO_DATA=true ENABLE_LIVE_FETCH=false DB_PATH=./data/demo.db OBSIDIAN_VAULT_PATH=./Demo-Vault npm start
```

**Windows PowerShell**

```powershell
git clone https://github.com/baclava684/AEGIS-project.git
cd AEGIS-project
$env:SEED_DEMO_DATA="true"; $env:ENABLE_LIVE_FETCH="false"; $env:DB_PATH="./data/demo.db"; $env:OBSIDIAN_VAULT_PATH="./Demo-Vault"; npm start
```

Open <http://localhost:3000>. You are in the demo: decisions, risk checks and a simulated portfolio on eight companies. The companies are real, their figures are fictitious. Only the strategy study under **Models and validation** comes from real prices. Press `Ctrl+C` to stop.

The terminal shows an administrator key once. You need it only to change something: enter it in **System > Administration**.

Ready for real data, Docker or a server? Follow [Getting started](docs/GETTING-STARTED.md).

## Features

- **Forecasts:** ranges, sources and invalidation conditions for each company.
- **Paper trading:** simulated orders with fees, purchase taxes, slippage and a volume cap.
- **Risk center:** limits, stress tests and an emergency stop.
- **Track record:** past forecasts compared with verified closing prices.
- **Obsidian notes:** Markdown that AEGIS updates without touching what you wrote.
- **Market watch:** published accounts, official releases, dividends, insider transactions, political disclosures and alerts.
- **Weekly report:** prices, releases, forecasts, risks, and what AEGIS does not know.
- **Laboratory:** looks for a signal in the prices, and publishes what fails too.
- **Open interfaces:** [MCP server](MCP.md) for AI assistants, [REST API](openapi.yaml) and [command line](docs/CLI.md).
- **Automatic updates:** the desktop application receives each change whose checks are all green, tries it before using it, and goes back if it does not start.
- **English and French** interface.

[What is new](docs/WHATS-NEW.md) · [How it works](docs/HOW-IT-WORKS.md) · [Architecture](ARCHITECTURE.md) · [Algorithm](docs/ALGORITHM.md) · [Current state and limits](docs/STATUS.md) · [Next actions](docs/ROADMAP.md) · [All docs](docs/)

## What we tested

| Question | Answer |
| --- | --- |
| Does a tested strategy beat a simple benchmark? | **No.** 10 tested, 10 rejected. |
| Does the forecast direction beat chance? | **No.** 50.3% at 30 days. AEGIS gives no buy or sell call. |
| Do the P10–P90 ranges hold? | **Approximately.** The 80% band covered 79.7% to 83.7% of outcomes. |

These tests have limits of their own. [Read the full results, the method and the caveats](docs/HOW-IT-WORKS.md#what-we-tested-and-what-failed).

## Contributing

Try the demo and tell us about one label or chart you could not understand: that is already a real contribution.
The [contribution guide](CONTRIBUTING.md) covers the rest, from a typo to a pull request.

Found a vulnerability? Please follow the [security policy](SECURITY.md), not a public issue.

## License

AEGIS is released under the [MIT License](LICENSE). Third-party components keep [their own licenses](THIRD_PARTY_NOTICES.md).

Video music: ["Beauty Flow"](https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1900008) by Kevin MacLeod (incompetech.com), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Excerpt with fades and adjusted volume.

Thank you to [everyone who contributes](https://github.com/baclava684/AEGIS-project/graphs/contributors), with code, a question or a failed experiment.
