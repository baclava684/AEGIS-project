# How AEGIS works

What the terminal does today, how a forecast is made, and what our own tests found.

![AEGIS company page in demo mode: price chart with a P10, P50 and P90 forecast, the conditions that would invalidate it, and arguments labelled fact, estimate or hypothesis](../assets/screenshots/company-analysis.png)

*The real terminal in demo mode. Every price and forecast shown is fictitious.*

## What you get

| | Available today |
| --- | --- |
| **Explainable forecasts** | A P10–P50–P90 range per horizon, with its assumptions, sources and invalidation conditions. Each argument is labelled fact, estimate or hypothesis. |
| **Independent risk control** | Position, exposure, drawdown, liquidity and correlation limits, stress tests and an emergency stop. The risk engine never sees a model's score, and neither the API nor an administrator can exceed its hard bounds. |
| **Paper trading** | A persistent simulated portfolio. Orders fill at the next session at the earliest, with fees, [purchase taxes](PURCHASE-TAXES.md), slippage and a volume cap. |
| **Public track record** | Published forecasts compared with attested closing prices, and a hash chain that lets anyone who kept an earlier fingerprint detect a rewrite. |
| **Obsidian vault** | Company, forecast and strategy notes in Markdown. Your `HUMAN` sections are never modified. |
| **MCP server, REST API, CLI** | Connect an [AI assistant](../MCP.md) with scoped keys, use the [REST API](../openapi.yaml), or read results from the [command line](CLI.md). |

**Planned, not available:** the integrated trading bot. Moving beyond simulation would first need its own design decision, a separate connector and a security and compliance review ([ADR-020](adr/020-aegis-decision-risque-simulation.md)).

## From notes to forecast

| Stage | What AEGIS does |
| --- | --- |
| Before a forecast | Reads the company's notes and past analyses from your vault. |
| Analysis | Weighs seven layers, labels the evidence, and records the dated forecast and its assumptions in SQLite. |
| Decision | Checks freshness, coverage, contradictions, demonstrated skill, costs and risk limits. Six conclusions are possible; five of them say no. |
| At the horizon | Compares the forecast with an attested closing price, when one is available. |
| Next review | Learns cautiously from resolved forecasts and updates the notes. |

### The seven analysis layers

| Layer | Weight | Contribution |
| --- | ---: | --- |
| Fundamentals | 25% | Results, cash flow and balance sheet. |
| Macro | 15% | Rates, inflation and energy. |
| News | 15% | Recent items, sentiment and potential impact. |
| Sector | 13% | Relative position in the industry. Currently neutralized: its momentum signal failed validation ([ADR-013](adr/013-neutralisation-momentum-non-valide.md)). |
| Dividends | 12% | Amount, ex-dividend date and coverage. |
| Policy | 10% | Regulation, sanctions and tariffs. |
| Community signals | 10% | Authorized Discord contributors, only after 20 resolved forecasts, with Bayesian shrinkage. |

These are the neutral-regime starting weights. Missing evidence stays missing; it is never replaced with an invented value.

The terminal also covers [insider transactions](INSIDER.md), [political disclosures](POLITICAL-DISCLOSURES.md), [market movers](MARKET-MOVERS.md), [dividends](DIVIDENDS.md), [alerts](ALERTS.md), a [document timeline per stock](CROSS-REFERENCING.md) and an administrator-only [research lab](QUANTITATIVE-RESEARCH.md). A view stays empty when no eligible data exists.

## What we tested, and what failed

A model that fails validation is displayed as rejected and cannot be activated. That is the current state of most of them.

| Question | Result | Evidence |
| --- | --- | --- |
| Does a tested strategy beat an equal-weight benchmark? | **No.** 10 strategies tested, 10 rejected, including methods ported from Qlib, FinRL, PyPortfolioOpt and Riskfolio-Lib. | [Validation study](research/AEGIS-VALIDATION-2026-12.md) |
| Does the forecast direction beat chance? | **No.** 50.3% balanced accuracy at 30 days, 95% CI [49.8, 50.9]. AEGIS therefore publishes ranges, not buy or sell calls. | [Direction report](research/DIRECTION-REPORT-2026-12-21.md) |
| Is the forecast strong enough to drive decisions? | **No.** Brier skill gain of 0.0022; the gate requires 0.01. | [Validation study](research/AEGIS-VALIDATION-2026-12.md) |
| Do the P10–P90 ranges hold? | **Approximately.** The nominal 80% band covered 83.7%, 82.9% and 79.7% of outcomes at 30, 90 and 180 days. | [Direction report](research/DIRECTION-REPORT-2026-12-21.md) |
| Do calm stocks rise more often? | **Yes, a little; not enough to be used.** Registered before the computation: 0.561 on 20 dates, interval [0.507, 0.606], 0.5 is chance. The probability drawn from it does worse than the average. | [Report](research/VOLATILITY-DIRECTION-2026-12-26.md) |
| Do the accounts of companies help? | **Unknown.** Their weight, a quarter of a decision, is a choice. Four and a half years of tagged reports cannot show an effect of the usual size. | [Measure](research/ACCOUNTS-POWER-2026-12-26.md) |
| Does the volatility regime carry information? | **Yes, on this sample.** High-volatility states preceded volatility 10.6 points higher over 21 sessions, interval [5.6, 16.7]. | [Validation study](research/AEGIS-VALIDATION-2026-12.md) |

**Read these with care.** The direction report covers 528 Paris-listed stocks over 10 years; the validation study covers 40 liquid stocks from 2018 to 2026. Both use only companies still listed today, so absolute returns are overstated. A wide interval means "not demonstrated", not "proven to be zero". See the [known limits](STATUS.md#known-limits) and the [benchmarks](BENCHMARKS.md).
