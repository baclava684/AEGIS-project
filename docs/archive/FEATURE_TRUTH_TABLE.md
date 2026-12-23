# Feature truth table — real mode

Recorded on 2026-12-17, on a fresh database in real mode (default: `ENABLE_LIVE_FETCH=true`, `SEED_DEMO_DATA=false`),
started with `npm start` (automatic first collection) then walked through in a browser (24 pages, logged in:
0 JavaScript errors, 0 failed API calls). "Real verified" = data obtained by a successful real call and
displayed; "blocked" = named external cause, never replaced by an invented value.

## Cross-cutting safeguards

- Demo is **opt-in** only (`SEED_DEMO_DATA=true`, outside production); production refuses to start with
  demo rows. Automated tests use the demo as a deterministic test dataset
  (`tests/helpers/test-env.js`), never the application.
- Empty database → `config/watchlist.json`: identities (ticker, ISIN, sector), no market value.
- Unknown value = `null` ("Missing data" badge); failing source = degraded, with no fallback value.
- Closes attested automatically at collection time, only for a trading session closed for more than one hour.

## Features

| Feature | Real source | State observed on 2026-12-17 |
|---|---|---|
| Historical prices (10 years) and chart | Yahoo chart (Stooq fallback) | **Real verified**: 20,479 attested sessions for 8 securities |
| Current-day prices | Stooq → Yahoo → free keys (EODHD, Twelve Data, Alpha Vantage, Finnhub) | **Real verified** via Yahoo; Stooq cut off by the cloud network; keys not provided |
| Dividends (history, trailing 12-month yield) | Yahoo (events) | **Real verified**: 75 ex-dividend dates; yield computed (TTE 4.58%, SAN 4.27%, MC 3.58%); no *upcoming* ex-dividend date published for free |
| Annual fundamentals | ESEF (filings.xbrl.org) | **Real verified** (L'Oréal FY2024–25, TotalEnergies, LVMH) then **blocked**: the host cuts off the cloud environment |
| Analyst consensus | — | **Not available for free**: the layer uses declared growth (labeled) |
| Exchange rates | ECB (Frankfurter fallback) | **Real verified** (Frankfurter fallback takes effect when the ECB exceeds 20 s) |
| Macro series (€STR, rates, HICP, unemployment, leading indicators) | ECB, Eurostat, OECD | **Real verified**: 15,566 observations since 2000 (outside the score, ADR-013) |
| Issuers' regulated information | AMF Info-financière | **Real verified**: 59 publications, company brief |
| News | AMF, ECB feeds; GDELT | **Real verified** (AMF 200 entries, ECB 15); AMF under maintenance during one re-read; GDELT cut off by the cloud network |
| LEI / FIGI reference data | GLEIF, OpenFIGI | **Real verified**: 8/8 |
| Forecasts (P10/P50/P90, 7 layers) | Data above | **Real verified**: 8 forecasts; fundamentals/news layers absent when their source is missing; sector unavailable by design |
| Strategies, backtests, VaR, bootstrap | Real attested closes | **Real verified**: HRP allocation, 765 sessions, Kupiec green |
| Weekly report | Data above | **Real verified** (generated at the end of the first collection) |
| Alerts, assistant, quantitative research | Data above | Pages functional, logged in |
| Insider transactions (SEC) | SEC EDGAR | **Pending**: `SEC_CONTACT_EMAIL` contact required (source disabled, not broken) |
| Elected officials' disclosures | HATVP (opt-in) | Disabled by default (personal data) |
| Discord | Official bot or authorized export | **Pending**: owner's token or export |
| LLM analysis | LLM providers | Disabled by default (key required) |
| Market orders | — | **Absent by design** |

## Densification (2026-12-17, real database)

| Feature | State observed |
|---|---|
| Paris-listed universe (AMF + Yahoo) | **Real verified**: 611 issuers discovered, 520 retained in 30 s |
| Price history of the universe | **Real verified**: 1,210,747 sessions in 44 s |
| Dividends of the universe | **Real verified**: 1,370 ex-dividend dates in 19 s |
| Walk-forward validation | **Real verified**: 48,809 forecasts replayed on 515 securities in 84 s; P10–P90 coverage 87.5%, BSS +0.002; 1,083 windows excluded (unadjusted breaks, 58 securities) |
| Interval calibration by walk-forward | **Real verified** out of sample (2021-2026, 8 securities, 560 forecasts): correct direction 40.9% → 59.8%, pinball 0.0321 → 0.0302, coverage 93.9% → 86.3% |
| Strategy on the filtered universe | **Real verified**: 114 eligible companies; 3-year backtest CAGR +8.6%, MDD −15.9% (8 securities alone: −1.4%, −25.9%) |
| Performance | Market variable computation 18× faster (time zone formatter cache) |

