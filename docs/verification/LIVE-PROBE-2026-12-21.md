# Live source probe — 2026-12-21

Real HTTPS requests from the cloud execution environment (outbound proxy with an allow list),
one request per source, without keys. This survey describes **this environment on this date**:
it certifies neither future availability nor behaviour from another IP address.

| Source | Probed endpoint | Result | Interpretation |
|---|---|---|---|
| ECB Data Portal (EXR) | `data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A` | 200, JSON | Operational |
| Frankfurter | `api.frankfurter.dev/v1/latest` | 200 | Operational (`api.frankfurter.app` redirects, 301) |
| SEC `data.sec.gov` (submissions) | `CIK0000320193.json` | 200, 163 KB | Operational; a real `SEC_CONTACT_EMAIL` is required in production (SEC policy) |
| SEC `www.sec.gov/files/company_tickers.json` | — | 403 | Refused without an identifying User-Agent: expected SEC behaviour |
| SEC press releases (RSS) | `www.sec.gov/news/pressreleases.rss` | 200 | Operational |
| GLEIF (LEI) | `api.gleif.org/api/v1/lei-records` | 200 | Operational |
| OpenFIGI | `api.openfigi.com/v3/search` (GET) | 405 | Expected: the API accepts POST only |
| GDELT DOC 2.0 | `api.gdeltproject.org/api/v2/doc/doc` | 200 in 14 s | Operational but slow; dedicated timeout justified |
| Eurostat | `une_rt_m` (EA20) | 200 | Operational |
| OECD SDMX (CLI) | `sdmx.oecd.org/public/rest/data/...DF_CLI` | 200 | Operational |
| AMF Info-financière | `info-financiere.gouv.fr/api/explore/v2.1/catalog/datasets` | 200 | Operational |
| AMF RSS feed | `amf-france.org/fr/flux-rss/display/21` | 200, 228 KB | Operational |
| ECB press releases (RSS) | `ecb.europa.eu/rss/press.html` | 200 | Operational |
| HATVP open data | `hatvp.fr/livraison/opendata/liste.csv` | 503 (body of 1.1 MB received) | Inconsistent server response; opt-in collection, to be re-verified |
| Yahoo chart (query1/query2) | `v8/finance/chart/AIR.PA` | 429 | Rate limit on the shared outbound IP; fallback planned |
| Stooq | `stooq.com/q/l/` | 404, then connection reset | Unavailable from this egress; the quote router fails over |
| filings.xbrl.org | `api/filings` | timed out (15 s) | Unavailable from this egress during the probe |
| FRED CSV, US Treasury, AMF BDIF | — | refused by the proxy (host not allowed) | Not verifiable here; to be tested on the production instance |
| Les Échos, France info (RSS) | — | refused by the proxy | Not verifiable here |

## Readiness check (`node scripts/check-readiness.js --online`)

Live database: 528 companies, 0 demo rows, 0 unverified historical rows, no tracked company
without a recent quote, development administration key inactive. Network failures are limited to
`quotes_primary` (Stooq) and to press feeds blocked by the proxy. Configuration points left to the
operator: `NODE_ENV=production`, `COOKIE_SECURE=true`, `SITE_URL`, licensed dividend/earnings
feeds, first SQLite backup and a vault snapshot.
