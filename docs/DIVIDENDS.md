# Dividends tab

Date: December 15, 2026 · specification §5.4 · no migration.

## Before / after

**Before**: dividends appeared only in `/calendrier`, mixed with results and
macro, via `GET /api/v1/calendar`, which returned all rows, demo data included,
with a stored `yield_pct` whose origin and price date were not exposed.

**After**:

- `src/engine/dividends.js`: filterable calendar and **recomputed** trailing yield:
  - eligible events only (demo/unverified excluded and counted);
  - `timing` relative to the reference date; an event without an ex-date remains "undated";
  - record date not stored → always `null` / "Missing data";
  - 12-month yield = Σ payments whose ex-date ∈ ]as_of − 365 d; as_of] ÷ latest eligible
    price ≤ as_of (at most 10 days old), with the full computation in the response;
  - same ex-date from two sources: identical amount ⇒ merge (flagged); different amounts or
    currencies ⇒ divergence displayed with both values, yield `null`;
  - payment currency ≠ quote currency ⇒ `null` (no silent conversion);
  - yield ≥ 8% flagged "to be checked" (falling price, special, unsustainable);
  - **observed** frequency over 24 months (monthly/quarterly/semi-annual/annual/irregular);
  - sustainability (payout ratio, coverage ratios): not computed, explicitly `null`.
- Public read API: `GET /api/v1/dividends`, `GET /api/v1/dividends/yields` (strict parameters,
  unknown/repeated refused, future date refused) — see `openapi.yaml`.
- `/dividendes` page ("Signals" group): filters, accessible Calendar / Yields tabs
  (arrows, Home/End), permanent warning "a high yield is not a better investment".
- Cross-cutting accessibility fix discovered here: the light theme accent (`#87682B`) reached
  only 4.45:1 on its own chips (3.84:1 on `bg-elev-2`); changed to `#735720` (≥ 4.88:1) in the
  terminal and `aegis.html`, composite pairs added to `check:contracts` (15 pairs).
- Global CSS rule `[hidden]{display:none !important}`: an inline style can no longer redisplay a
  hidden element (cause of a real bug found in the Roles batch).

## Independent quantitative review

The nominal computation (one ex-date, one payment, clean statuses) was judged correct. Defects verified,
then fixed and covered by tests (suite 58):

1. Ordinary + special on the same day from the same source: wrongly marked "divergent" (different
   amounts) or wrongly merged (equal amounts, yield halved) → sum per source,
   then comparison of totals across sources.
2. Cancelled or estimated rows added up → excluded, listed in `excluded_status_rows`.
3. Annual payer whose ex-date moves one day earlier: two dividends in the window (yield doubled)
   → flag `window_may_double_count_check_dates` (gap ≥ 330 d or frequency exceeded).
4. Calendar at a past date showing later announcements → a future or undated event
   is listed only if it was known (announcement, otherwise storage) at the reference date; `known_at` exposed.
5. Frequency asserted on less than 24 months of history → `insufficient_history`; weekly
   payments no longer labeled "monthly".
6. Duplicate flag computed over 24 months → limited to the 12-month window.
7. Truncation not reported → displayed/total count visible in both tabs.
8. Labels: "gone ex-dividend" instead of "paid"; "estimate" chip reserved for the estimated status;
   no "upcoming" chip on a cancelled event; yield not shown in bold.
9. Currency filter with a different meaning depending on the tab → quote currency everywhere.
10. Risk flagged on the ingestion side: Yahoo `GBp`/`GBX`/`ZAc`/`ILA` upper-cased became
    `GBP`/`ZAR`/`ILS` (amounts 100× too large) → payments ignored, test added (suite 09).
11. Unattested reference price flagged (`reference_price_not_attested`).

Not fixed (documented): UTC time zone of Yahoo ex-dates (possible one-day shift on some
exchanges), no detection of stock splits within the window, ranking by yield
kept (required by the specification) but without emphasis and under a warning.

## Verification

- `node --test tests/58-dividends.test.js`: consolidation, frequency, calendar (seed exclusion, undated,
  record date, filters, pagination, 9 invalid inputs), yield (exact 5%, future price
  ignored, duplicate merged, divergence kept, currency, old price, high yield, stored
  yield never reused), API (strict validation, seed excluded), page served.
- `tests/12-spa-pages.test.js`: `/dividendes` rendering on a demo database (no fictitious dividend
  presented as real, tabs present).
