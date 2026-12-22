# Catalog of APIs and data sources — 2026-12-21

- **Method**: full review of the
  [public-apis/public-apis](https://github.com/public-apis/public-apis) catalog
  (README retrieved via the GitHub API on 2026-12-21: 2,892 entries, 66
  categories), cross-checked against the actual inventory of the code
  (`src/ingestion/providerRegistry.js` = 31 registered providers,
  `.env.example`, `src/ingestion/*.js`), completed by the official sources
  outside the catalog already in service.
- **Project policy** (ADR-005, $0 budget, local, US + FR/EU):
  official source first, free without a key first, never circumvent a
  paywall, no invented data, every integrator tested before being called
  operational.
- **Live verification**: impossible from the audit environment (restricted
  egress, §6 of `docs/AUDIT-2026-12-21.md`). The statuses below
  distinguish "integrated and tested (fixtures/smoke)" from "live certified".

## 1. In service (integrated, tested by the suite)

### 1.1 Without authentication (empty key, application quota managed)

| Domain | Source | Module | Known quota / limits |
|---|---|---|---|
| Prices (first choice) | Stooq CSV | `live.js` / `quoteRouter` | reasonable rate, best-effort |
| Prices + dividends (fallback) | Yahoo chart v8 (2 hosts) | `live.js` | no key, non-contractual |
| Consolidated price | Failover / multi-source consensus mode | `quoteRouter.js` | 200 bp outlier, 20% quota reserve |
| Identifiers | OpenFIGI | `identifiers.js` | reduced rate without a key (documented) |
| Legal identifiers | GLEIF LEI | `providerRegistry` | no key |
| News | GDELT 2.0 | `gdelt.js` | no key, large volume |
| News | 5 official/press RSS feeds (AMF, ECB, SEC, Les Échos, France Info) | `live.js` | `NEWS_FETCH_TIMEOUT_MS` |
| ECB macro | Data Portal SDMX (policy rates, curve, HICP) | `macroEcb.js` | no key |
| FX | Frankfurter v2 (ECB fallback) | `macroGlobal.js` | no key |
| US macro | FRED CSV (VIX, HY, OIS, T10Y2Y…) | `macroFred.js` | no key, 10 series |
| US macro | US Treasury par yield curve CSV | `macroUsTreasury.js` | public domain |
| US macro | NY Fed markets API | `macroGlobal.js` | no key |
| EU macro | Eurostat JSON-stat 2.0 | `macroEurostat.js` | no key |
| World macro | World Bank, IMF mapper, BIS, OECD SDMX, BLS, INSEE BDM | `macroGlobal.js` / `macroSeries.js` | no key, varying frequencies |
| French regulator | AMF Info-financière (Datalake v2.1) | `amf.js` | Licence Ouverte |
| French regulator | AMF BDIF (managers, MAR art. 19) | `amfBdif.js` | no key, non-EU IPs may be filtered |
| US regulator | SEC EDGAR (full-text, filings, XBRL facts, Form 4) | `secClient.js`, `secFacts.js`, `xbrlFundamentals.js` | `SEC_CONTACT_EMAIL` required, 120 s budget, durable queue + shared quota (010/013/014) |
| US regulator | House Clerk (elections/decisions) | `houseClerk.js` | no key |
| French political wealth | HATVP (metadata catalog, opt-in) | `political.js` | `ENABLE_POLITICAL_FETCH=false` by default |
| Crypto context | CoinGecko public | `providerRegistry` | public rate limit |
| Energy | EIA (optional free key) | `macroGlobal.js` | `EIA_API_KEY` |
| Dividends | Yahoo events (fallback) + configurable JSON feeds | `dividends.js` | feeds = separate URL+token |

### 1.2 With a free key (rotation possible, known daily quota)

| Source | Use | `.env` variable | Documented free quota |
|---|---|---|---|
| Financial Modeling Prep | prices, results | `FMP_API_KEY` | ~250 req/day |
| Alpha Vantage | prices, indicators | `ALPHA_VANTAGE_API_KEY` | 25/day, 5/min |
| Finnhub | prices, insiders | `FINNHUB_API_KEY` | 60/min |
| Twelve Data | prices, FX | `TWELVE_DATA_API_KEY` | 800/day, 8/min |
| Tiingo | adjusted EOD, 30+ years | `TIINGO_API_KEY` | 50/h, 1,000/day |
| EODHD | EU/US EOD | `EODHD_API_KEY` | 20/day |
| Polygon | US EOD (fallback) | `POLYGON_API_KEY` | restricted free tier |
| OpenFIGI | higher rate | `OPENFIGI_API_KEY` | optional |

Cross-cutting management: `providerQuota.js` (minute/day, configurable reserve
`QUOTA_RESERVE_RATIO`), `circuitBreaker.js` (opening/closing, back-off),
`providerRegistry.js` (AES-256-GCM vault via `PROVIDER_SECRETS_KEY`,
fingerprints, Admin test button), `providerMetrics.js` (latency/observability),
`failover` or `consensus` routing (`QUOTE_FETCH_MODE`).

### 1.3 LLM (disabled by default, `ENABLE_LLM=false`)

Groq, OpenRouter, Gemini, Cloudflare, NVIDIA, ModelScope, Cohere — rotation of
free keys documented in `.env.example`; **disabled since
the audit of 2026-12-03** (third-party confidentiality + non-reproducible tilt).

## 2. Candidates evaluated in the public-apis catalog

Only entries relevant to a US + FR/EU equity research terminal
are listed; the rest of the catalog (animals, games, consumer weather…) is
out of scope.

| Candidate (catalog) | Auth | Decision | Rationale |
|---|---|---|---|
| Fed Treasury, Grizzly Bulls | No | **No — already covered** | duplicate of the official US Treasury / FRED sources already integrated |
| CongressInvests, Veridion, Aletheia, Filingrail, Drillr, BriefTape | apiKey | **No — commercial duplicate** | official-source policy (EDGAR, House Clerk, Senate EFD already handled); contracts/paywall to be avoided ($0 budget) |
| Marketstack, Alpaca, IEX, Intrinio, Finage, Hotstoks | apiKey | **No** | US market data already covered by the integrated free sources; free tier/responsiveness cannot be verified here |
| UK Companies House | OAuth | **No — out of scope** | declared scope is US + FR/EU |
| Duceus (EU/UK insider registers) | apiKey | **Backlog — Priority 1 of the roadmap** | addresses the documented gap "FR/EU insiders"; requires a key, a contract and live verification before any integration |
| Registry Pages (FR/UK/NO registers) | No | **Backlog** | French company identity useful for the watchlist; endpoint and license to be verified live first |
| OpenMercantil (BORME ES) | No | **Backlog** | EU company events; verify frequency and terms of use |
| EU ETF Check (PRIIPs eligibility) | No | **Backlog** | relevant for an EU investor; response shape to be verified |
| Econdb (world macro) | No | **No (at this stage)** | 10+ macro sources already integrated; adding one without a live test would hurt reliability |
| Fear Gauge, Helium, FXNewsBias | No/apiKey | **Rejected** | sentiment/bias that cannot be made official: unverifiable provenance, contrary to the source policy |
| Futures Clock, Goldprice.dev | No | **Low backlog** | convenience; no engine need identified |
| Political Polls | apiKey | **Backlog** | outside the current coverage of the political layer |
| data.europa.eu, ESMA registers, Banque de France (EDISP), e-justice FR | No | **Official backlog** | official EU/FR sources searched outside the catalog; to be evaluated with the same protocol (spec + fixtures + live test) |

**Golden rule restated**: a candidate is integrated only after (1) reading the
official specification, (2) license/terms verified, (3) adapter +
`CircuitBreaker` + quota, (4) fixture tests + smoke, (5) **first live call
actually observed** on an authorized machine. Step (5) cannot be performed from
the audit environment of 2026-12-21.

## 3. Where keys go (never a value in the repository)

All keys are filled in `.env` (a copy of `.env.example`, already
annotated with the free sign-up URLs and the quotas) or, for
webhooks and UI-driven providers, via **Admin › Providers** (AES-256-GCM
encrypted vault, `PROVIDER_SECRETS_KEY` to be generated:
`node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`).

## 4. Integrity check of the existing sources

- Test circuit: `npm run verify:all` (625 tests including live suites on
  fixtures: 09, 43–49, 88, 95…), `npm run smoke` (real HTTP E2E).
- State of the sources in production: `/status` and `/donnees`
  (`GET /api/v1/data/quality`) — counts, eligible dates, last successes/failures.
- Health: `/health` (`sourcesDown`, `sourcesUnverified`, `jobs_with_issues`).
- `npm run ops:check`: operational readiness.
