# Architecture — Méridien

## 1. Vue d'ensemble des flux

```
Sources externes (cours primaire + repli, 3 flux RSS news, dividendes, Discord autorisé)
        │
        ▼ (Circuit breakers par source + Cache SWR)
[1] INGEST  ──────────► SQLite (vérité transactionnelle : cours, fondamentaux, jobs, files)
        │
        ▼
[2] CONTEXT ◄────────── Obsidian Vault (OBSIDIAN_VAULT_PATH : mémoire durable & graphe)
        │                (lecture obligatoire avant chaque analyse — garde-fou logiciel)
        ▼
[3] ANALYSIS ─────────► 7 couches pondérées à décroissance temporelle
        │
        ▼
[4] FORECAST ─────────► P10 / P50 / P90 + scénarios + invalidations + [FAIT/ESTIMATION/HYPOTHÈSE]
        │
        ▼
[5] DECISION ─────────► Validateur strict + garde-fou Discord (>35 % sans couche dure → surveiller)
        │
        ▼
    PERSIST  ─────────► SQLite + Upsert idempotent Vault (blocs AUTO réécrits, HUMAN sacrés)
        │
        ▼
  HTTP / UI / MCP ────► Terminal Web live (/), API REST (/api/v1/*), MCP stdio & HTTP, /health
```

## 2. Séparation des responsabilités

| Module | Fichiers | Responsabilité stricte |
|---|---|---|
| Base transactionnelle | `src/db/*`, `migrations/*` | Vérité des données numériques (cours, états financiers, résultats, files d'attente, verrous de jobs). Jamais remplacée par le vault. |
| Mémoire Obsidian | `src/vault/vaultClient.js` | Mémoire durable et réseau de connaissances Markdown (16 dossiers, `vault_index.json`, blocs `AUTO`/`HUMAN`, détection de conflits, backup Git, intégrité SHA-256). |
| Ingestion résiliente | `src/ingestion/connectors.js`, `circuitBreaker.js`, `cache.js` | Connecteurs redondants, circuit breakers (5 échecs → OPEN 10 min → HALF_OPEN), cache `stale-while-revalidate`, persistance idempotente, exposition du mode `degraded`. |
| Connecteurs live (opt-in) | `src/ingestion/live.js` | `ENABLE_LIVE_FETCH=true` uniquement : cours (CSV + JSON), 3 flux RSS/Atom, flux JSON dividendes/résultats déclarés. Parseurs purs testés sur fixtures ; aucun contournement de paywall ou d'authentification. |
| Synchronisation Discord | `src/engine/discordSync.js` | Deux accès légitimes seulement : export JSON autorisé (idempotent par `source_message_id`) et bot officiel (curseur `last_message_id` par canal) ; résolution automatique des signaux échus. |
| Moteur analytique | `src/engine/pipeline.js`, `validator.js` | Pipeline en 5 étages idempotents avec `correlation_id`. Bloque toute recommandation sans `review_date`, `invalidation_level`, `forecast_id` ou < 3 arguments étiquetés. |
| Observatoire Discord | `src/engine/discord.js` | Extraction, rejet des messages sans prix de référence, shrinkage bayésien (α = 20, jamais fiable avant `n >= 20`), plafonnement à 40 % de la couche 7. |
| Apprentissage | `src/engine/learning.js` | Résolution à échéance, calcul `error_pct` et Brier, attribution d'erreur, création de `LESSON--*`, recalibration bornée uniquement si `n >= 30` dans le régime courant. |
| Stratégies | `src/engine/strategies.js` | Stratégies utilisateur + génération contrainte (risque, drawdown, secteurs, exclusions, part dividende) persistées en DB et vault. |
| Rapport hebdo | `src/engine/weeklyReport.js` | Génération 9 sections (1200–2000 mots) + validateur anti-banalité rejetant tout rapport trop court, sans étiquettes épistémiques ou contenant des platitudes. |
| Scheduler | `src/scheduler/scheduler.js`, `calendar.js` | 13 jobs autonomes avec verrous SQLite (`job_locks`), retry backoff (2/8/30 s), journal `job_runs` et reprise automatique au démarrage des jobs tués. Cadences calendaires réelles (fenêtre 09:00-17:35 ouvrés, quotidien, hebdomadaire) résolues dans le fuseau `TIMEZONE` (ADR-009). |
| Sécurité & IA | `src/security/auth.js`, `src/mcp/*` | Clés API scoppées (`read:data`, `read:vault`, `write:vault`, `write:analyses`, `admin:jobs`), sessions cookie signées, anti-CSRF, rate-limit, journal `audit_log`, outils MCP. |
| API HTTP | `src/server.js` | En-têtes de sécurité, CSP à nonce, pagination stricte, authentification des écritures, workflow d'administration, journal, 404 réels. |
| Terminal web | `src/web/appHtml.js`, `src/web/appClient.js` | Shell HTML + client SPA sans dépendance : navigation, rendu des pages, console d'administration, session cookie. |

## 3. Choix structurants et justifications

- **Node.js 22 natif (`node:sqlite`, `node:http`, `node:test`)** : élimine les points de défaillance et vulnérabilités d'arbres de dépendances tiers (0 paquet runtime externe, conforme au budget ≤ 25 paquets du §11.2).
- **Vérité duale contrôlée (ADR-001)** : SQLite garantit l'atomicité des prix et des verrous ; Obsidian garantit la pérennité humaine, la lisibilité et le graphe de liens.
- **Double livrable front (arbitrage A1)** : `meridien.html` reste 100 % autonome hors ligne (zéro build, zéro CDN) et bascule sur l'API réelle quand il est servi par le moteur ; `src/web/appClient.js` consomme `/api/v1/*` via URLs relatives.
- **Authentification par défaut (ADR-007)** : lectures publiques, écritures protégées par clé scoppée ou session cookie ; le mode démonstration est une option explicite (`REQUIRE_AUTH_FOR_WRITES=false`), jamais un défaut.
- **Connecteurs réseau opt-in (ADR-008)** : `ENABLE_LIVE_FETCH=false` par défaut ; les flux sous licence sont déclarés dans `.env` et l'absence de configuration produit une erreur explicite, jamais une donnée inventée.

## 4. Authentification des écritures

```
Client API ── Authorization: Bearer <clé> ──► verifyApiKey (SHA-256) ──► scopes ──► écriture + audit_log
Navigateur ── POST /api/v1/auth/login ─────► cookie mrd_session (HttpOnly, SameSite=Strict)
                 └─ écriture : en-tête X-Requested-With: meridien-spa exigé (anti-CSRF)
                 └─ la clé reste révoquable : une session liée à une clé révoquée est refusée
```

