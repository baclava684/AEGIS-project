# Data provider matrix — verified state

Recorded on 2026-12-16, from the cloud development environment (outbound proxy with an allowlist).
"Verified live" means: a real request succeeded **and** the response went through the production
parser, then was persisted. A source that could not be reached from here is **not** declared
connected, even if its adapter is tested on fixtures.

The executable registry is `src/ingestion/providerRegistry.js` (Admin › Providers view, connection
test per provider, no secret returned). This document gives its observed state.

| Provider | Data | Access | Code status | Verified live on 2026-12-16 | License / terms |
|---|---|---|---|---|---|
| **ECB Data Portal** (`ecb_data_portal`, source `macro_ecb_fx`; ECB series: `macro_ecb`) | EUR reference rates (daily EXR) | Public, no key | Integrated, **primary source** for FX | **Yes**: 5 rates dated 2026-12-15 read and persisted (`live:ecb-exr`), 0.7 to 8 s | ESCB policy: free reuse, cite "Source: ECB statistics", do not modify the values |
| **AMF / Info-financière** (`amf_info_financiere`, source `regulatory_amf`) | Regulated information of tracked issuers (metadata + DILA PDF link) | Public, no key | Integrated (new) | **Yes**: 57 publications from 6 tracked issuers, 0.9 s | Licence Ouverte 2.0 (Etalab); documents may contain personal data, DILA updates must be propagated |
| Frankfurter (`frankfurter`) | Same ECB rates, republished | Public, no key | Integrated, **fallback** for FX | No: `api.frankfurter.app` redirects (301) to `api.frankfurter.dev`, a host not allowed here | To be verified; not needed while the ECB responds |
| SEC EDGAR (`sec_edgar`) | Form 4 (US insiders) | Public, **User-Agent with a real contact required** | Integrated | No: HTTP 403 "Request Rate Threshold Exceeded" without a declared contact | SEC "fair access" terms (10 req/s, identifying UA) |
| HATVP (`hatvp`) | Declarations of French elected officials | Public | Integrated, **disabled by default** (opt-in) | Not tested (host not allowed here) | Terms to be re-verified; personal data, explicit opt-in |
| Stooq (`stooq`) | Closing prices | Public, not officially documented | Integrated | No (host not allowed here) | Terms to be verified before use beyond personal research |
| Yahoo chart (`yahoo_chart`) | Prices, dividends | **Unofficial** | Integrated (fallback) | No (host not allowed here) | Usage not documented by Yahoo: to be replaced with a licensed source for shared use |
| FMP (`fmp`) | Prices, results | API key | Integrated, inactive without a key | No: no key provided | Depends on the subscribed plan |
| Alpha Vantage, Finnhub, Twelve Data | Prices | API key | Registry only | No: no key, no production adapter | Depends on the subscribed plan |
| RSS feeds (`news_rss_1..3`) | News | Public | Integrated, URL to be supplied (`NEWS_RSS_*_URL`) | No (no default URL) | Depends on each publisher |

## What remains blocked, and why

1. **SEC EDGAR**: a User-Agent declaring a real contact is required (variable `SEC_CONTACT_EMAIL`). It is not made up, and
   the account owner's address is not used without their explicit agreement.
2. **Official market prices**: Stooq and Yahoo are not official sources; no free, documented API
   was identified for Euronext prices. For real shared use, a key is needed (FMP, Twelve Data, etc.), hence an
   account: account creation and acceptance of terms are reserved to the owner.
3. **Development proxy hosts**: only `data-api.ecb.europa.eu`, `www.info-financiere.gouv.fr`,
   `data.sec.gov` and `www.sec.gov` were added for this session. When self-hosting, these limits
   do not exist; `NODE_USE_ENV_PROXY=1` is required if an outbound HTTP proxy is imposed.

## Timestamps and freshness

- ECB: `period` = published reference date (no intraday); publication around 16:00 CET on TARGET
  business days. A future date is rejected (anti-look-ahead safeguard).
- AMF: `published_date` + `published_at_raw` as published. The feed announces `+00:00` while also declaring
  `timezone_uin_dat_amf=01:00`; the round 07:00 times suggest a Paris time labeled as UTC.
  The timestamp is therefore not converted; only the date is used for sorting and filtering.
- `retrieved_at` is stored for each AMF publication and displayed below the list on the company brief.

## Additions of 2026-12-17 (live mode)

| Source | Data | Status | Verified live |
|---|---|---|---|
| Yahoo chart (history) | 10 years of daily bars, dividends | Integrated (`quotes_history`, job 18:45) | **Yes**: 20,479 trading sessions |
| ECB / Eurostat / OECD (series) | €STR, deposit rate, 2/10-year curve, HICP, unemployment, leading indicators | Integrated (`macro_series`, outside the score) | **Yes**: 15,566 observations |
| info-financiere.gouv.fr (DILA) | Annual IFRS fundamentals of the companies that file in France, from their tagged reports | Integrated (`fundamentals_dila`, job 07:10, at most 6 reports per run, [ADR-054](adr/054-accounts-from-the-french-archive.md)) | **Yes**, 2026-12-26: 19 companies of 20 |
| filings.xbrl.org (ESEF) | The same, for the companies that file elsewhere | Integrated (`fundamentals_esef`, same job, at most 6 filings per run) | **Partial**: L'Oréal, TotalEnergies, LVMH, then the host was cut off from the cloud |
| GLEIF / OpenFIGI | LEI, FIGI | Integrated (`reference_identifiers`, weekly) | **Yes**: 8/8 |
| AMF, ECB feeds | Regulatory and institutional news | Default of `NEWS_RSS_1/2` | **Yes** (AMF occasionally under maintenance) |
| GDELT DOC 2.0 | Worldwide press per company | Integrated (`news_gdelt`) | **No**: cut off by the cloud network |
| EODHD, Twelve Data, Alpha Vantage, Finnhub | Prices | Integrated, active with a free key | **No**: no key (account to be created by the owner) |

Fixes: Frankfurter `/v2` returned 404 and v1 ignores `quotes` (30 currencies) → `/v1` + `symbols`.
