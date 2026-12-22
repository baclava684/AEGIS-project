# Repository Intelligence — API Feasibility & Technology Research

- **Date**: 2026-12-14 (OPERATION OVERDRIVE V8, Phase 2 — Research)
- **Scope**: Data sources for missing V7 features (insider, political, movers, info trading)
- **Method**: Web research on official documentation, pricing, licensing, rate limits

---

## 1. Insider Transactions (SEC Form 4)

### 1.1 Official Source: SEC EDGAR

**URL**: https://data.sec.gov, https://www.sec.gov/Archives/edgar/

**Access**: Free, no API key, no registration.

**Requirements**:
- User-Agent header with organization name + contact email (mandatory; empty UA → HTTP 403)
- Rate limit: ≤10 requests/second (aggregated across all EDGAR hostnames)
- No CORS (browser JS cannot set User-Agent; server-side only)

**Endpoints**:
| Endpoint | Description |
|---|---|
| `https://data.sec.gov/submissions/CIK{10-digit}.json` | Filing history by CIK |
| `https://www.sec.gov/Archives/edgar/data/{CIK}/{accession}/` | Filing documents (ownership XML) |
| `https://www.sec.gov/files/company_tickers.json` | Ticker → CIK mapping |
| `https://www.sec.gov/Archives/edgar/cik-lookup-data.txt` | Name → CIK dictionary |
| `https://efts.sec.gov/LATEST/search-index` | Full-text search |

**Data fields** (from ownership XML):
- Issuer: name, ticker, CIK
- Reporting owner: name, CIK, role (director/officer/10% owner), officer title
- Transaction: date, code (P/S/A/D/G/M/O/X), shares, price, value
- Ownership after: shares held, direct/indirect
- 10b5-1 plan flag
- Footnotes

**Licensing**: US government content on sec.gov is free to access and reuse. EDGAR public filing content is free.

**Feasibility**: ✅ **HIGH** — Direct integration, no cost, official source, fits existing connector pattern.

**Implementation notes**:
- Need CIK lookup for each ticker (cache `company_tickers.json`)
- Parse ownership XML (Form 4 filings)
- Respect 10 req/s limit (use 5 req/s default, 0.25s delay)
- Handle amendments (Form 4/A supersedes original)
- Filter 10b5-1 plan trades (pre-scheduled, less signal)
- Store transaction date vs filing date (disclosure lag)

### 1.2 Alternative: Form4API

**URL**: https://api.form4api.com

**Access**: API key required. Free tier: 500 requests/day.

**Features**:
- Real-time Form 4 data + webhooks
- Amendment-aware parsing
- 10b5-1 filtered
- 3 years history
- Post-trade returns (1d to 6m) included free

**Pricing**: Free tier 500 req/day; Pro tier paid.

**Feasibility**: ⚠️ **MEDIUM** — Free tier sufficient for watchlist, but direct EDGAR is free and unlimited (within rate limit).

### 1.3 Alternative: Apify Actors

**URL**: https://apify.com

**Access**: Apify platform account.

**Pricing**: $5 per 1,000 rows (Form 4), $1 per 1,000 rows (alternative actor).

**Feasibility**: ❌ **LOW** — Unnecessary cost when EDGAR is free.

### 1.4 Recommendation

**Use SEC EDGAR directly.** Free, official, no dependency, fits existing connector pattern. Implement as new connector in `src/ingestion/connectors.js` with adapter in `src/ingestion/live.js`.

---

## 2. Political Disclosures

### 2.1 US Congress (STOCK Act)

**Requirement**: Members must disclose trades within 45 days (30 days from awareness or 45 days from transaction, whichever earlier).

**Official Sources**:
| Chamber | Source | Format |
|---|---|---|
| House | https://disclosures-clerk.house.gov | PDF per report |
| Senate | https://efdsearch.senate.gov | Web pages (electronic) + scanned images (paper) |

**Data fields**:
- Member: name, party, state, district, Bioguide ID
- Report: filing ID, filing date, amendment flag
- Transaction: owner (self/spouse/joint/child), asset name, ticker, type (purchase/sale/exchange), date, notification date
- Amount: disclosed range (e.g., $1,001–$15,000) + parsed min/max
- Source: filing URL (PDF or eFD page)

**Access**: No official API. House PDFs are public; Senate eFD has agreement page before display.

