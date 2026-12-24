# Work log

## 2026-12-23

- 21:39 Mission started. `main` at `eebdd56`, no open pull request, no open issue. The local branch `pr80-merge` was already merged. A stash on `claude/lot-5-large-functions` (39 lines in `src/routes/data.js`) was left untouched.
- Static checks, dependency audit and full test suite green on `main`.
- Read the risk engine, simulated portfolio, HTTP server, link rendering and covariance code.
- Pull request 83: two gaps in the correlation limit.
- Pull requests 84 to 89 opened, checked and merged. Two were red first: see PULL_REQUESTS.md.
- A first correction of the unstable test was wrong: measured, it still failed 11 times of 50. The real cause was the compression of the answers.
- Real-size timing of 68 routes and 13 jobs. Two of my measuring methods were wrong and were replaced before any conclusion.
- Pull request 92: one failing stock stopped the forecasts of the others.
- Pages opened at real size with a portfolio, on three widths. Pull request 93: dates one day early in America. Pull request 94: score without a measure, cut tables.
- Mistake: browser checks run together with the full suite. Three tests failed from the load; confirmed by three clean runs alone.
- 22:47 Resumed. PR 94, 96 and 97 merged. `promo/` rendered after PR 91: two images, correct.
- Eighteen demo pages looked at. PR 98: two panels without data since the first version, found by eye then by a tool that became a check. PR 99: raw amounts in the weekly report.
- The same tool on the database of 505 stocks finds no other wrong name.
- 23:05 PR 98 and 99 merged. PR 100: 49 tables to scroll sideways on a phone, now 2 (the correlation matrices).
- A wrong guess on the way: I blamed the loading of the typefaces for a table still cut in French. Inspected, it was a label that could not wrap.
- 23:15 Collectors called once against the real services. Eurostat: three dead series, PR 101. GLEIF, ECB, regulated information, ECB news: correct.
- OECD: four errors 500, then none. I suspected two headers in turn; both tests were negative, and the same script works again. An outage of theirs: nothing changed in AEGIS.
- PR 100 merged after a red check, explained in the pull request.
- These calls use a generic client name. The very first network test of the mission, by hand, had used the public client name of AEGIS on six sites.
- 23:39 The owner merged PR 95 (Node 22 types), then PR 101 at 23:41.
- 23:40 First run of the weekly check: a false alarm on FRED led to a real defect, PR 102.
- 23:50 Mean error of the forecasts measured on real prices: worse than "no change". Looking for the reason led to the calibration gap, PR 104.
- Mistakes of this cycle: a commit made before reading the result of its test (the fake FRED had a wrong column name, corrected in the next commit); two failed starts of a measuring script; a screen check that only tested English at first.
- 2026-12-24 00:12 The four sources without an answer looked at one by one, PR 106.
- TD-020 measured: a median on the price of the day and real sessions help without a learned correction (loss 2.855 instead of 2.951) and bring nothing with it (2.852 against 2.843). Low priority; PR 105 corrected.
- Two hypotheses of mine refuted: the ECB does not refuse GitHub (a passing outage), and the World Bank did not fail by chance (it is slow the first time it receives an address; predicted, then confirmed by a second identical run).
- One subagent used to read the pages of the BIS and of the IMF: both are blocked by the network of this session, nothing was read.
- 00:50 Scheduled wake-up. Sources that need no key added to the weekly check, PR 108.
- 00:52 The yearly file of the US House led to the question of 1 January, and `faketime` to the test that would have blocked every delivery from 26 December. PR 107, merged at 01:36.
- Mistakes of this cycle: "no package to install" in the workflow Clock (the tests need two); a test dividend with an invalid creation date, never shown, that the demo hid until the run 400 days ahead; two false alarms of the source check, corrected before the merge.
- 01:42 The demo and its fixed dates: only the chart was a problem, and its cause also concerns real installations. PR 109. My earlier statement, "the three-month chart will be empty", was right for the button and incomplete: the default one-year chart was shrinking too.
- Unused modules: PR 110, left to the owner.
- 01:53 Check of the fields extended to what appears after a click. No missing field, but a silent sign-out and an English message everywhere. PR 111.
- Mistakes of this cycle: a first measure counted 20 silent buttons, because the message of the button before was still on screen; measured again on a page just loaded, there was one.
- 02:12 Long lists on a phone, PR 112. My guess of "200 screens with 500 stocks" was wrong: the page lists the followed stocks only, 20 screens.
