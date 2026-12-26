# Market alerts

Date: 15 December 2026 · migration `017_market_alerts` · specification §5.5.

## Before / after

**Before**: `/movers` ranked local price changes, with no personal rule, no notification and no alert
history.

**After**:

- `src/engine/alerts.js`: three rule types —
  - `price_change_pct`: change ≥ threshold (up, down or both) between the last two
    eligible observations;
  - `volume_ratio`: volume ≥ k × average of the previous `lookback` observations (5 to 60);
  - `price_cross`: close that crosses a level (above/below), symbol mandatory.
- Scope: one symbol, or the watchlist at evaluation time.
- Data: eligible local prices only (demo and unverified excluded); closed trading sessions
  only; observation older than 4 days ignored (delayed data); insufficient history counted,
  never filled in; rules of revoked keys ignored.
- Deduplication: (rule, stock, observation date) unique; re-evaluating is idempotent.
- Each trigger keeps the two compared observations, their source, the close attestation,
  the gap in days, the parameters and the explicit statement that no cause is attributed.
- Isolation: rules and triggers belong to the API key that creates them; another key gets 404.
- `evaluate_alerts` job (every 5 min, 07:00–23:00 every day) and manual evaluation limited to 6/min. The closes of the
  day are collected at 18:45: an alert on today's session arrives the same evening.
- `/api/v1/alerts/*` API (7 routes, `openapi.yaml`), `/alertes` page ("Signals" group), FR/EN.

## Extension: insider filings (migration 018)

- `insider_filing`: new SEC Form 4 filing submitted in the last `window_days` days (1–30),
  filterable by code (P purchase, S sale, A award, M exercise, F tax withholding, G gift); one
  trigger per filing date, grouping that day's filings (deduplicated by accession). A filing that arrives later for the
  same date completes the trigger, which becomes unread again and is sent to the webhooks again (24/12/2026; the same
  holds for elected officials, filing delays and AMF publications: before, the later document was lost).
- `insider_cluster`: at least `min_owners` separate filers (2–20) within `window_days` (1–90); a new
  trigger only when a more recent filing extends the cluster. The filers of one joint filing (a fund, its manager and
  its owner) declare the same transactions: they count once.
- Each trigger exposes filers and roles, codes, transaction and filing dates (distinct),
  amended 4/A filing, Form 4 links (host `www.sec.gov` only), and the statement that no transaction is
  described as positive, negative or suspicious. Demo sources excluded.
- Migration 018: ordered rebuild (backup of triggers, child table removed before the
  parent) to widen the `CHECK` without cascading deletion; rollback removing only the
  insider rules. Tested (suite 61, test 7).

## Extension: elected officials, filing delays, dividends (migration 019)

- `political_transaction`: elected officials' transactions published within the window (current version only);
  declared range shown as is (never an exact amount), distinct transaction, filing and
  publication dates, filing delay, verification status, link to the official document.
- `disclosure_delay`: transaction → filing delay above a threshold (insiders, elected officials or both), deduplicated
  by filing; a correction (4/A) counts only when the filer marks the transaction as late, since it repeats the others; "a long delay is not, in itself, an irregularity".
- `dividend_event`: ex-date known within the chosen horizon; cancelled events and events not yet known at the
  evaluation date excluded.
- Navigation badge: "Alerts (N)" with an accessible label, refreshed at each render of the page.
- Migration 019: same ordered rebuild as 018; the 018 test no longer depends on later migrations.

## Dividends: consolidation by ex-date and source agreement (15/12/2026)

**Defect fixed.** The event uniqueness key is (rule, ticker, date). When two rows shared
an ex-date — two sources, or an ordinary and a special payment from the same source — only the first
triggered; the following ones were counted as duplicates and disappeared. From now on, the rows of an
ex-date are consolidated with the rule of the Dividends tab (`consolidatePayments`): payments from the same
source added together, sources compared with each other.

- `details.concordance`: `single_source`, `concordant` (≥ 2 distinct sources, same amount to the millionth and
  same currency) or `divergent`. In case of divergence, `details.amount` is `null` and `details.sources` lists the
  amount from each source: no amount is chosen on the user's behalf.
- `sources` parameter: `any` (default, behaviour of existing rules), `concordant`, `divergent`.
- `measured_value` is now the number of days before the ex-date (compared with `threshold` = horizon). The
  amount is in `details.amount`. Events recorded before this change keep their old
  value (the amount); the interface reads the amount from the details for both.
- "Distinct" does not mean "independent": two providers may relay the same origin.
  The interface states this.
- Test: `tests/61-alerts.test.js` (case of an ex-date with several rows) — three ex-dates (concordant,
  divergent, two payments from one source), zero false duplicates, `concordant`/`divergent` filters.

## Independent review

No leak between owners and no injection. Defects verified, fixed and tested (suite 61, test 5):

1. **Trigger frozen on an intraday price**: the current day's row is rewritten during the session,
   and deduplication prevented any correction → only a closed session is evaluated (the current day's row
   is ignored until its close is attested, `session_not_closed` counter).
2. **Rules of revoked keys evaluated forever** → only rules of active keys are evaluated;
   "local-demo" only in explicit demo mode (`REQUIRE_AUTH_FOR_WRITES=false`).
3. **Floating-point rounding**: 100 → 101.1 did not reach a 1.1% threshold → tolerance of 1e-9.
4. **Asymmetric crossing at the exact level** → change of state: above = from < level to ≥ level;
   below = from ≥ level to < level.
5. **Audit and quota**: mark-as-read and manual evaluation now audited; evaluation has its own quota
   (6/min) instead of sharing that of other writes.
6. Interface: volume threshold shown as "× k", history truncation reported.