**Feasibility**: ⚠️ **MEDIUM** — Requires scraping official sources (PDF parsing for House, HTML for Senate). No free official API.

### 2.2 Commercial APIs

| Provider | Free Tier | Pricing | Chambers |
|---|---|---|---|
| EODHD | Trial | Paid | House + Senate |
| Disclosed Capitol | 750 credits | Pay-as-you-go | House + Senate |
| StockFit | Trial | Paid | House + Senate |
| Quiver Quantitative | None | Paid (Premium) | House + Senate |

**EODHD Congressional Trades API**:
- Endpoint: `https://eodhd.com/api/congressional-trades?api_token=YOUR_TOKEN`
- History: 2012–present (both chambers)
- Fields: member, transaction (date, disclosure date, amount range, days to disclose, late flag), source (filing URL)
- Collection: 4x daily + reconciliation pass
- **Feasibility**: ✅ **HIGH** if user has EODHD key; otherwise direct scraping.

**Disclosed Capitol API**:
- Endpoint: `https://api.disclosedcapitol.com/trades`
- Auth: `DC-API-Key` header
- Free: 750 credits on signup
- Features: trades, portfolios, returns, alpha, committees, contracts, lobbying
- **Feasibility**: ✅ **HIGH** for trial; paid for production.

### 2.3 French HATVP (Open Data)

**URL**: https://www.hatvp.fr/open-data/, https://www.data.gouv.fr

**Access**: Free, open data under Licence Ouverte (Etalab).

**Formats**:
- CSV: list of declarations and assessments
- XML: content of published declarations
- JSON: lobbyists register

**Coverage**: 8,000+ public officials (government, parliament, local elected, cabinet members, public body executives).

**Update frequency**: Weekly (Thursday/Friday).

**Data fields**:
- Declarant: name, function, mandate
- Declaration type: initial, modificative, end-of-mandate
- Content: professional activities, participations, functions, relatives' activities
- **Note**: Parliamentary asset declarations are NOT published online (consultable only at prefecture; law prohibits publication). Only what HATVP publishes itself is shown.

**Feasibility**: ✅ **HIGH** — Official open data, free, French, fits AEGIS's FR-FR focus.

### 2.4 Recommendation

**Phase 1**: French HATVP (free, official, French, immediate).
**Phase 2**: US Congress via EODHD (if user has key) or direct scraping (House Clerk PDFs + Senate eFD).

---

## 3. Market Movers

### 3.1 NASDAQ API

**URL**: https://api.nasdaq.com

**Access**: Free, no API key.

**Endpoints**:
- Top gainers, losers, most active (US stocks)
- Full market screener (~7,000 stocks)

**Fields**: symbol, name, price, netChange, pctChange, volume, marketCap, sector, industry, country, ipoYear, moverCategory.

**Feasibility**: ✅ **HIGH** — Free, official NASDAQ data, no key.

### 3.2 Financial Modeling Prep (FMP)

**URL**: https://financialmodelingprep.com

**Access**: API key required. Free tier: 250 requests/day.

**Endpoints**:
- `/biggest-gainers`, `/biggest-losers`, `/most-active`
- Global market movers

**Feasibility**: ✅ **HIGH** — Already in `.env.example` (`FMP_API_KEY`). Free tier sufficient.

### 3.3 Alpaca Screener

**URL**: https://data.alpaca.markets/v1beta1/screener/{market_type}/movers

**Access**: API key required (Alpaca account).

**Fields**: Top gainers/losers by real-time SIP data, split-adjusted.

**Feasibility**: ⚠️ **MEDIUM** — Requires Alpaca account; NASDAQ/FMP are free.

### 3.4 Recommendation

**Use NASDAQ API** (free, no key, official) as primary. **FMP** as fallback (already configured in `.env.example`). Movers can be derived from existing `quotes_daily` table (no new ingestion needed if watchlist is the universe).

---

## 4. Info Trading

### 4.1 Definition

"Info Trading" is ambiguous. Possible interpretations:
1. **Information-driven trading**: Trading based on news, filings, insider activity (already covered by other features)
2. **Information arbitrage**: Exploiting information asymmetry (requires latency-sensitive data)
3. **News sentiment trading**: Trading on news sentiment scores (requires NLP)
4. **Alternative data trading**: Trading on non-traditional data (satellite, shipping, etc.)

### 4.2 Existing Coverage

