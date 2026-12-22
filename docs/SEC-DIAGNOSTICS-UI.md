# Administration — usable SEC diagnostics

December 14, 2026.

## Delivery

The `/admin` page now contains a **SEC filing diagnostics** panel.
It uses only the existing protected API, with no collection or business write.
A session with `admin:jobs` is still required; no key is added to client code.

`src/web/appClient.js` adds:

- filters for symbol, status, accession and UTC discovery dates;
- 25 observations per page and counters explicitly limited to the window;
- navigation between pages, then older/newer windows;
- continuing to an older window even when the filters give zero results;
- filter reset and return to the first window;
- loading, error and retry states without keeping a stale table;
- announcement of results and focus moved to their summary after an action;
- unknown values shown with the existing badge, zero kept when it is known.

API access uses a relative URL and the existing session. Responses received after
the panel has disappeared are not applied to the new page content.
The fields are disabled during the request and restored after an error.

Response fields are escaped before HTML insertion. Document URLs are not turned
into active links in this panel. No automatic interpretation or consolidation of
an amendment is added.

## Visible semantics

The warnings state that:

- the local ledger is not a measure of SEC coverage;
- filters and counters apply to at most 5000 observations per window;
- "no usable row" is not "no transaction";
- "extracted rows" does not count new financial insertions;
- the filter dates are those of local UTC discovery, not of the transaction;
- acceptance/retrieval times are displayed in the browser's time zone;
- a first window can change between reads: there is no historical snapshot.

The UTC observation is displayed as is, with its zone. The other timestamps use
the existing display format and its explicit time zone warning.

## Responsive and accessibility

`src/web/appHtml.js` bounds card contents and table containers; mobile grids use
one `minmax(0,1fr)` column. The long content of the session title can wrap without
widening the page. Tables keep their local horizontal scrolling and their keyboard
region, rather than overflowing the document.

The panel uses a title, labels, a table with caption/headers, a status zone and an
error alert. The status select has an explicit label. Unavailable navigation
buttons are actually disabled. Pagination moves focus back to the summary instead
of losing focus on a removed button.

## Checks performed

`tests/browser/sec-diagnostics.cjs` keeps the optional browser check:

- isolated instance with 5001 synthetic observations and a test key read from a
  local file, never written to the report;
- authentication required, 25 rows displayed, filters and window counter;
- next/previous page and focus return;
- empty filtered window but older history available; older/newer navigation;
- reset, simulated HTTP error without stale data, then retry;
- simulated hostile HTML content in a response, displayed as text and without an image;
- four 1440/390 px × light/dark combinations: zero JavaScript errors, detected
  axe violations or horizontal document overflow.

Evidence: `docs/verification/sec-diagnostics-ui-browser.json`.
The detailed workflows were exercised on light desktop; the four combinations
check the populated rendering, the provenance of the counters and automated accessibility.

The DOM harness of `tests/12-spa-pages.test.js` was extended to represent
`FormData(form)`: Node's native implementation does not accept a DOM form.
The assertions also check the empty diagnostics and its filtered request, while
keeping the existing login, approval and revocation flows.

Last `npm run verify:all`: **377 tests, 23 suites, 0 failed**, syntax on 178 JS,
lint, contracts, build and HTTP smoke passed. This figure does not count the four
browser combinations as new unit tests.

Optional run of the check, with external tools and fixture instance prepared:

```sh
BROWSER_TOOLS_DIR="$TOOLS_DIR" \
SEC_UI_BASE_URL="$ISOLATED_BASE_URL" \
SEC_UI_KEY_FILE="$LOCAL_TEST_KEY_FILE" \
node tests/browser/sec-diagnostics.cjs
```

The script expects 5001 discovered test observations, not real financial data; do
not run it against a user/production instance. The Playwright/Chromium/axe
dependencies are not added to the runtime. The required system libraries remain
specific to the test environment.

## Failures observed and fixed

The select first revealed an ambiguous label association in the real check; its
label is now explicit. The mobile check revealed grid minimums that widened the
document; they were fixed without hiding the overflow.
Button re-enable transitions must finish before contrast is measured.
One Chromium launch also failed with SIGSEGV; the rerun succeeded without any
change to the test rules. The first verify:all failed on the harness's FormData;
the final version passes entirely after fixing this DOM double.

## Limits

This panel solves neither pre-request persistence, nor retention/capacity,
complete history, 4/A consolidation or real SEC network validation.
It performs no repair action. A diagnostics error never means an absence of
activity. Human screen reader and Firefox/Safari audits remain open;
axe/Chromium do not certify full WCAG conformance.


## Update — durable queue 013

Known work is now saved before archive/XML retrieval and resumed after a crash (SIGKILL tested). Observations are still published with the transactions when the batch is stored. The panel still shows the observations, not the pending/needs_review queue. See `docs/SEC-DURABLE-QUEUE.md` for the exact guarantee and limits.


## Update — queue review

The durable queue now has its own admin panel and a requeue command after confirmation, with version/watchlist checks and strict audit. No immediate download. See `docs/SEC-QUEUE-REVIEW.md`; the retention and multi-process limits remain open.
