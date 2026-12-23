# Data sourcing plan — all options

Recorded on 2026-12-16. Statuses:
- **Tested**: real request succeeded from this session.
- **Doc**: offer read on the provider's official page, without a real call.
- **nv**: not verified.

No account was created and no terms accepted: both actions belong to the owner. Prices
are monthly, excluding annual discounts, as displayed on the day of recording.

## 1. What the algorithm consumes

According to `src/engine/pipeline.js` and the migrations:

| Layer / need | Table | Critical fields |
|---|---|---|
| Prices (reference, volatility, backtests) | `quotes_daily` | daily OHLCV, attested close, long history |
| `fondamentaux` | `earnings` | revenue, EPS, FCF, net debt, EBIT margin, P/E, **publication date** (point-in-time), **consensus** `revenue_est` / `eps_est` |
| `dividendes` | `dividends` | announcement, ex-dividend date, payment, amount |
| `macro` | `macro_signals` | exchange rates; to be enriched: interest rates, inflation |
| `actualites`, `politique` | `news`, `regulatory_publications` | dated items, linked to a stock |
| `secteur` | — | point-in-time relative signal (ADR-013): sector indices or ETFs |
| Insiders, elected officials | `insider_transactions`, `political_disclosures` | official disclosures |
| `discord` | `discord_forecasts` | official bot or authorized export |
| Reference data | `companies` | ISIN, LEI, sector, currency |

## 2. Free and official sources

| Need | Source | Status | Notes |
|---|---|---|---|
| FX | ECB Data Portal, EXR series | **Integrated, tested** | ESCB license: cite the source |
| Rates, inflation | ECB: €STR (`EST`), 10-year AAA curve (`YC`), HICP (`ICP`) | **Tested** | Same API and same license as EXR. On 2026-12-15: €STR 2.443%, 10-year 3.16%; HICP (last observation 2025-12, on the series recorded) 1.9%. Simple addition to the `ingest_macro` job |
| French regulated information | AMF Info-financière (DILA) | **Integrated, tested** | Licence Ouverte 2.0 |
| Annual fundamentals of listed EU companies | filings.xbrl.org (ESEF reports, XBRL International) | **Tested** | JSON:API, IFRS facts in xBRL-JSON format. Annual only. TotalEnergies: 8 filings, including fiscal year 2025 published on 2026-03-27. No Germany or Ireland. Site license **nv** |
| Quarterly US fundamentals | SEC `companyfacts` (XBRL) | Doc | Free, User-Agent with a real contact required: same blocker as Form 4 |
| US insiders | SEC Form 4 | Integrated, **blocked** | `SEC_CONTACT_EMAIL` contact missing |
| French insiders (MAR art. 19) | AMF BDIF | nv | No documented API found; not in the Info-financière datasets |
| LEI ↔ ISIN reference data | GLEIF API | Doc | Free, no key, CC0 data |
| Ticker ↔ ISIN reference data | OpenFIGI | Doc | Free, no key, limited rate |
| EU macro | Eurostat, OECD | Doc | Free, no key |
| US / global macro | FRED | Doc | Free but **personal key**: account required |
| French macro | INSEE, Banque de France Webstat | Doc | Free account and key required |
| Open news | GDELT DOC API | **Tested** (429 response) | Free, limit of 1 request / 5 s, multilingual worldwide coverage. To be called from the production host, not through a shared proxy |
| Consensus compiled by the issuer | "Consensus" pages of some issuers (e.g. the "Consensus des analystes" document distributed via publicnow) | Doc | Official and free, but per company, irregular, PDF; not an API |

**What does not exist for free under a clear license:** long Euronext price history, structured
European analyst consensus, STOXX 600 sector indices.

## 3. Unofficial free sources (prototyping only)

| Source | Covers | Limitation |
|---|---|---|
| Stooq | EOD prices, indices | Terms not published (404 page); unofficial |
| Yahoo `query1` | Prices, dividends, calendar, basic consensus | The terms of use restrict automated access; no API license; may stop without notice |
| ABC Bourse, Zonebourse, Boursorama | Displayed prices, consensus | ABC Bourse explicitly forbids automated retrieval; the other terms are nv. **Do not scrape** |