AEGIS already has:
- News RSS ingestion (3 feeds)
- Discord signal tracking
- Insider transactions (proposed)
- Political disclosures (proposed)
- LLM sentiment (opt-in, disabled by default)

### 4.3 Recommendation

**Clarify with user** what "Info Trading" means in V7 context. Likely refers to:
- News-driven signal generation (exists via RSS + LLM)
- Insider/political signal integration (proposed)
- Cross-referencing news with insider activity (new)

**Feasibility**: Depends on definition. If news sentiment, LLM engine exists (opt-in). If cross-referencing, evidence registry exists (experimental).

---

## 5. Technology Recommendations

### 5.1 Data Ingestion

| Need | Recommended | Alternative | Rationale |
|---|---|---|---|
| Insider (US) | SEC EDGAR direct | Form4API free tier | Free, official, no key, fits connector pattern |
| Political (FR) | HATVP open data | — | Free, official, French, Licence Ouverte |
| Political (US) | EODHD API | Direct scraping | EODHD normalized; scraping is fallback |
| Movers | NASDAQ API | FMP free tier | Free, no key, official; FMP already configured |
| Quotes | Stooq (existing) | Yahoo (existing) | Already implemented |

### 5.2 Architecture

**Follow existing patterns**:
- New connector in `src/ingestion/connectors.js` (adapter + dedicated `CircuitBreaker`)
- Network adapter in `src/ingestion/live.js` + env vars in `.env.example`
- New tables via `migrations/008_*.up.sql` + `migrations/008_*.down.sql`
- New scheduler job in `src/scheduler/scheduler.js` (`JOB_SPECS` + idempotent handler)
- New API endpoints in `src/server.js` + `openapi.yaml`
- New SPA page in `src/web/appClient.js` + `SPA_ROUTES` in `src/server.js`
- New MCP tools in `src/mcp/tools.js` + `MCP.md` + `openapi.yaml`
- Tests in `tests/` directory
- Documentation in `docs/`

### 5.3 Security

- All new endpoints follow existing auth model (scoped keys, sessions, anti-CSRF)
- All new writes require authentication
- All new data respects `null` for missing (never `0`)
- All new UI in English by default (French selectable in Settings)
- All new URLs relative in browser

### 5.4 Testing

- Unit tests for parsers (fixtures from real API responses)
- Integration tests for connectors (mock HTTP)
- Contract tests for API endpoints
- E2E smoke test for new pages
- `npm run verify:all` must pass before commit

---

## 6. Cost Analysis

| Feature | Source | Cost | Notes |
|---|---|---|---|
| Insider (US) | SEC EDGAR | $0 | Free, rate-limited (10 req/s) |
| Political (FR) | HATVP | $0 | Open data, Licence Ouverte |
| Political (US) | EODHD | Paid | Requires user key; direct scraping is $0 but fragile |
| Movers | NASDAQ | $0 | Free, no key |
| Movers (fallback) | FMP | $0 (free tier) | 250 req/day; already in `.env.example` |

**Total**: $0 for core features. US political via EODHD is optional paid upgrade.

---

## 7. Licensing

| Source | License | Notes |
|---|---|---|
| SEC EDGAR | US Gov public domain | Free to access and reuse |
| HATVP | Licence Ouverte (Etalab) | Free reuse with attribution |
| NASDAQ API | NASDAQ terms | Free for personal use; check redistribution |
| FMP | FMP terms | Free tier for personal use |
| EODHD | EODHD terms | Paid; check redistribution |

**AEGIS**: No root LICENSE (L7). User decision required before redistribution.

---

## 8. Risk Assessment

| Risk | Severity | Mitigation |
|---|---|---|
| SEC EDGAR rate limiting | Medium | Use 5 req/s (half limit), cache CIK mapping, batch requests |
| SEC EDGAR XML parsing complexity | Medium | Test on fixtures; handle amendments; skip unparseable with error row |
| House PDF parsing (US political) | High | Scanned PDFs (45/379 in 2026) have no extractable text; label, don't skip silently |
| Senate eFD agreement page | Medium | May block automated access; EODHD is safer |
| NASDAQ API changes | Low | Fallback to FMP; movers can be derived from quotes |
| HATVP XML schema changes | Low | Open data with notice; version tracking |

---

## 9. Conclusion