Not fixed (documented): in demo mode, all anonymous visitors share the "local-demo"
owner; a historical volume stored as 0 instead of null lowers the average; a later
correction of an earlier price does not rewrite an already recorded trigger.

## Verification

- `node --test tests/61-alerts.test.js`: strict validation (12 invalid inputs), exact triggers
  (+10%, −6%, volume × 5, crossing), demo excluded, deduplication, old data,
  insufficient history, read/write/mark-as-read isolation, cascading deletion, limit of 50
  rules; API 401/403/404, ownership by key, session CSRF, audit, page served.
- Tests 11 and 13: 18 jobs, window of the new job.
- `tests/browser/alerts.cjs`, run on each pull request, on an isolated instance (`fixture:browser-check` prices, not real): invitation to
  sign in without a session, fields by type, creation, evaluation (AIR.PA +6% and MC.PA −6%
  trigger, ASML.AS +1% does not), re-evaluation with no duplicate, mark as read, unconfirmed deletion with no
  write; axe WCAG 2.2 AA, 1440/390 px, light and dark themes — `docs/verification/alerts-browser.json`.

## Limitations

- Local universe only: no alert on stocks that are not followed or have no eligible prices.
- No notification outside the application (email, push). The navigation badge is delivered (migration 019).
- Agreement limited to dividends: insider and elected officials' filings each have only one official source
  in the repository (SEC, House Clerk/Senate), so there is nothing to reconcile automatically.
- No automatic matching with news (correlation ≠ causation).

## Monitors: band exit, AMF publications, job health (migration 032, 21/12/2026)

- `forecast_band_exit`: the close **leaves** the P10–P90 band of the stock's latest open, unmatured
  forecast (`side` and `horizon` filters). A change of state like `price_cross`: one trigger per exit, not one
  per session outside the band. If the forecast was issued after the previous session, that session counts as "inside the
  band" (the band is built around the reference price). `threshold` = bound crossed, `details.forecast`
  = identifier, horizon, issue, maturity, P10/P50/P90. Reminder displayed: a forecast is judged at maturity;
  a temporary exit does not invalidate it.
- `regulatory_publication`: AMF regulatory publications (`regulatory_publications`, Licence Ouverte) on the stock
  within the window, grouped by publication date, filterable by AMF category code; link to the official
  document. Its presence says nothing about its content.
- `job_health` (scope `admin:jobs`, no ticker): the scheduler calls `recordJobHealthEvents` on each
  failed run (or degraded run if `include_degraded`); one trigger per (rule, job, day); error
  message already masked by the scheduler and then sanitised (URLs and tokens). Ignored by market evaluation.
- **Defect fixed**: price alerts (`price_change_pct`, `volume_ratio`, `price_cross`) and insider alerts
  were recorded without joining `new_events`; they therefore never reached the webhooks. All
  insertions now go through the same function.
- Migration 032: ordered rebuild identical to 018/019; rollback removing only the three new types
  (suite 109).

## Delivery to Discord, Slack or a program (2026-12-25)

A triggered alert is written in `alert_deliveries` (migration 043) for each active webhook of its owner, and leaves this table once the message has been accepted.

- **Grouped**: ten alerts at most in a message to Discord or Slack. Discord accepts ten embeds and 6,000 characters ([message](https://docs.discord.com/developers/resources/message),
  "Embed Limits"). The generic format keeps one signed event for each request.
- **Asked to slow down** (HTTP 429): the delay of `Retry-After` is respected, for the new alerts too. Discord asks not to write its limits in a program and restricts for a time the
  addresses that send too many refused requests ([rate limits](https://docs.discord.com/developers/topics/rate-limits)).
- **Out of order or unreachable**: tried again after 5, 15, 60, then every 180 minutes, for a day. As soon as a message passes, all those that wait follow.
- **Refused for good** (HTTP 400, 401, 403, 404, 410): these alerts are dropped. They remain on the page Alerts.
- The evaluation, every five minutes from 07:00 to 23:00, sends what is waiting: one message for each webhook in turn, the one that has waited longest first, for twenty seconds. A call lasts
  six seconds at most, whatever the service does. An interruption of the program in the middle of a message may send that message twice.
- Two evaluations at the same time never take the same alert (`claimed_until`). A revoked key receives nothing more.
- If the waiting line cannot be written (full drive), these alerts are only on the page Alerts.

The page Alerts shows how many alerts wait for each webhook.

A webhook only reaches public addresses: each address of its name is checked before anything leaves, and again at the moment of the connection. For IPv6, only the addresses given out for the public network (`2000::/3`) are
allowed, less the special blocks. Behind a proxy (`NODE_USE_ENV_PROXY=1`), only the first check is made here: the proxy resolves the name again by itself. A name that this computer cannot
resolve is left to the proxy, which then decides alone where it leads.

The message gives what was measured: the two closes and their dates, the change or the level, the threshold, the persons and the dates of a filing (`src/engine/alertText.js`). In the
messages for Slack, `&`, `<` and `>` are escaped: a title that comes from a public document cannot call a whole channel; in those
for Discord, `[text](address)` is broken up, so that it cannot hide where it leads. The generic format keeps its `summary` and its `payload` as before.

## A fall that is a dividend

A stock falls by its dividend on the ex-dividend day. The alerts on prices, the largest moves and the largest gaps say so, with the change that is left without it: Bolloré, 23 June 2026,
26.6 % lower, of which 1.56 EUR of dividend, that is 2.0 % higher without it. The rule and the ranking still use the price, as the person asked. Nothing is said when the sources disagree,
or when the dividend is in another currency (`detachedDividend`, `src/engine/dividends.js`).
