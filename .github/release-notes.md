**Work in progress.** AEGIS is a research tool, not investment advice. It has no broker connection and cannot place a real order. The integrated trading bot is planned, not available.

## What's new in 1.0.1

**Figures that said more than they measured**

- Risks on a company page: a risk that nothing measures now reads "not estimated". It showed a percentage computed from something else. The risk of closing below P10 shows 10%, which is what P10 means.
- Revenue and free cash flow use the currency of the company's filing. They were always shown in euros.
- Strategies never divide a cash flow in dollars by a market value in euros.
- The forecast model is called better than the baseline only from the threshold AEGIS requires. It does not reach it today, and the page says so.
- The home page now warns you when a simulated portfolio exceeds a risk limit.

Recommendations already stored keep their old percentages until the next analysis of each company.

**A complete demo:** decisions, simulated portfolio, risk and models are filled with fictitious figures, labelled as such.

**To update:** close AEGIS, then install this version over the previous one. Your data folder is not touched.

## Download

| System | File |
| --- | --- |
| Windows 10 and 11 | `.exe` |
| Linux (Debian, Ubuntu) | `.deb` |
| Linux (other distributions) | `.AppImage` |
| macOS | No installer yet: [run it from source](https://github.com/baclava684/AEGIS-project#quick-start) |

The installers are not signed, so Windows shows "Unknown publisher". Compare your file with `SHA256SUMS.txt` to check it. There is no automatic update.

First launch, data folder and known limits: [desktop guide](https://github.com/baclava684/AEGIS-project/blob/main/docs/DESKTOP.md).