All V7 features are **feasible with free, official data sources** except US political disclosures (which require either paid API or fragile scraping). The recommended approach:

1. **Insider**: SEC EDGAR direct (free, official)
2. **Political FR**: HATVP open data (free, official, French)
3. **Political US**: EODHD API (paid, if user has key) or direct scraping (fallback)
4. **Movers**: NASDAQ API (free, official) + FMP fallback
5. **Info Trading**: Clarify definition with user

**No new dependencies needed.** All integrations follow existing connector pattern.

---

*Research completed 2026-12-14. Next: Phase 3 — User Discovery (interview).*


## Update — 2026-12-14, slice 5.1

The EDGAR integration is now in place, but real SEC access has not been verified in this sandbox. The initial placeholder contact has been replaced by the mandatory `SEC_CONTACT_EMAIL`. Political and movers sources still need to be verified before implementation.


## Re-examined research results and applied decisions

The HATVP open-data pages, the CSV catalogue (header and start), the House Clerk Financial Disclosure and the Senate eFD were consulted during integration. Source details are kept in `docs/POLITICAL-DISCLOSURES.md`.

- HATVP: a catalogue of documents, not a stream of transactions; opt-in collector.
- eFD: agreement and usage restrictions; no automation accepting terms on the user's behalf. Manual US import rather than a fake universal scraper.
- Movers: reuse of existing price sources; no claim of global NASDAQ coverage and no disguised paid fallback presented as free.
- Cross-referencing: exact and descriptive matching; no causality or independence claimed. These data are not used as a certified point-in-time dataset.

Full collection from live sources has not been run; schemas and parsers are tested on identified fixtures, without treating this as proof of real availability.


## SEC continuation — 2026-12-14

Official source re-examined: https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data — 10 req/s limit, declared User-Agent, targeted download, JSON index, and later corrections/withdrawals. The transport uses 150 ms between requests, without claiming to consolidate SEC corrections or to validate the live network.


## Persistent SEC resumption — 2026-12-14

Reference re-examined: https://www.sqlite.org/lang_upsert.html. Priority per source key updated with `ON CONFLICT DO UPDATE`, without overwriting other sources. Choice of an additive internal table rather than a parallel JSON file; integrated into the existing SQLite backups.


## SEC metadata — 2026-12-14

SEC reference re-consulted: https://www.sec.gov/search-filings/edgar-application-programming-interfaces. The submissions JSON is compact/columnar and is not an exhaustive history in `recent`. Optional-length validation before association with accessions; a missing time zone is rejected instead of a server-dependent conversion.


## SEC registry — 2026-12-14

The circuit breaker propagates the original error: partial observations can cross a total failure without being written by the transport. The existing job can persist the degraded batch. A SAVEPOINT allows combining transactions and observations even inside a caller's transaction. The persistence proof covers closing and reopening the on-disk SQLite database, not a crash in the middle of the network call.


## SEC diagnostic — 2026-12-14

Registry 012 implicitly has a SQLite rowid key. The diagnostic uses this existing key in descending order, with an exclusive bound and `LIMIT 5001`; the `EXPLAIN QUERY PLAN` test confirms the integer-key lookup and no temporary sort with the cursor. No extra index or migration, and no global `COUNT`. This is a local plan check, not a production benchmark.


## Provenance of cross-referencing — 2026-12-14

The `news.created` column represents local storage, not proof of the external retrieval time. `insider_transactions.retrieved_at` exists since 011. Cross-referencing must preserve these semantics; null `dateTimeFr` rendering already uses the missing-data badge. The browser applies a CSS uppercase transform to the badge and uses `aegis_theme` for the theme.


## Movers reliability — 2026-12-14

`hasVerifiedClose` requires ticker and session date in addition to source, timestamp and attestation: each observation of the pair must provide them. `quotes_daily.updated` is a local write, not an attested retrieval. A browser test on populated data is needed: an empty table hid default blue links with low contrast in dark mode.


## SEC diagnostic interface — 2026-12-14

The Node DOM harness did not reproduce `FormData(form)`, although browsers support it natively: the surface was explicitly corrected for the El test doubles. Populated admin tables require `min-width: 0` on cards and the result area, and `minmax(0, …)` on the mobile grid; table scrolling must stay local, not widen the page.


## Shared provenance policy — 2026-12-14