AEGIS keeps Stooq and Yahoo as fallbacks. Their rows are labeled by source, and production refuses
demo data, but not these sources: they remain marked "unofficial" in
`docs/DATA_PROVIDER_MATRIX.md`.

## 4. Paid offers (official pages read on 2026-12-16)

| Provider | Free | Cheapest | Covers | Consensus | Real Euronext |
|---|---|---|---|---|---|
| **EODHD** | 20 calls/day, 1 year | EOD €19.99; Fundamentals €59.99; All-in-One €99.99 | 30+ years of prices, dividends, fundamentals, calendar, news | Not listed (to be tested) | Yes (70+ exchanges), Paris nv |
| **FMP** | 250 calls/day, mostly US | $29 / $69 / $139 | Everything, including estimates | **Full Euronext only at $139** (Ultimate) | Only in Ultimate |
| **Twelve Data** | 800 calls/day, US | Grow $29; Pro $99 | Global EOD, dividends, calendar; financial statements from $99 | Ultra ≥ $329 | Yes from $29 (EOD) |
| Marketstack | 100 req/month | $9.99 | Prices, dividends | No | Paris nv |
| Tiingo | 1,000 req/day | $30 | Prices, news (mostly US) | No | nv |
| Finnhub | US only | $3,500 for global | Complete | Yes | Only at $3,500 |
| Massive (ex-Polygon), Alpaca | — | $29 / $99 | US only | No | No |
| Interactive Brokers | 15 min delayed | Euronext L1 €91.50 | Real time | No | Yes, expensive for EOD |
| Euronext NextHistory | — | Quote on request | Primary source for EOD and adjustments | No | Yes |
| LSEG, Bloomberg, FactSet, S&P, Morningstar | — | Quote on request, institutional (nv) | Complete, I/B/E/S consensus, etc. | Yes | Yes |

Licenses: all "personal" plans forbid display to third parties. A platform open to
other users requires a "Business" plan or a redistribution license.

OpenBB v5 does not provide data. It is an aggregator of mostly public sources (ECB, FRED, SEC, OECD…);
its FMP, Tiingo, Alpha Vantage and yfinance connectors were removed.

## 5. Recommendation by budget

**€0** (doable now, without an account):
1. Add €STR, the 10-year rate and the ECB HICP to the `macro` layer: same adapter, same license.
2. Integrate ESEF annual fundamentals (filings.xbrl.org), linking issuers by LEI, which the AMF
   feed already provides. Point-in-time is ensured by the filing's publication date.
3. Add GLEIF (LEI) and OpenFIGI (ISIN ↔ ticker) to the `companies` reference data.
4. Add GDELT as a 4th news source, respecting the limit of 1 request / 5 s.
5. Unblock the SEC (Form 4 and `companyfacts`): a real contact in `SEC_CONTACT_EMAIL` is enough.

Limitation of this tier: no consensus, unofficial Euronext prices, no EU quarterly data.

**~€20–30/month**: EODHD EOD (€19.99) **or** Twelve Data Grow ($29).
- Long, adjusted Euronext prices, dividends, calendar (Twelve Data). Replaces Stooq and Yahoo.
- This is the best gain per euro: prices feed the forecast reference and the backtests, and
  make the `secteur` layer possible through UCITS sector ETFs.

**~€60–140/month**:
- EODHD All-in-One (€99.99): prices, fundamentals, calendar, news. The consensus should be checked on
  the trial before buying.
- **or** FMP Ultimate ($139): the only offer in this record that advertises full Euronext consensus.
- Both together exceed the need: take only one.

## 6. What requires the owner

- **An SEC contact** (`SEC_CONTACT_EMAIL`).
- **Choosing and subscribing to a paid plan**, if desired. Then enter the key in
  Admin › Providers: it is encrypted at rest.
- **A FRED / INSEE / Webstat key**, if these series are wanted.
- **Possible acceptance of the free license** of Trading Agent Data. This service is connected to this
  session: it covers INPI annual accounts (France, annual, often parent-company accounts) and the SEC.
  Using its data amounts to accepting its license; it was therefore not queried beyond its
  coverage.
