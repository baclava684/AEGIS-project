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
| 1 | Count purchase taxes in the validation study | The simulated portfolio, the decisions and the strategies count them. It changes published results: old and new figures side by side |
| 2 | Replay captured answers of the sources left: company reports (filings.xbrl.org), US Treasury, FRED, World Bank, IMF, BIS, New York Fed | TD-A2. Add them to `tests/helpers/recorded-answers.js`, then `node scripts/record-sources.js`. Not Yahoo nor the press: their answers cannot be published here |
| 3 | Rank the features of a small universe by their measure, or refuse it | TD-A4, with an ADR |
| 4 | Correct the formula of the forecasts that have no learned correction yet | TD-020, low priority, with an ADR |

## Later

- **Insiders**: merge the amendments under explicit rules, go back in history, add the AMF for France. Never deduce a ticker from a name alone.
- **Point-in-time register**: what was known on each day, and which sources are independent. Needed before any score or alert built on cross-references.
- **Market movers**: a defined universe, corporate actions, adjusted prices.
- **Accounts**: named users with their own keys. A product decision first.
- **Quality**: a test with a real screen reader, Firefox and Safari, load tests, an outside security review, the rest of level 1 of OWASP ASVS.
- **Background service**: install it on a real Windows, macOS and Linux session, then measure a run of 30 days (restarts, memory, missed jobs).
- **Local AI**, in this order. Each step has a result to reach before the next one:
  1. Run a real model on the computer that will be used, and note speed, memory and errors (`GET /api/v1/admin/local-ai`).
  2. Write 50 questions whose answer is known. Compare the search by words and by meaning, and measure the share of answers that are right, refused and wrong. Keep the model that is wrong least often, not the largest.
  3. A search page in the terminal, and the settings of the local AI without editing `.env`.
  4. Read the content of the filings (PDF, HTML), and not only their title, with their licence and their size limits.
  5. Merge the results by relevance with a re-ranking model, only if step 2 shows a gain.
  6. Tools for the model, read-only and one by one, with their own ADR. Never an order, a limit or a setting.
- **Desktop**: start with the session, for those who do not have Node; a macOS build, and the Electron switches that need a new installer.
- **Research**: compare the SPA test with the Reality Check on real data ([ADR-040](adr/040-spa-next-to-the-reality-check.md)), and merge the two research engines only if a measure justifies it.
- **Vault**: notes for insiders, political disclosures and alerts.

## Not planned

| Idea | Why |
|---|---|
| Real orders, or any broker connection | Simulation only: [ADR-020](adr/020-aegis-decision-risque-simulation.md) |
| Turning a rejected strategy or signal back on | It takes a new study, registered in advance, on data without survivorship bias |
| Scraping behind an anti-bot page, a paywall or an agreement | Against the source policy: [ADR-005](adr/005-source-selection-and-compliance.md) |
| Model ensembles, or a calibration forced to look better | Tested or not demonstrable here: [archived limits](archive/LIMITATIONS-ROADMAP.md#3-rejected-features-and-why) |
