# Quality of Yahoo daily history

Module: `src/ingestion/historyQuality.js`; wired into `parseYahooHistory` of
`src/ingestion/live.js` (`history_yahoo` adapter) and of `src/ingestion/quoteHistory.js`.
Tests: `tests/102-history-quality.test.js`.

**Principle: detect, flag, never rewrite.** No stored value is modified by these checks. The only
data transformation is the removal of **exact date duplicates** (first bar kept). Anomalies are
exposed through flags (`quality_flags`) and, when relevant, a *suggested factor* that only a human
or an explicit future job may apply.

## What comes from yfinance (Apache-2.0)

Heuristics ported from `yfinance/scrapers/history.py` (see `THIRD_PARTY_NOTICES.md` §7):

| AEGIS function | Upstream | What is reused |
|---|---|---|
| `assessBars` | `_fix_zeroes` | 0/NaN cell; close outside [low, high]; open outside [low, high]; volume 0 with high ≠ low; close change > 5% with volume 0 |
| `detectUnitMixups` | `_fix_unit_random_mixups` | ratio to the median of neighbours; `round(ratio / 20) × 20 == 100` (hence ratio in [90, 110)) and its inverse |
| `checkSplits` | `_fix_bad_stock_splits` | price jump on the split day close to 1/S; double adjustment case |
| parsers | `history()` | session date in the exchange time zone; `keep='first'` on date duplicates |

Nothing from yfinance's **repair** code is reused (reconstruction from intraday data, rescaling,
re-adjustment of splits).

## Parser behavior fixes

- **Session date**: `live.js` dated bars in UTC (`toISOString().slice(0, 10)`). A Sydney or
  Auckland session (10:00 local open = previous day in UTC) received the previous day's date. It
  now uses `meta.exchangeTimezoneName`; **without a time zone (or with an invalid one), it falls
  back to the old UTC behavior**. `quoteHistory.js` already used the exchange time zone.
- **Date duplicates**: a single bar per date, the first one met is kept (`live.js` and
  `quoteHistory.js`). Previously `quoteHistory.js` kept the last one and `live.js` had no guard.
- **Splits**: `events.splits` (already requested via `events=div|splits`) is read:
  `{ date, numerator, denominator, splitRatio, ratio }` with `ratio = numerator / denominator`
  (4:1 → 4; 1:10 reverse split → 0.1). Invalid entries are ignored.

## Result shape (additive, non-breaking)

- `quoteHistory.parseYahooHistory` → `{ bars, dividends, currency, splits, quality }`.
- `live.parseYahooHistory` → still an **array** of bars; `rows.splits` and `rows.quality` are
  **non-enumerable** properties (`deepEqual`, `JSON.stringify` and `length` unchanged).
- `quality` = `{ checked, flagged, by_flag, volume_checks, unit_mixups, unit_switches, splits_checked,
  splits_suspect }`. This summary is not yet persisted (no schema change): the consumer
  (`backfill.js`, `connectors.js`) can read it if it wishes to log it.

## Thresholds (`QUALITY_THRESHOLDS`)

| Check | Threshold |
|---|---|
| Zero volume + close change | \|Δclose\| / close > **5%** (yfinance value) |
| Close/open out of bounds | relative tolerance 1e-6 (floating-point noise); upstream: strict comparison |
| Isolated unit error | ratio to the median of neighbours ∈ [90, 110) or its inverse (rounded to the nearest 20, as upstream) |
| "Consistent" neighbourhood | up to 2 neighbours on each side (point excluded); at least n−1 of them (min. 2) within ×/÷ 1.5 of their median |
| Lasting unit change | medians of the 5 bars before / 5 bars after in a ratio of ~100 (or ~1/100), each side consistent (×/÷ 1.5); persistence ≥ **5** bars |
| Split | ignored if **0.8 < S < 1.25**; unadjusted if \|(close_d / close_{d−1}) × S − 1\| ≤ **15%**; double adjusted if \|(ratio / S) − 1\| ≤ 15% |
| Split: window | first bar ≤ 5 days from the split date, and ≤ 7 days after the previous bar |

