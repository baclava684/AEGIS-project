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

**Feasibility**: ✅ **HIGH** — Official open data, free, French, fits Méridien's FR-FR focus.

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

Méridien already has:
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
- All new UI in French (FR-FR)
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

**Méridien**: No root LICENSE (L7). User decision required before redistribution.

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


## Mise à jour — 2026-12-14, tranche 5.1

L’intégration EDGAR est désormais présente, mais les accès réels SEC ne sont pas vérifiés dans ce sandbox. Le contact factice initial a été remplacé par `SEC_CONTACT_EMAIL` obligatoire. Sources politiques et movers toujours à vérifier avant leur implémentation.


## Résultats de recherche réexaminés et décisions appliquées

Les pages HATVP open-data, catalogue CSV (en-tête et début), House Clerk Financial
Disclosure et eFD Senate ont été consultées durant l’intégration. Le détail des
sources est conservé dans `docs/POLITICAL-DISCLOSURES.md`.

- HATVP : catalogue de documents, pas un flux d’opérations ; collecteur opt-in.
- eFD : accord et restrictions d’usage, pas d’automatisation acceptant à la place
  de l’utilisateur. Import US humain plutôt que faux scraper universel.
- Movers : réutilisation des sources de cours existantes, pas d’affirmation de
  couverture NASDAQ globale ni de repli gratuit payant déguisé.
- Croisements : rapprochement exact et descriptif, pas de causalité ou indépendance
  revendiquée. Pas d’utilisation de ces données comme dataset point-in-time certifié.

Collecte complète des sources live non exécutée ; les schémas et parsers sont testés
sur fixtures identifiées, sans transformer cela en preuve de disponibilité réelle.


## Continuation SEC — 2026-12-14

Source officielle réexaminée : https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data — quota 10 req/s, User-Agent déclaré, téléchargement ciblé, index JSON et corrections/retraits ultérieurs. Le transport utilise 150 ms entre départs, sans prétendre consolider les corrections SEC ou valider le réseau live.


## Reprise persistante SEC — 2026-12-14

Référence réexaminée : https://www.sqlite.org/lang_upsert.html. Priorité par clé source mise à jour avec ON CONFLICT DO UPDATE, sans écraser les autres sources. Choix d’une table interne additive plutôt que fichier JSON parallèle ; intégrée aux sauvegardes SQLite existantes.


## Métadonnées SEC — 2026-12-14

Référence SEC reconsultée : https://www.sec.gov/search-filings/edgar-application-programming-interfaces. Le JSON submissions est compact/colonnaire et ne constitue pas un historique exhaustif dans recent. Validation des longueurs optionnelles avant association aux accessions ; absence de fuseau rejetée au lieu d’une conversion dépendante du serveur.


## Registre SEC — 2026-12-14

Le circuit breaker propage l’erreur originale : les observations partielles peuvent traverser un échec total sans être écrites par le transport. Le job existant sait persister le lot dégradé. SAVEPOINT permet de combiner transactions et observations même dans une transaction appelante. La preuve de persistance couvre fermeture/réouverture SQLite disque, pas un crash au milieu du réseau.


## Diagnostic SEC — 2026-12-14

Le registre 012 dispose implicitement d’une clé rowid SQLite. Le diagnostic utilise cette clé existante en ordre descendant, avec borne exclusive et LIMIT 5001 ; le test EXPLAIN QUERY PLAN confirme la recherche par clé entière et l’absence de tri temporaire avec curseur. Pas d’index/migration supplémentaire, ni COUNT global. Ceci est une vérification locale de plan, pas un benchmark de production.


## Provenance des croisements — 2026-12-14

Le schéma news.created représente un stockage local, pas une preuve d’heure de récupération externe. insider_transactions.retrieved_at existe depuis 011. Les croisements doivent préserver ces sémantiques ; le rendu dateTimeFr null utilise déjà le badge manquant. Le navigateur applique une transformation CSS en majuscules au badge et utilise meridien_theme pour le thème.


## Fiabilité movers — 2026-12-14

hasVerifiedClose exige ticker et date de séance en plus de source/horodatage/attestation : chaque observation de la paire doit les fournir. quotes_daily.updated est une écriture locale, pas une récupération attestée. Test navigateur sur données remplies nécessaire : tableau vide masquait les liens bleus par défaut peu contrastés en sombre.


## Interface diagnostic SEC — 2026-12-14

Le harnais DOM Node ne reproduisait pas FormData(form), pourtant pris en charge nativement par les navigateurs : surface corrigée explicitement pour les doubles El. Les tableaux admin peuplés imposent min-width0 sur cartes/zone résultat et minmax0 sur grille mobile ; le défilement du tableau doit rester local, pas élargir la page.


