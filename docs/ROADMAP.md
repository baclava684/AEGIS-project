# Next actions

The only list of what remains to be done. The state of the project and the meaning of the `TD-…` numbers are in [Current state](STATUS.md).

How to use it: take one line, say in an issue that you are on it, and remove the line in the pull request that finishes it. Git keeps the history.

## Only the owner can do it

| Action | Why |
|---|---|
| Revoke the FMP key found in the Git history (commit `388d84b`) | Anyone can read the history of a public repository. A deleted line is still there |
| Protect the branch `stable`, and require the checks `browser` and `desktop` on `main` | What reaches `stable` is installed on the computers of the users |
| Buy a code-signing certificate | Windows warns before running the installer |
| Choose a source with delisted companies and dated fundamentals | Without it no new strategy can be judged (TD-001, TD-004, TD-005) |
| Add the key of a second price provider | Cross-checked closes (TD-002) |
| Enter a real `SEC_CONTACT_EMAIL` | The SEC refuses anonymous collection |
| Decide how long SEC observations and HATVP data are kept, and whether to turn HATVP on | It is personal data for the second one. No duration was invented |

## Next, by usefulness

| # | Action | Notes |
|---:|---|---|
| 1 | Compress `/`, `/app.js` and the large answers, and add an `ETag` | The nonce of the security policy changes with each answer |
| 2 | Read-only MCP tools for decisions, risk and the simulated portfolio | No tool may create an order or change a limit |
| 3 | Decide what to do with five modules that no page uses: `options`, `credit`, `fixedincome`, `performance`, `crossvalidation` in `src/engine/quant/` | Connect them or remove them |
| 4 | Count purchase taxes in the validation study and the backtests | Only the simulated portfolio counts them. It changes published results: old and new figures side by side |
| 5 | Replay captured answers of the live sources in the tests | TD-A2 |
| 6 | Check the covariance forecasts out of sample | Nothing says today whether the risk page underestimates the risk |
| 7 | Check the protocol of the links in Admin › Providers | TD-A1 |
| 8 | Follow `promo/` and the Docker image in Dependabot, and scan the image | Neither is followed today |
| 9 | Rank the features of a small universe by their measure, or refuse it | TD-A4, with an ADR |
| 10 | Mean error and stability in the production scorecard | TD-011 |

## Later

- **Insiders**: merge the amendments under explicit rules, go back in history, add the AMF for France. Never deduce a ticker from a name alone.
- **Point-in-time register**: what was known on each day, and which sources are independent. Needed before any score or alert built on cross-references.
- **Market movers**: a defined universe, corporate actions, adjusted prices.
- **Accounts**: named users with their own keys. A product decision first.
- **Quality**: a test with a real screen reader, Firefox and Safari, load tests, an outside security review, the rest of level 1 of OWASP ASVS.
- **Desktop**: a macOS build, and the Electron switches that need a new installer.
- **Research**: compare the SPA test with the Reality Check on real data ([ADR-040](adr/040-spa-next-to-the-reality-check.md)), and merge the two research engines only if a measure justifies it.
- **Vault**: notes for insiders, political disclosures and alerts.

## Not planned

| Idea | Why |
|---|---|
| Real orders, or any broker connection | Simulation only: [ADR-020](adr/020-aegis-decision-risque-simulation.md) |
| Turning a rejected strategy or signal back on | It takes a new study, registered in advance, on data without survivorship bias |
| Scraping behind an anti-bot page, a paywall or an agreement | Against the source policy: [ADR-005](adr/005-source-selection-and-compliance.md) |
| Model ensembles, or a calibration forced to look better | Tested or not demonstrable here: [archived limits](archive/LIMITATIONS-ROADMAP.md#3-rejected-features-and-why) |