## Flags

- `assessBars`: `open|high|low|close_zero`, `open|high|low|close_missing`, `close_below_low`,
  `close_above_high`, `open_below_low`, `open_above_high`, `volume_zero_with_range`,
  `volume_zero_big_move`. The `cleaned` copy sets the faulty OHLC cell to `null` (the bound for a
  close out of bounds, the open for an open out of bounds, any cell at 0); **the close is never
  nulled**. The returned bars (`bars`) keep their original values.
- `detectUnitMixups`: `unit_x100_suspect` (suggested factor **0.01**), `unit_div100_suspect` (factor
  **100**), `unit_switch_suspect` (on the first bar of the plateau; factor that brings the plateau
  back to the earlier unit; `persists_bars` gives its duration).
- `checkSplits`: `split_unadjusted_suspect`, `split_double_adjusted_suspect` (set on the first
  post-split bar). Each finding carries `auto_fixable: false`.

## What is "flag-only" and why

Everything. An automatic repair of a price (e.g. ×0.01) would rewrite market data on the strength
of a heuristic; in case of a false positive (a real ×100 move, which exists on illiquid stocks or
after corporate actions) the error would be invisible. The flags leave the decision to a human, to
a second source (Stooq, Tiingo…) or to an explicitly validated future job (ADR to be written).
**Split double adjustment** is documented and flagged, never corrected: yfinance itself has to
analyze prices to choose the direction of the correction.

## Known limits

- Volume: the checks are skipped for currency pairs (`=X`), indices (`^`) and any history without
  any positive volume. A `null` volume is never flagged (unknown ≠ zero).
- Unit errors: only the close is examined (yfinance also examines O/H/L/Adj Close through a 3×3
  median filter); more than 2 adjacent erroneous bars (or an inconsistent neighbourhood, for
  example a very volatile sequence) are not judged, for lack of a reliable reference: no verdict
  rather than a false positive.
- A unit plateau of fewer than 5 bars at the end of a series cannot be distinguished from isolated
  errors.
- Splits: only the close is compared; a split coinciding with a real move of ±1/S would pass as
  unadjusted. Splits whose date falls in a data gap are listed in `skipped`.
- Detection on daily bars only (no intraday data, hence no possible reconstruction).
- Session hours are not checked: a holiday with a "phantom" bar is not detected.
- The time zone is valid only if Yahoo provides `exchangeTimezoneName`; without it, the date stays
  in UTC.

## A close that its own session contradicts (2026-12-25)

One case is not left to a human, because it needs no interpretation: a close more than 10 % below the lowest price of its session, or above the highest (`contradictsItsSession`,
`src/engine/marketQuotes.js`). On 1,206,217 real sessions of 527 stocks, seven are 55 % to 99.99 % away and all the others less than 2 % (closing auction, rounding).

- Such a close is **not recorded**, by any source: the session stays unknown, as when the source leaves it empty, and the next source is asked. An import file that holds one is refused.
- The sessions **without a trade** that repeat it go with it. When the prices that were asked for start among these copies, they are known by the price that comes back: more than five times
  away without a single trade, then near the former price again. A price that stays is kept (consolidation of shares).
- One that AEGIS recorded before is **taken out** at the next daily collection. A price imported by the person is left as it is.
- When a split makes AEGIS read the whole history again, a session that is refused does not keep its price from before the split.
- Each one is written in the journal, with its date, its close and the prices of the session. The source is asked again each day: a corrected close is recorded.

What was done with such a price before (a forecast judged, a simulated trade, an alert) is not rewritten.

## A split, seen by the daily collection

These checks only flag. Since [ADR-041](adr/041-stock-splits.md), the collection also recognises a change of the past prices, reads the whole history again, and applies an
announced split to the simulated portfolio and to the judging of the forecasts.
