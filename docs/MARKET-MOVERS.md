# Market movers

`src/engine/movers.js`, `GET /api/v1/movers`, `/movers` page, MCP tool
`get_market_movers` (`read:data`). No new dependency or paid source.

## Method actually implemented

1. Universe of companies present in SQLite, optionally filtered by country.
2. Latest non-fictitious observation date ≤ requested date, common to the ranking.
3. For each stock on that date: comparison with the previous available price.
4. Excluded if the previous price is missing, non-positive, seed or uncertain legacy.
5. Gainers/losers by raw change; activity by known volume in shares.
6. Deterministic sort, size 1–100. Metadata: universe, coverage, exclusions,
   dates of both observations, sources, collection time and attestation status.

`seed:%` and `unverified:%` prices are excluded. Attestation uses the historical
`hasVerifiedClose` validator, not merely the presence of a field. Live data
from existing providers is generally not attested: this remains
visible and does not prevent a descriptive comparison.

## Architecture decision

The initial plan proposed a NASDAQ scraper and an FMP fallback. This slice prefers
the prices already ingested: no new fragile access, no quota and no ranking
artificially mixing several times and universes. This **does not replace an
exhaustive NASDAQ/NYSE/Euronext screener**. No new NASDAQ connector was
implemented or validated. FR/US/EU possible only if series are present.

## Safeguards and limits

- Future or invalid calendar dates and invalid pagination return 400.
- No 0% gain for missing history: the stock is excluded.
- Previous observation ≠ necessarily previous trading session. The dates remain
  visible; old prices are possible. This is not real time.
- Raw prices, no split/dividend adjustment. A split can appear as a
  large change; do not treat it as a recommendation.
- Volumes are in shares, not value; assets with different prices are not comparable in
  economic liquidity. Unknown volume excluded from the most-active ranking.
- The country is the company's, not a precise identification of the trading venue.

## Additional signals (15 December 2026)

`GET /api/v1/movers/signals` and the "Additional signals" section of `/movers` (`src/engine/marketSignals.js`):
new 52-week highs/lows (≥ 200 eligible observations over 365 days, ranked by relative amount by which the
previous extreme was exceeded, never by price), opening gaps (open vs previous available close), relative volume
(vs 20-session average, no missing value tolerated), volatility change (standard deviation of the 20 recent
log returns vs the 60 before them). Observations older than 4 days are ignored; raw unadjusted prices; no
cause attributed. Tests: `tests/67-market-signals.test.js`. The corresponding alerts remain those of `docs/ALERTS.md`.