Node SQLite documentation consulted: https://nodejs.org/api/sqlite.html; the `db.function` API with `deterministic`/`directOnly` was run under v22.22.3. Raw read-only connections can install a connection function without writing to the file. No view or persisted constraint references the function.


## Durable SEC queue — 2026-12-14

Reference consulted: https://www.sqlite.org/lang_savepoint.html. An internal RELEASE does not commit an outer transaction. The adapter therefore refuses a caller's transaction and commits discovery/intent before the network await. The SIGKILL test proves process recovery in this environment, not universal hardware resilience.


## Administrative review of the SEC queue — 2026-12-14

The existing `security.audit` swallows errors: unsuitable for mandatory review. `secQueueAdmin` inserts a minimal audit directly under the update SAVEPOINT, without changing this service globally. The old JSON reader destroyed the socket before the 413 response and decoded each UTF-8 chunk in isolation; real tests motivated the fix.


## Retention diagnostic — 2026-12-14

Reference consulted for `page_size`/`page_count`/`freelist_count`: https://www.sqlite.org/pragma.html. Reusable free pages are not the same as space returned. A WAL read may involve auxiliary files; do not promise universal absence of engine activity. The filesystem size is separate from the SQL snapshot, so it is not atomic with the rows.


## Lease handling on recovery — 2026-12-14

Scheduler recovery is secured: `recoverInterruptedJobs` decides under `BEGIN IMMEDIATE` and no longer removes a future or unreadable lease; `deferred_count` makes refusals visible. A missing or expired lease allows the `recovered` classification, with rollback on error. Three tests added, 52 in total (two of them use two SQLite connections, not two OS processes), and fixture 06 corrected to a real expiry. Last `verify:all`: 403 tests / 23 suites / 0 failures; syntax check 188 / lint / contracts / build / smoke. No schema, live or user database changed. No multi-worker or exactly-once guarantee: fencing, clock and external effects remain open; single-instance deployment recommended. After a crash with a future lease, plan a new recovery after expiry if the scheduler is disabled. Report: `docs/SCHEDULER-RECOVERY-SAFETY.md`.


## Scheduler lock cycle — 2026-12-14

Lock acquisition is now aligned with recovery: an unreadable expiry is blocked, not treated as an abandonment. Failure of the initial `job_runs` INSERT releases the lease held by our owner, and no handler starts. Test count now 53, with three tests added (invalid/expired lease, registry refused then successful retry, a former owner does not delete its successor). `verify:all`: 406 tests / 23 suites / 0 failures; syntax check 189 / lint / contracts / build / smoke. No schema, live or user database changed. Report `docs/SCHEDULER-RECOVERY-SAFETY.md` completed. A crash between acquisition and the registry, or an unavailable database, can leave a lease in place until it expires; fencing and multi-process behaviour are not certified; single-instance deployment recommended.


## Cross-OS-process verification — 2026-12-14

The scheduler fixture has no standard handler named `fixture`: after the `recovered` classification, a new synthetic launch is explicitly verified via IPC. A real OS SIGKILL, but the expiry was changed in the database to avoid a 35 s wait; the restriction is documented and no false exactly-once proof is claimed.


## SEC fencing and shared quota — 2026-12-14

Delivered: `writeFence.js` (AsyncLocalStorage + TEMP triggers on mutations of the existing main tables, excluding `job_locks`), with owner, generation, expiry and monotonic validity checks. The scheduler renews on execution and backoff, does not revive an expired lease, and refuses retries or successes after a loss; release is conditioned on the generation. Migration 014 adds a shared SEC quota per database: 150 ms authorisations without credits or future reservations; the adapter injects the db into the client, and unavailable storage closes departures. SIGSTOP/SIGCONT with a real expiry and a successor: the successor refuses the old writer; quota across 4 processes tested with a controlled clock. Tests 54: five scenarios × 10 repetitions = 50/50; tests 55: five fence/clock/quota/backoff checks. Final `verify`: 416 / 23 / 0, syntax check 193 / lint / contracts / build / smoke. Migration rollback fixtures reindexed after the first full run's 5 failures. No new package; no live or user database migrated. Backup before migration 014. Limits: only known connections/schema and scoped handlers are protected; vault files, remote effects, SEC clients without DB quota, cross-database and IP quotas remain outside the guarantee, so single-instance production deployment is recommended. See `docs/SCHEDULER-FENCING-AND-QUOTA.md`.
