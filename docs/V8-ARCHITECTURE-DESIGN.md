# V8 Architecture & Design — OPERATION OVERDRIVE

- **Date**: 2026-12-14 (Phase 4 — Architecture and Design)
- **Branch**: `arena/788c7e0e-meridian-project`
- **Status**: Design complete, ready for implementation

---

## 1. Product Direction (from User Discovery)

| Decision | Choice |
|---|---|
| Workflows | All (research, monitoring, journaling, quant) |
| Features | All V7 (insider, political, movers, cross-referencing) |
| Info Trading | Cross-referencing signals (insider + political + news) |
| Geography | Both US and FR/EU |
| Data sources | Free only (EDGAR, HATVP, NASDAQ, scraping) |
| Budget | $0 |
| Density | Balanced |
| Design | Preserve system, redesign navigation (top bar) |
| Deployment | Local only |
| Constraints | Professional judgment |

---

## 2. Information Architecture

### 2.1 Navigation Redesign (Top Bar)

**Current**: 16 routes in flat top bar (crowded, no grouping).

**New**: Grouped top bar with dropdowns (preserves top bar pattern, improves coherence).

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ Méridien  [Vue d'ensemble] [Analyses ▾] [Signaux ▾] [Recherche ▾] [Admin ▾]│
│           Dashboard       Companies     Insider      Quant Lab    Admin    │
│                           Forecasts     Political    Discovery    Status  │
│                           Recommand.    Movers       Simulation   Styleguide│
│                           Stratégies    Cross-ref    Méthode      Accès   │
│                           Calendrier    Discord      Rapports     Journal │
└─────────────────────────────────────────────────────────────────────────────┘
```

**Groups**:
1. **Vue d'ensemble** (Dashboard) — `/`
2. **Analyses** — Companies, Forecasts, Recommendations, Strategies, Calendar
3. **Signaux** — Insider, Political, Movers, Cross-ref, Discord
4. **Recherche** — Quant Lab, Discovery, Simulation, Method, Reports, Journal
5. **Admin** — Admin, Status, Styleguide, Access

**Rationale**: 
- Preserves top bar (user preference)
- Groups related features (coherence)
- Dropdowns avoid side-scrolling (V7 requirement)
- Balanced density (user preference)

### 2.2 New Pages

| Page | Route | Group | Description |
|---|---|---|---|
| Insider | `/insider` | Signaux | SEC Form 4 feed + ticker detail |
| Political | `/politique` | Signaux | HATVP (FR) + Congress (US) disclosures |
| Movers | `/movers` | Signaux | Top gainers, losers, most active |
| Cross-ref | `/cross-ref` | Signaux | Cross-referenced signals (insider + political + news) |

### 2.3 Existing Pages (Preserved)

All 16 existing routes preserved. Navigation redesigned (grouped dropdowns), design system preserved.

---

## 3. Data Architecture

### 3.1 Migration 008: Insider Transactions

**Table**: `insider_transactions`

| Column | Type | Description |
|---|---|---|
| `id` | INTEGER PK | Auto-increment |
| `cik` | TEXT | Issuer CIK (10-digit) |
| `ticker` | TEXT | Issuer ticker (e.g., AAPL) |
| `issuer_name` | TEXT | Issuer name |
| `reporting_owner_cik` | TEXT | Insider CIK |
| `reporting_owner_name` | TEXT | Insider name |
| `officer_title` | TEXT | Officer title (if officer) |
| `is_director` | INTEGER | 1 if director, 0 otherwise |
| `is_officer` | INTEGER | 1 if officer, 0 otherwise |
| `is_ten_percent_owner` | INTEGER | 1 if 10% owner, 0 otherwise |
| `transaction_date` | TEXT | Date of transaction (YYYY-MM-DD) |
| `filing_date` | TEXT | Date filed with SEC (YYYY-MM-DD) |
| `transaction_code` | TEXT | P/S/A/D/G/M/O/X |
| `shares` | REAL | Number of shares |
| `price_per_share` | REAL | Price per share (USD) |
| `total_value` | REAL | shares × price |
| `shares_owned_after` | INTEGER | Shares owned after transaction |
| `ownership_nature` | TEXT | Direct/Indirect |
| `is_10b5_plan` | INTEGER | 1 if 10b5-1 plan, 0 otherwise |
| `accession_number` | TEXT | SEC accession number |
| `filing_url` | TEXT | URL to filing on EDGAR |
| `source` | TEXT | 'sec_edgar' |
| `created_at` | TEXT | Ingestion timestamp |

**Indexes**:
- `idx_insider_ticker` on `ticker`
- `idx_insider_transaction_date` on `transaction_date`
- `idx_insider_filing_date` on `filing_date`
- `idx_insider_owner` on `reporting_owner_cik`

**Uniqueness**: `(accession_number, transaction_code, shares, price_per_share)` — idempotent ingestion.

### 3.2 Migration 009: Political Disclosures

**Table**: `political_disclosures`

| Column | Type | Description |
|---|---|---|
| `id` | INTEGER PK | Auto-increment |
| `person_name` | TEXT | Politician name |
| `person_id` | TEXT | Bioguide ID (US) or HATVP ID (FR) |
| `chamber` | TEXT | 'house', 'senate', 'hatvp', 'government' |
| `party` | TEXT | Political party (US) or null (FR) |
| `state` | TEXT | State (US) or null (FR) |
| `district` | TEXT | District (US) or null (FR) |
| `ticker` | TEXT | Stock ticker (if stock trade) |
| `asset_name` | TEXT | Asset name |
| `asset_type` | TEXT | 'ST' (stock), 'GS' (government security), etc. |
| `transaction_type` | TEXT | 'purchase', 'sale', 'exchange' |
| `transaction_date` | TEXT | Date of transaction |
| `disclosure_date` | TEXT | Date disclosed |
| `amount_range` | TEXT | Disclosed range (e.g., '$1,001 - $15,000') |
| `amount_min` | REAL | Parsed minimum (USD) |
| `amount_max` | REAL | Parsed maximum (USD) |
| `owner_code` | TEXT | 'self', 'spouse', 'joint', 'child' |
| `filing_id` | TEXT | Filing ID |
| `filing_url` | TEXT | URL to original filing |
| `is_amendment` | INTEGER | 1 if amendment, 0 otherwise |
| `source` | TEXT | 'hatvp', 'house_clerk', 'senate_ef', 'eodhd' |
| `created_at` | TEXT | Ingestion timestamp |

**Indexes**:
- `idx_political_ticker` on `ticker`
- `idx_political_person` on `person_id`
- `idx_political_transaction_date` on `transaction_date`
- `idx_political_disclosure_date` on `disclosure_date`

**Uniqueness**: `(filing_id, ticker, transaction_date, amount_range)` — idempotent ingestion.

### 3.3 Market Movers (No New Table)

Movers derived from `quotes_daily` (existing table) + NASDAQ API (real-time snapshot, not persisted).

**Rationale**: Movers are daily snapshots; persisting them adds no value. Compute on-demand from quotes or fetch from NASDAQ.

---

## 4. API Architecture

### 4.1 New Endpoints

| Endpoint | Method | Description | Auth |
|---|---|---|---|
| `/api/v1/insider` | GET | Insider transactions feed (paginated, filterable) | Read |
| `/api/v1/insider/:ticker` | GET | Insider transactions for ticker | Read |
| `/api/v1/insider/owner/:cik` | GET | Insider transactions by owner | Read |
| `/api/v1/political` | GET | Political disclosures feed (paginated, filterable) | Read |
| `/api/v1/political/:person_id` | GET | Disclosures by person | Read |
| `/api/v1/political/ticker/:ticker` | GET | Disclosures by ticker | Read |
| `/api/v1/movers` | GET | Market movers (gainers, losers, active) | Read |
| `/api/v1/cross-ref/:ticker` | GET | Cross-referenced signals for ticker | Read |

### 4.2 Query Parameters

**Insider**:
- `ticker` — Filter by ticker
- `owner_cik` — Filter by owner
- `transaction_code` — Filter by code (P/S/A/D/G/M/O/X)
- `from_date`, `to_date` — Date range (transaction date)
- `min_value` — Minimum total value (USD)
- `exclude_10b5` — Exclude 10b5-1 plan trades (default: false)
- `limit`, `offset` — Pagination

**Political**:
- `ticker` — Filter by ticker
- `person_id` — Filter by person
- `chamber` — Filter by chamber (house/senate/hatvp/government)
- `transaction_type` — Filter by type (purchase/sale/exchange)
- `from_date`, `to_date` — Date range (transaction date)
- `limit`, `offset` — Pagination

**Movers**:
- `category` — 'gainers', 'losers', 'active', 'all' (default: all)
- `count` — Results per category (1-50, default: 10)

**Cross-ref**:
- `ticker` — Required
- Returns: insider activity + political activity + news mentions + Discord signals for ticker

### 4.3 Response Format

All endpoints return JSON with:
- `data`: Array of records
- `meta`: Pagination info (`total`, `limit`, `offset`)
- `sources`: Data source status (for degraded mode)

Missing data: `null` (never `0`), per AGENTS.md §1.

---

## 5. Component System

### 5.1 New SPA Pages

**Insider Page** (`/insider`):
- Feed: Recent Form 4 filings (table: date, ticker, insider, role, code, shares, price, value, 10b5 flag)
- Filters: Ticker, owner, code, date range, min value, exclude 10b5
- Detail: Ticker view (all insider activity for company)
- Owner view: All activity by insider

**Political Page** (`/politique`):
- Feed: Recent disclosures (table: date, person, chamber, ticker, type, amount range, disclosure lag)
- Filters: Ticker, person, chamber, type, date range
- Person view: All disclosures by politician
- Ticker view: All political activity for stock

**Movers Page** (`/movers`):
- Three lists: Gainers, Losers, Most Active (cards or tables)
- Each: symbol, name, price, change, change %, volume, market cap
- Refresh: Manual (NASDAQ API) or derived from quotes

**Cross-ref Page** (`/cross-ref`):
- Ticker search
- Sections: Insider activity, Political activity, News mentions, Discord signals
- Timeline: Chronological view of all signals
- Summary: Signal strength indicators

### 5.2 Existing Pages (Preserved)

All 16 existing pages preserved. Navigation redesigned (grouped dropdowns). Company page enhanced with insider/political sections (cross-ref).

---

## 6. Visual Identity

**Preserved**: Existing design system (colors, typography, spacing, components).

**Extended**: New pages follow same patterns:
- Tables: Same as existing (Analyses, Forecasts)
- Cards: Same as Dashboard
- Filters: Same as existing
- Charts: Same SVG patterns (if needed)

**Density**: Balanced (user preference) — key metrics visible, details on demand.

**Language**: French (FR-FR) for UI, English for code/SQL (per AGENTS.md §1).

---

## 7. Security Model

**New endpoints**: Follow existing auth model.
- Read endpoints: Public (like existing read endpoints) or `read:data` scope
- Write endpoints: None (ingestion is scheduler-only, not API-triggered)

**New data**: 
- Insider: Public SEC data, no PII beyond public filings
- Political: Public disclosures, no PII beyond public filings
- Movers: Public market data

**No new scopes needed.** Existing `read:data` covers new read endpoints.

---

## 8. Testing Strategy

**New test suites** (livrées ; les noms initialement prévus `38-insider-ingestion`, `39-political-ingestion` et `42-v7-api` ont été fusionnés dans les suites réelles ci-dessous) :
- `tests/38-insider.test.js` — parsing Form 4/EDGAR, persistance idempotente, API, SPA, MCP protégé
- `tests/39-political.test.js` — HATVP (CSV cité/multiligne), imports US revus, upsert et atomicité
- `tests/40-movers.test.js` — calcul des mouvements, exclusions de provenance, attestations
- `tests/41-crossref.test.js` — croisement des sources, dates distinctes, absence de causalité
- `tests/42-intelligence-api.test.js` — contrat des endpoints intelligence et permissions MCP/HTTP

**Test patterns** (follow existing):
- Parser tests: Fixtures from real API responses (saved JSON/XML)
- Connector tests: Mock HTTP (no real network)
- API tests: Contract (request/response shape)
- E2E: Smoke test for new pages

**Verification**: `npm run verify:all` must pass (syntax, lint, contracts, tests, build, smoke).

---

## 9. Implementation Order

**Phase 5.1: Insider Transactions** (highest value, free, official)
1. Migration 008
2. SEC EDGAR connector (`connectors.js` + `live.js`)
3. Scheduler job (`ingest_insider`, daily)
4. API endpoints
5. SPA page (`/insider`)
6. MCP tools
7. Tests + docs

**Phase 5.2: Political Disclosures (FR)** (free, official, French)
1. Migration 009
2. HATVP connector
3. Scheduler job (`ingest_political`, weekly)
4. API endpoints
5. SPA page (`/politique`)
6. MCP tools
7. Tests + docs

**Phase 5.3: Political Disclosures (US)** (free, scraping, fragile)
1. House Clerk PDF parser
2. Senate eFD parser
3. Extend Migration 009 (already created)
4. Extend API endpoints
5. Extend SPA page
6. Tests + docs

**Phase 5.4: Market Movers** (free, official, low effort)
1. NASDAQ connector
2. API endpoint
3. SPA page (`/movers`)
4. MCP tools
5. Tests + docs

**Phase 5.5: Cross-referencing** (combines all above)
1. Cross-ref logic (`src/engine/crossref.js`)
2. API endpoint (`/api/v1/cross-ref/:ticker`)
3. SPA page (`/cross-ref`)
4. Company page enhancement (insider/political sections)
5. MCP tools
6. Tests + docs

---

## 10. Risk Mitigation

| Risk | Mitigation |
|---|---|
| SEC EDGAR rate limiting | 5 req/s (half limit), cache CIK, batch requests |
| SEC XML parsing complexity | Fixtures, handle amendments, skip unparseable |
| House PDF parsing (scanned) | Label unparseable, don't skip silently |
| Senate eFD blocking | EODHD fallback (if user gets key); scraping is best-effort |
| NASDAQ API changes | FMP fallback; movers from quotes |
| HATVP schema changes | Version tracking, open data notice |

---

## 11. Success Criteria

- [ ] All 4 V7 features implemented and verified
- [ ] `npm run verify:all` passes (330+ tests, 0 failures)
- [ ] New pages accessible and functional
- [ ] New APIs return correct data
- [ ] Cross-referencing combines insider + political + news
- [ ] Documentation updated (ARCHITECTURE, openapi, MCP, SECURITY, TESTS, LIMITATIONS)
- [ ] No secrets committed
- [ ] French UI (FR-FR)
- [ ] WCAG AA accessibility

---

*Architecture & design completed 2026-12-14. Ready for Phase 5 — Implementation.*

## Révision d’exécution — 2026-12-14

Cette section prévaut sur les propositions initiales ci-dessus, sans les présenter
rétroactivement comme des décisions déjà implémentées :

| Proposition initiale | Décision après examen / état réel |
|---|---|
| Scraping House et Senate | Import US humain sourcé ; scraping PDF/OCR non livré, accord eFD non contourné |
| HATVP transactions | Catalogue de documents uniquement, aucune transaction inférée ; opt-in |
| NASDAQ primaire / FMP repli | Classement sur cours locaux existants, seed exclu ; pas de scraper NASDAQ nouveau |
| Cross-ref preuve indépendante | Chronologie descriptive, indépendance non vérifiée et score prédictif null |
| Recherche dans navigation | Page `/recherche` branchée sur les API administrateur existantes |
| Insider feed | Pagination UI et routes directes par ticker ajoutées |

API personne politique : `/api/v1/political/person/:person_id` pour ne pas rendre
ambigu le routage avec `/ticker/:ticker`. Import : `/api/v1/political/import`,
admin exclusivement, CSRF et audit. Les endpoints exacts et paramètres font foi
dans `openapi.yaml`. Aucun marché, connecteur ou résultat n’est annoncé comme
live parce que son interface existe. Voir la matrice `docs/V8-DELIVERY.md`.