- `tests/browser/dividends.cjs`, run on each pull request, on an isolated instance populated with `fixture:browser-check`
  fixtures (not real): navigation link `aria-current`, calendar, missing record date, keyboard
  tabs, divergence, currency, high yield; axe WCAG 2.2 AA on both tabs, 1440/390 px,
  light/dark themes — `docs/verification/dividends-browser.json`.

## In the forecasts

The dividend layer of a forecast follows the same rules (`paidOverTwelveMonths`): neither cancelled nor estimated payments, one amount when two sources agree, none when they disagree or when a payment is
in another currency. Three differences:

- Payments more than 340 days before the last one are left out: a yearly dividend paid a few days earlier than the year before would count twice (the page shows both, with a warning). With ten
  payments or more, the last twelve count.
- A computed yield of 8% or more is not used.
- Demonstration or unverified payments count for a stock that has no other, and the forecast says so.

A yield published by a provider is used first, unless its dividend is more than a year old.

## Limitations

- No real data: quality depends on the configured sources (licensed feeds, Yahoo, FMP).
  Yahoo amounts are the provider's (possibly split-adjusted) and its
  `fiscal_year` is the year of the ex-date, not an accounting fiscal year. The same goes for Twelve Data. For these two, no screen, note or
  report says a financial year (`declaredFiscalYear`): the dividend Airbus paid in April 2026 is for 2025.
- No forward or indicated yield: trailing only. **Decision
  (REJECTED as things stand, 15/12/2026)**: an indicated yield = next announced dividend × frequency. It
  requires (1) a future payment known at the reference date — Yahoo publishes only history, and the
  future events of the demo dataset are excluded by the source policy; (2) knowing whether that
  payment is ordinary or special — the schema has only a free label (`label`), with no reliable
  marker. Annualizing it by guessing from the label would amount to fabricating a figure. Condition for resuming:
  a source that publishes future announcements with a structured distribution type (ordinary /
  special), then a dedicated column via migration.
- Partial sustainability: payout ratio = dividends gone ex over 12 months ÷ EPS of twelve months, from accounts
  published no later than the reference date (eligible sources): the last 4 consecutive quarters when
  one provider gives them all and the latest is less than 200 days old, else the last financial year, published within
  460 days. `eps_basis` says which. The EPS follow the splits recorded since.
  Negative or zero EPS → no ratio; a distribution exceeding earnings is flagged. EPS that the filing declares in
  another currency than the dividends are not compared; a source that declares no currency is assumed to use the
  quote currency (assumption displayed). Accounts filed on form 20-F are not compared either: they give the earnings
  of one ordinary share, and the American price is often that of a certificate worth several. Free cash flow coverage and leverage: not computed (share count unavailable).
- Monthly view delivered ("Month" tab, 15/12/2026): Monday–Sunday grid on large screens, agenda of only the days
  with events below 980 px, previous/next month navigation (focus kept), shared filters;
  one company per day, sources listed, "N concordant sources" or "Divergent sources". Only stored
  ex-dates are placed (no frequency extrapolation). Check: `tests/browser/dividends-month.cjs` 4/4.
- "Followed stocks only" filter (`watchlist=1` on `/api/v1/dividends` and `/yields`, Calendar, Month and
  Yields tabs); it reuses the company watchlist, not a dividend-specific list. Read-only MCP tools: `list_dividend_events`,
  `get_dividend_yields` (see `MCP.md`).
- The price is assumed to be quoted in the company's currency (`companies.currency`), for lack of a
  currency column on `quotes_daily`.

## Dates to go by, when nothing is announced (2026-12-25)

The free sources give past dividends only, and the list of the coming ones was always empty. The page Calendar shows, for the followed stocks, the ex-dividend days of the past year moved 364
days later, with the amount of last year and the number of years in a row (`src/engine/dividendRhythm.js`). It leaves the list once a payment is announced or made within 45 days of it, or a month
after the day has passed.

It is a fact of last year, shown as such, and not a forecast: nothing is stored, and no forecast, strategy or simulated portfolio uses it. How far it can be trusted was measured on 1,071 real
payments of 290 stocks of Paris, 2022 to 2026, compared with the year after:

| | Within 7 days | Within 14 days | Did not come back within 45 days | Lower amount |
|---|---:|---:|---:|---:|
| All | 76 % | 84 % | 10 % | 17 % |
| 30 large companies | 89 % | 95 % | 1 % | 8 % |

Only stocks still listed today are counted, which flatters these figures.
