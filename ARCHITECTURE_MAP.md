# Architecture Map — Méridien

- **Date**: 2026-12-14 (OPERATION OVERDRIVE V8, Phase 1 — Discovery)
- **Source**: `ARCHITECTURE.md`, `docs/TARGET-ARCHITECTURE.md`, code inspection

---

## 1. System Diagram

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                        EXTERNAL DATA SOURCES                                │
│  Stooq (quotes) · Yahoo (fallback/divs) · FMP (opt) · RSS (3 feeds)       │
│  Frankfurter (FX) · Discord (bot/export) · Obsidian Vault (filesystem/REST)│
└──────────────────────────────┬──────────────────────────────────────────────┘
                               │ (Circuit Breakers + SWR Cache)
                               ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  [1] INGESTION  (src/ingestion/)                                           │
│  connectors.js · live.js · cache.js · circuitBreaker.js                    │
│  → SQLite (quotes_daily, fundamentals, earnings, dividends, news, jobs)    │
└──────────────────────────────┬──────────────────────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  [2] CONTEXT  (src/vault/)                                                 │
│  vaultClient.js · storage.js · structural.js · noteNames.js                │
│  → Obsidian Vault (16 folders, vault_index.json, AUTO/HUMAN blocks)        │
│  → MANDATORY read before each analysis (software guardrail)                 │
└──────────────────────────────┬──────────────────────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  [3] ANALYSIS  (src/engine/pipeline.js)                                    │
│  7 layers → composite_score [-1,1]                                         │
│  + DIAGNOSTICS (diagnostics.js) — descriptive only, never in score         │
│  Layers: fondamentaux · technique · sentiment · macro · ESG · secteur*     │
│          · discord (capped 40%, n≥20)                                      │
│  *secteur neutralized per ADR-013 (momentum ≠ sector signal)               │
└──────────────────────────────┬──────────────────────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  [4] FORECAST  (src/engine/forecasting.js)                                 │
│  Student-t + EWMA λ0.965 + retrospective calibration                       │
│  P10/P50/P90 · scenarios · epistemic (FACT/ESTIMATE/HYPOTHESIS)            │
│  + invalidations · model_json (version + diagnostics at emission)           │
└──────────────────────────────┬──────────────────────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  [5] DECISION  (src/engine/validator.js)                                   │
│  Strict validator + Discord guardrail (>35% without hard layer → watch)    │
│  Blocks: no review_date · no invalidation_level · no forecast_id · <3 args │
└──────────────────────────────┬──────────────────────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  PERSISTENCE                                                               │
│  SQLite transaction (forecast + recommendation) → Vault sync               │
│  Resolution: forecast + recommendation + lesson + queue entry atomic       │
│  Vault write after commit with targeted replay                             │
└──────────────────────────────┬──────────────────────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  INTERFACES                                                                │
│  Web Terminal (SPA) · REST API (/api/v1/*) · MCP (stdio/HTTP) · /health   │
│  src/web/appClient.js · src/server.js · src/mcp/server.js                  │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Database Schema (Migrations)

| Migration | Purpose |
|---|---|
| 001_initial | Core tables: companies, quotes_daily, fundamentals, earnings, dividends, news, forecasts, recommendations, discord_signals, jobs, audit_log |
| 002_admin_and_sync | Admin tables: api_keys, access_requests, vault_queue, sync_state |
| 003_outcomes_and_backtests | Outcomes, backtests, strategy_proposals |
| 004_legacy_integrity | Provenance columns, legacy data marking |
| 005_forecast_model_metadata | `forecasts.model_json` (model version + diagnostics at emission) |
| 006_dividend_event_identity | Dividend event identity columns |
| 007_quantitative_research | Research experiments, features, runs, artifacts |

---

## 3. API Surface

### 3.1 Public (Read)

| Endpoint | Description |
|---|---|
| `GET /health` | System health (db, vault, sources, jobs, llm) |
| `GET /api/v1/overview` | Dashboard summary |
| `GET /api/v1/companies` | Company list with filters |
| `GET /api/v1/companies/:ticker` | Company detail |
| `GET /api/v1/forecasts` | Forecast list |
| `GET /api/v1/recommendations` | Recommendation list |
| `GET /api/v1/strategies` | Strategy list |
| `GET /api/v1/calendar` | Economic calendar |
| `GET /api/v1/discord` | Discord signals |
| `GET /api/v1/reports` | Weekly reports |
| `GET /api/v1/journal` | Journal posts |

### 3.2 Authenticated (Write)

| Endpoint | Scope | Description |
|---|---|---|
| `POST /api/v1/auth/login` | — | Session login |
| `POST /api/v1/auth/logout` | — | Session logout |
| `POST /api/v1/strategies/propose` | `write:analyses` | Propose strategy |
| `POST /api/v1/discord/ingest` | `write:analyses` | Ingest Discord signal |
| `POST /api/v1/reports/generate` | `write:analyses` | Generate weekly report |
| `POST /api/v1/journal` | `write:vault` | Create journal post |
| `POST /api/v1/access-requests` | — | Request access |

### 3.3 Admin

| Endpoint | Scope | Description |
|---|---|---|
| `GET /api/v1/admin/access-requests` | `admin:jobs` | List access requests |
| `GET /api/v1/admin/api-keys` | `admin:jobs` | List API keys |
| `POST /api/v1/admin/api-keys` | `admin:jobs` | Create API key |
| `GET /api/v1/admin/audit` | `admin:jobs` | Audit log |
| `GET /api/v1/admin/research/experiments` | `admin:jobs` | Research experiments |
| `POST /api/v1/admin/research/run` | `admin:jobs` | Run research |
| `GET /api/v1/admin/jobs` | `admin:jobs` | Job status |
| `POST /api/v1/admin/vault/replay-queue` | `admin:jobs` | Replay vault queue |
| `POST /api/v1/admin/vault/integrity` | `admin:jobs` | Vault integrity check |
| `POST /api/v1/admin/vault/snapshot` | `admin:jobs` | Vault snapshot |

### 3.4 MCP

| Endpoint | Description |
|---|---|
| `GET /api/v1/mcp/tools` | List MCP tools |
| `POST /api/v1/mcp/call` | Call MCP tool |

---

## 4. Scheduler Jobs (15 base + 1 opt-in)

| Job | Schedule | Window |
|---|---|---|
| `ingest_quotes` | Every 60s | 09:00–17:35 weekdays |
| `ingest_news` | Every 900s | 24/7 |
| `ingest_dividends` | Daily 06:10 | 06:10 CET |
| `ingest_earnings` | Daily 06:20 | 06:20 CET |
| `ingest_regulatory` | Every 3600s | 06:00-22:00 CET |
| `ingest_universe` | Weekly (Sat 06:30) | Samedi |
| `model_validation` | Weekly (Sun 19:40) | Dimanche |
| `forecast_daily` | Daily 19:05 (Mon–Fri) | Après clôture |
| `ingest_quote_history` | Daily 18:45 | Après clôture + 1 h |
| `ingest_macro_series` | Every 21600s | 24/7 |
| `ingest_reference` | Weekly (Sun 05:10) | Dimanche |
| `ingest_news_gdelt` | Every 3600s | 06:00-23:00 CET |
| `ingest_macro` | Every 1800s | 24/7 |
| `discord_ingest` | Every 1800s | 07:00–23:00 |
| `forecast_run` | Weekly Sun 18:00 | Sun 18:00 CET |
| `llm_analyze` | Every 900s | 09:00–17:35 weekdays |
| `resolve_forecasts` | Daily 18:30 | 18:30 CET |
| `score_and_learn` | Weekly Mon 05:30 | Mon 05:30 CET |
| `weekly_report` | Weekly Mon 07:00 | Mon 07:00 CET |
| `vault_sync` | Every 300s | 5 min + event-driven |
| `vault_backup` | Daily 03:00 | 03:00 CET |
| `integrity_check` | Weekly Sun 04:00 | Sun 04:00 CET |
| `healthcheck` | Every 60s | 1 min |
| `research_discovery` | Weekly Sun 22:00 | Opt-in only (`ENABLE_RESEARCH_AUTORUN=true`) |

---

## 5. Web Routes (SPA)

| Route | Page | Function |
|---|---|---|
| `/` | Dashboard | Overview, key metrics |
| `/analyses` | Analyses | Company list |
| `/analyses/:ticker` | Company | Detailed analysis |
| `/previsions` | Forecasts | Forecast list |
| `/recommandations` | Recommendations | Recommendation list |
| `/strategies` | Strategies | Strategy list |
| `/calendrier` | Calendar | Economic calendar |
| `/discord` | Discord | Discord signals |
| `/rapports` | Reports | Weekly reports |
| `/journal` | Journal | Journal posts |
| `/journal/:slug` | Journal Post | Single post |
| `/methode` | Method | Algorithm documentation |
| `/acces` | Access | Access request |
| `/styleguide` | Styleguide | Design system |
| `/status` | Status | System status |
| `/admin` | Admin | Admin console |

---

## 6. Security Model

```
Client API ── Authorization: Bearer <key> ──► verifyApiKey (SHA-256) ──► scopes ──► write + audit_log
Browser ── POST /api/v1/auth/login ─────► cookie mrd_session (HttpOnly, SameSite=Strict)
                 └─ write: X-Requested-With: meridien-spa required (anti-CSRF)
                 └─ key revocable: session linked to revoked key refused
```

**Scopes**: `read:data`, `read:vault`, `write:vault`, `write:analyses`, `admin:jobs`

**Invariants** (from AGENTS.md §3):
1. Vault `HUMAN` blocks never modified
2. Vault idempotence via `upsertNote()` indexed by `id`
3. Vault read mandatory before each forecast
4. Discord threshold: `n_resolved < 20` cannot be `reliable` nor `layer_weight > 0`
5. Weekly report validator: 1200 words, 9 sections, banned platitudes
6. Accessibility: WCAG 2.2 AA contrasts, `prefers-reduced-motion`, zero CDN in `meridien.html`, zero banned terms
7. Secrets never committed
8. Writes authenticated; demo mode explicit, never default; admin and MCP bridge always protected
9. `meridien.html` offline-functional; API calls conditioned on `location.protocol` http(s) with local fallback
10. Sector signal: stock momentum cannot be labeled/used as sector signal; `secteur` layer unavailable until relative point-in-time signal validated (ADR-013)

---

## 7. Extension Points (for V7 features)

| New Feature | Extension Pattern | Files to Modify |
|---|---|---|
| Insider Transactions | New connector in `connectors.js` + `live.js` adapter + migration + scheduler job + API endpoints + SPA page | `src/ingestion/connectors.js`, `src/ingestion/live.js`, `migrations/008_*.sql`, `src/scheduler/scheduler.js`, `src/server.js`, `src/web/appClient.js`, `openapi.yaml` |
| Political Disclosures | Same pattern as insider | Same files |
| Market Movers | New connector + computed endpoint (no new table needed if derived from quotes) | `src/ingestion/connectors.js`, `src/server.js`, `src/web/appClient.js` |
| Info Trading | New module + API + SPA page | `src/engine/infotrading.js` (new), `src/server.js`, `src/web/appClient.js` |

All extensions must follow:
- Circuit breaker per source
- Idempotent persistence
- `null` for missing data (never `0`)
- Relative URLs in browser
- Authenticated writes
- French UI (FR-FR)
- Tests in `tests/` directory
- Documentation in `docs/`

---

*Architecture map completed 2026-12-14.*


## Mise à jour — 2026-12-14, tranche 5.1

Ajout : `insider.js` → `live.js` → `IngestionService` → table 008 → `/api/v1/insider*` → `/insider` ; scheduler `ingest_insider`, MCP `list_insider_transactions`. Voir `docs/INSIDER.md`.


## Extension V8 — état intégré

```
HATVP CSV (opt-in) → political.js → breaker/job → political_disclosures (009)
Import US humain → admin + CSRF + validation + audit → même table
quotes_daily (hors seed/legacy) → movers.js → API /movers → UI + MCP
insider (008) + opérations politiques + news symboles exacts
  → crossref.js → API /cross-ref/:ticker → fiches sociétés + UI + MCP
Moteur research existant → API admin existantes → /recherche
```

Les retraits de catalogue passent `is_current=0`, sans effacer l’historique.
Total actuel : 18 jobs, 13 outils MCP ; toutes les lectures ajoutées réutilisent
SQLite et la politique d’authentification existante. Pas de nouvelle dépendance runtime.
Pas de promotion de recherche ou de données croisées dans les prévisions.


## Continuation SEC — 2026-12-14

Transport ajouté : `secClient.js` (quota commun, clients isolés, streaming/annulation) → helpers/cache `insider.js` → budget global et rotation → résultat partiel/circuit breaker → job existant. Aucun changement de schéma ou contrat REST.


## Reprise persistante SEC — 2026-12-14

`insider.js` ↔ `checkpoints.js` ↔ `ingestion_checkpoints` (010) : priorité de rotation persistante par source, relue à chaque exécution. Pas de lien de complétude avec les lignes financières ; les téléchargements restent idempotents et ne sont pas sautés.


## Métadonnées SEC — 2026-12-14

submissions JSON → secMetadata.js (validation/UTC) → insider.js (extraction) → connectors.persistInsider (enrichissement des seuls champs null) → insider_transactions (011) → lectures HTTP/MCP existantes. Pas de table autonome par accession dans cette tranche.


## Registre SEC — 2026-12-14

insider.js → observations du passage (ou erreur totale porteuse d’observations) → IngestionService.fetchInsider → handler ingest_insider → persistInsider sous SAVEPOINT → insider_transactions + sec_filing_observations (012). Le curseur 010 reste séparé et ne marque pas une persistance réussie.


## Diagnostic SEC — 2026-12-14

GET /api/v1/admin/insider/observations → authorizeAdmin → secDiagnostics.getSecDiagnostics → lecture rowid bornée de sec_filing_observations. Filtres après fenêtre, résumés locaux, before_id exclusif pour navigation. Aucun appel réseau, écriture métier ou couplage avec le pipeline prédictif.


## Provenance des croisements — 2026-12-14

crossref.js transmet maintenant retrieved_at/stored_at séparés et accepted_at/form_type SEC vers HTTP, MCP et fiches sociétés. Le filtre reste le jour de dépôt, pas le timestamp UTC. Les sources non admissibles sont écartées dans SQL avant LIMIT.


## Fiabilité movers — 2026-12-14

computeMovers → sélection de date/source → prédécesseur inchangé → exclusion par motif exclusif → classement fini → HTTP/MCP. retrieved_at null sans preuve, stockage/mise à jour séparés. Le validateur de clôture est appelé sur chaque date/ticker de la paire.


## Interface diagnostic SEC — 2026-12-14

/admin → mountSecDiagnostics → API admin observations existante → fenêtre locale de registre. État client éphémère : pile de curseurs/offset, filtres et numéro de génération. Pas d’écriture, nouvelle route ou persistance navigateur de clé. Réponses hors panneau ignorées.


## Politique commune de provenance — 2026-12-14

marketQuotes.isUntrustedSource → sourcePolicy.isEligibleIntelligenceSource → même callback SQLite meridien_source_eligible (connexion, déterministe/directOnly) → requêtes movers et SEC/news crossref. Pas de dépendance persistée dans le schéma ; aucune migration.


## File SEC durable — 2026-12-14

submissions → queueSecFilings (commit autonome013) → startSecAttempt (intention) → fetch/parse → service persistInsider SAVEPOINT(finance+observations+acquittement). Reprise pending avant redécouverte, même watchlist, maximum5. Revue après3 échecs, pas de réseau dans transaction SQL.


## Revue administrative de file SEC — 2026-12-14

/admin mountSecQueue → GET queue borné / POST queue/retry → authorizeAdmin+antiCSRF → secQueueAdmin SAVEPOINT(updateCAS+auditstrict). Les observations historiques012 restent séparées de la file013. Pas de nouveau job ou schéma.


## Diagnostic de rétention — 2026-12-14

npm db:retention-report → reportRetentionFile (DatabaseSync readOnly, chemin explicite) → inspectRetention (transaction de lecture courte, PRAGMA et échantillons rowid bornés) → JSON agrégé sans identité/chemin. Aucun service réseau, config .env, migration ou tâche automatique.


## Respect des baux à la reprise — 2026-12-14

Reprise scheduler sécurisée : recoverInterruptedJobs décide sous BEGIN IMMEDIATE et ne retire plus un bail futur ou illisible ; deferred_count rend les refus visibles. Un bail absent/expiré permet le classement recovered, avec rollback sur erreur. Trois tests52 (dont deux connexions SQLite, pas deux processus OS) et fixture06 corrigée vers expiration réelle. Dernier verify:all403tests/23suites/0échec,syntaxe188/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Pas de garantie multi-worker/exactly-once : fencing, horloge et effets externes restent ouverts ; déploiement mono-instance recommandé. Après crash avec bail futur, prévoir une nouvelle reprise après expiration si scheduler désactivé. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md.


## Cycle de verrou scheduler — 2026-12-14

Acquisition alignée sur reprise : expiration illisible bloquée, pas assimilée à un abandon. Échec INSERT initial job_runs : libération du bail de notre owner et aucun handler démarré. tests53 ajoute trois tests (invalidité/expiration, registre refusé puis relance réussie, ancien owner ne supprime pas successeur). verify:all406tests/23suites/0échec,syntaxe189/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md complété. Crash entre acquisition et registre ou base indisponible peuvent laisser un bail jusqu’à expiration ; fencing/multi-processus non certifiés, mono-instance recommandé.


## Vérification entre processus OS — 2026-12-14

tests54 → fork workerfixtureIPC → JobScheduler/connexionWAL distincts → même base temporaire. Pas de configapplication/clé/source live. Preuve par nom dejob seulement ; pas verrou global interjobs ni par dépôt.


## Fencing SQLite et quota partagé SEC — 2026-12-14

Livrés : writeFence.js (AsyncLocalStorage+triggersTEMP sur mutations des tables main existantes hors job_locks), contrôle owner/génération/expiration/validité monotone. Scheduler renouvelle dès exécution et backoff, ne ressuscite pas bail expiré, refuse retries/succès après perte ; libération conditionnée génération. Migration014 ajoute quotaSEC partagé par base, autorisations150ms sans crédits/réservations futures ; adaptateur injecte db au client, stockage indisponible ferme les départs. SIGSTOP/SIGCONT avec expirationréelle et successeur refuse ancienwriter ; quota4processus testé à horloge contrôlée. Tests54 cinq scénarios×10répétitions=50/50 ; tests55 cinq contrôlesfence/horloge/quota/backoff. Finalverify416/23/0,syntaxe193/lint/contrats/build/smoke. Migration rollbackfixtures réindexées après premierfull5échecs. Aucun nouveaupaquet/live/baseutilisateurmigrée. Sauvegardeavantmigration014. Limites : seules connexions/schema connus et handlersscopés protégés ; fichiersvault/effetsdistants/clientsSECsansquotaDb/interbases/IP restent hors garantie, donc mono-instanceproductionrecommandé. Voir docs/SCHEDULER-FENCING-AND-QUOTA.md.