## Politique commune de provenance — 2026-12-14

Node SQLite documentation consultée https://nodejs.org/api/sqlite.html ; API utilisée db.function avec deterministic/directOnly exécutée sous v22.22.3. Les connexions brutes read-only peuvent installer une fonction de connexion sans écrire dans le fichier. Pas de vue/contrainte persistée référençant la fonction.


## File SEC durable — 2026-12-14

Référence https://www.sqlite.org/lang_savepoint.html consultée : RELEASE interne ne committe pas une transaction externe. L’adaptateur refuse donc une transaction appelante et committe découverte/intention avant await réseau. Le test SIGKILL prouve reprise de processus dans cet environnement, pas résilience matérielle universelle.


## Revue administrative de file SEC — 2026-12-14

security.audit existant absorbe les erreurs : impropre à la revue obligatoire. secQueueAdmin insère directement un audit minimal sous le SAVEPOINT de mise à jour, sans changer globalement ce service. Le lecteur JSON ancien détruisait la socket avant réponse413 et décodait chaque chunk UTF8 isolément ; tests réels ont motivé correction.


## Diagnostic de rétention — 2026-12-14

Référence https://www.sqlite.org/pragma.html consultée pour page_size/page_count/freelist_count. Pages libres réutilisables ne valent pas espace restitué. Une lecture WAL peut impliquer fichiers auxiliaires ; ne pas promettre absence universelle d’activité moteur. Taille filesystem séparée de snapshot SQL, donc non atomique avec les lignes.


## Respect des baux à la reprise — 2026-12-14

Reprise scheduler sécurisée : recoverInterruptedJobs décide sous BEGIN IMMEDIATE et ne retire plus un bail futur ou illisible ; deferred_count rend les refus visibles. Un bail absent/expiré permet le classement recovered, avec rollback sur erreur. Trois tests52 (dont deux connexions SQLite, pas deux processus OS) et fixture06 corrigée vers expiration réelle. Dernier verify:all403tests/23suites/0échec,syntaxe188/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Pas de garantie multi-worker/exactly-once : fencing, horloge et effets externes restent ouverts ; déploiement mono-instance recommandé. Après crash avec bail futur, prévoir une nouvelle reprise après expiration si scheduler désactivé. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md.


## Cycle de verrou scheduler — 2026-12-14

Acquisition alignée sur reprise : expiration illisible bloquée, pas assimilée à un abandon. Échec INSERT initial job_runs : libération du bail de notre owner et aucun handler démarré. tests53 ajoute trois tests (invalidité/expiration, registre refusé puis relance réussie, ancien owner ne supprime pas successeur). verify:all406tests/23suites/0échec,syntaxe189/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md complété. Crash entre acquisition et registre ou base indisponible peuvent laisser un bail jusqu’à expiration ; fencing/multi-processus non certifiés, mono-instance recommandé.


## Vérification entre processus OS — 2026-12-14

La fixture scheduler ne possède pas de handler standard nommé fixture : après classification recovered, nouveau lancement synthétique vérifié explicitement par IPC. SIGKILL OS réel mais expiration changée en base pour éviter attente35s ; restriction documentée et aucune fausse preuve exactementunefois.


## Fencing SQLite et quota partagé SEC — 2026-12-14

Livrés : writeFence.js (AsyncLocalStorage+triggersTEMP sur mutations des tables main existantes hors job_locks), contrôle owner/génération/expiration/validité monotone. Scheduler renouvelle dès exécution et backoff, ne ressuscite pas bail expiré, refuse retries/succès après perte ; libération conditionnée génération. Migration014 ajoute quotaSEC partagé par base, autorisations150ms sans crédits/réservations futures ; adaptateur injecte db au client, stockage indisponible ferme les départs. SIGSTOP/SIGCONT avec expirationréelle et successeur refuse ancienwriter ; quota4processus testé à horloge contrôlée. Tests54 cinq scénarios×10répétitions=50/50 ; tests55 cinq contrôlesfence/horloge/quota/backoff. Finalverify416/23/0,syntaxe193/lint/contrats/build/smoke. Migration rollbackfixtures réindexées après premierfull5échecs. Aucun nouveaupaquet/live/baseutilisateurmigrée. Sauvegardeavantmigration014. Limites : seules connexions/schema connus et handlersscopés protégés ; fichiersvault/effetsdistants/clientsSECsansquotaDb/interbases/IP restent hors garantie, donc mono-instanceproductionrecommandé. Voir docs/SCHEDULER-FENCING-AND-QUOTA.md.
