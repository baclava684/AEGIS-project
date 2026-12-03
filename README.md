# Méridien

Plateforme d'analyse boursière calibrée, avec mémoire durable Obsidian.

> « Ne jamais repartir de zéro. » Chaque analyse lit le vault Obsidian avant d'être produite, mesure ses propres erreurs à échéance et documente ses enseignements.

Méridien combine une base transactionnelle SQLite (vérité numérique), un vault Obsidian (mémoire humaine et graphe de connaissances), un moteur de prévision calibré et un scheduler de 15 jobs. Il expose un terminal web, une API REST et un serveur MCP pour IA.

## Ce que fait Méridien

- **Analyse en 7 couches** (fondamentaux, dividendes, macro, actualités, politique, secteur, Discord), avec lecture obligatoire du vault avant toute prévision.
- **Prévisions probabilistes** P10 / P50 / P90 (Student-t), calibration empirique et scorecard d'erreur (Brier, log-loss, intervalles).
- **Apprentissage à échéance** : résolution des prévisions, leçons documentées, recalibration bornée uniquement sur résultats attestés.
- **Stratégies et allocation** HRP sous contraintes, avec provenance et biais explicités.
- **Observatoire Discord** autorisé (bot officiel ou export JSON), avec shrinkage bayésien et seuil de fiabilité.
- **Rapport hebdomadaire** validé (9 sections, ≥ 1 200 mots) et journal d'analyse publié en base + vault.

## Prérequis

- **Node.js ≥ 22.16.0** (`node:sqlite`, sauvegarde native), npm et Git.
- Aucune dépendance npm externe : le runtime utilise uniquement les modules natifs Node.js (voir [DEPENDENCIES.md](./DEPENDENCIES.md)).

## Démarrage rapide (développement local)

```bash
cp .env.example .env       # Configuration locale (les secrets réels restent hors Git)
npm run migrate            # Migrations SQLite 001 à 006
npm run seed               # Jeu FICTIF de démonstration — jamais en production
npm run verify:all         # Syntaxe, contrats, tests, build et smoke E2E
npm start                  # HTTP + scheduler sur 0.0.0.0:3000
```

Ouvrez ensuite `http://localhost:3000`. En développement, une base vide charge automatiquement le jeu de démonstration : ses cours, états financiers et historiques **ne sont pas des données de marché**, sont signalés dans l'interface et exclus de la calibration. Ne les utilisez pas pour une décision réelle. La vitrine `meridien.html` possède le même repli de démonstration hors ligne.

### Raccourci bureau (optionnel)

```bash
npm run desktop:install    # Icône + raccourci « Méridien » sur le Bureau
npm run desktop            # Démarre le serveur local et ouvre le terminal en plein écran
```

Avec un navigateur compatible (Chrome, Chromium, Edge, Brave ou Vivaldi), le lanceur ouvre une nouvelle fenêtre en plein écran. **F11** permet toujours de quitter puis de réactiver ce mode ; le mode kiosque n'est pas utilisé. Si le navigateur n'est pas détecté sous Linux, son exécutable peut être précisé avec `MERIDIEN_BROWSER=/chemin/vers/navigateur npm run desktop`.

Voir `assets/desktop/README.md` pour Windows et macOS.

## Deux livrables complémentaires

| Livrable | Contenu | Usage |
|---|---|---|
| **A — `meridien.html`** | Landing + démonstrateur autonome en un seul fichier HTML, zéro CDN, zéro build | Double-clic hors ligne, ou servi à `/meridien.html` |
| **B — `src/`** | Application complète : serveur HTTP, API REST, SQLite, vault Obsidian, moteur 7 couches, scheduler, MCP | Exploitation réelle via `npm start` |

## Configuration

Le fichier `.env` à la racine est chargé automatiquement au démarrage, sans jamais écraser une variable déjà définie dans l'environnement. Le serveur MCP (`npm run mcp`) exige en revanche `MERIDIEN_API_KEY` **dans l'environnement** (aucun repli sur la clé admin).

| Variable | Défaut | Rôle |
|---|---|---|
| `NODE_ENV` | `development` | `production` active les contrôles bloquants et interdit le seed |
| `HOST` / `PORT` | `0.0.0.0` / `3000` | Écoute du serveur HTTP |
| `DB_PATH` | `./data/meridien.db` | Base SQLite transactionnelle |
| `OBSIDIAN_VAULT_PATH` | `./Méridien-Vault` | Mode 1 : accès direct au vault Obsidian |
| `OBSIDIAN_VAULT_MODE` | `auto` | `auto` (REST si URL + clé), `filesystem` ou `rest` |
| `OBSIDIAN_REST_URL` / `OBSIDIAN_REST_KEY` | vide | Mode 2 : Obsidian Local REST API (un seul écrivain, HTTPS + TLS vérifié en production) |
| `ENABLE_LIVE_FETCH` | `false` (code) | `true` : connecteurs réseau (cours, RSS, flux JSON déclarés) |
| `ENABLE_LLM` | `true` | Enrichissement LLM des 7 couches (narration + tilt borné étiqueté ESTIMATION) |
| `ENABLE_SCHEDULER` | `true` | 15 jobs de `JOB_SPECS` sur cadence calendaire (`TIMEZONE`, défaut `Europe/Paris`) |
| `REQUIRE_AUTH_FOR_WRITES` | `true` | Toute écriture API exige une clé scoppée ou une session ; `false` = démo locale uniquement |
| `SESSION_SECRET` / `SESSION_TTL_MS` / `COOKIE_SECURE` | dev / 8 h / `false` | Signature, durée et transport des sessions (secret fort + `true` obligatoires en production) |
| `DEFAULT_ADMIN_API_KEY` | clé de développement | Clé initiale, créée uniquement si aucune clé n'existe |
| `TRUST_PROXY` | `false` | Honore `X-Forwarded-For` (uniquement derrière un reverse proxy de confiance) |
| `DISCORD_BOT_TOKEN` / `DISCORD_EXPORT_PATH` | vide | Synchronisation Discord autorisée (bot officiel ou export JSON) |

La liste complète des variables, y compris les sources live (`QUOTES_*_URL`, `NEWS_RSS_*`, `DIVIDENDS_FEED_*`, `EARNINGS_FEED_*`, `FMP_API_KEY`, clés LLM), figure dans [`.env.example`](./.env.example).

## Architecture en bref

```
Sources (cours, RSS, dividendes, Discord autorisé)
        │  Circuit breakers + cache SWR
        ▼
[1] INGEST ──► SQLite (vérité transactionnelle)
        ▼
[2] CONTEXT ◄── Obsidian Vault (mémoire durable, lecture obligatoire)
        ▼
[3] ANALYSIS ──► 7 couches pondérées
        ▼
[4] FORECAST ──► P10 / P50 / P90 + scénarios + invalidations
        ▼
[5] DECISION ──► Validateur strict + garde-fou Discord
        ▼
    PERSIST ──► SQLite + vault (blocs AUTO réécrits, HUMAN préservés)
        ▼
  HTTP / UI / MCP ──► Terminal web, API REST /api/v1/*, MCP stdio & HTTP, /health
```

| Module | Responsabilité |
|---|---|
| `src/db/`, `migrations/` | SQLite transactionnel : cours, fondamentaux, jobs, verrous, files |
| `src/vault/` | Vault Obsidian : index, verrous, blocs `AUTO`/`HUMAN`, graphe, backup |
| `src/ingestion/` | Connecteurs redondants, circuit breakers, cache SWR, connecteurs live opt-in |
| `src/engine/` | Pipeline 5 étages, prévision Student-t, calibration, HRP, apprentissage, stratégies, rapport hebdo |
| `src/scheduler/` | 15 jobs calendaires, verrous SQLite, reprise après crash |
| `src/security/` | Clés API scoppées, sessions signées, anti-CSRF, rate-limit, audit |
| `src/mcp/` | 6 outils MCP (stdio JSON-RPC 2.0 + pont HTTP) |
| `src/web/` | Terminal SPA sans dépendance, branché sur l'API live |

Détail complet : [ARCHITECTURE.md](./ARCHITECTURE.md) et [docs/ALGORITHM.md](./docs/ALGORITHM.md).

## Interfaces

### Terminal web

| Route | Contenu |
|---|---|
| `/` | Vue globale : calibration, sociétés, dividendes à venir |
| `/analyses`, `/analyses/{ticker}` | Liste des valeurs, fiche société (graphique, prévision, arguments, risques, leçons) |
| `/previsions`, `/recommandations`, `/strategies`, `/calendrier`, `/discord`, `/rapports` | Suivi, décisions, génération, calendrier, observatoire, rapports |
| `/journal`, `/journal/{slug}` | Notes d'analyse publiées (base + vault `15_Journal/`) |
| `/methode`, `/acces`, `/styleguide`, `/status` | Méthode, demande d'accès, composants, santé |
| `/admin` | Console d'administration : demandes d'accès, clés API, audit, jobs, opérations vault |

Les **lectures sont publiques**, y compris les extraits et notes `HUMAN` du vault liés aux fiches sociétés : ne placez pas de contenu confidentiel sur une instance exposée sans protection supplémentaire. Les **écritures** exigent une clé API scoppée (`Authorization: Bearer`) ou une session ouverte dans `/admin`. Voir [SECURITY.md](./SECURITY.md).

### API REST et MCP

- **API REST** : `/api/v1/*` (sociétés, prévisions, stratégies, calendrier, Discord, rapports, journal, administration, MCP). Spécification complète : [openapi.yaml](./openapi.yaml). Santé : `/health`.
- **MCP** : 6 outils (`get_company_context`, `run_forecast`, `write_vault_note`, `list_open_forecasts`, `propose_strategy`, `resolve_forecast`), en stdio (`npm run mcp`) ou HTTP (`POST /api/v1/mcp/call`). Détail et scopes : [MCP.md](./MCP.md).

## Données, résultats et limites

Méridien est un **outil d'aide à la décision, pas un conseil en investissement**. Ses résultats dépendent de la qualité des données et des hypothèses, et doivent être relus avant toute décision.

- **Import de données autorisées** : `npm run import:market -- <fichier.json>` (format et précautions dans le [runbook](./RUNBOOK.md#5-importer-des-données-autorisées-et-activer-les-connecteurs-live)). Les fournisseurs live actuels **n'attestent pas** qu'un cours est la clôture définitive.
- **Calibration** : la résolution automatique et l'apprentissage exigent une clôture de séance exacte, une provenance déclarée et une attestation explicite horodatée. Une saisie manuelle (API/MCP) reste **non attestée** et n'alimente pas la calibration. Les attestations sont déclaratives, non cryptographiques ; le calendrier ne couvre pas tous les jours fériés ni les séances écourtées — revue humaine nécessaire.
- **Stratégies** : elles appliquent l'allocation actuelle à des cours historiques attestés (**biais d'anticipation**). Dividendes, frais, impôts, change, Sharpe ou indice non documentés ne sont pas inventés ; une volatilité manquante ne prouve pas un faible risque.
- **Données manquantes** : jamais affichées comme `0` — l'API renvoie `null` et l'interface affiche un badge explicite.

## Exploitation

```bash
npm run db:backup                          # Snapshot SQLite vérifié
npm run db:restore -- <snapshot.sqlite> [--force]   # Restauration (service arrêté)
npm run ops:check [-- --online]            # Diagnostic de préparation (sans sonder le réseau par défaut)
```

SQLite et le vault n'ont **pas de snapshot atomique commun** : pour un point de restauration cohérent, arrêtez les écrivains puis sauvegardez les deux. Le vault REST doit être sauvegardé séparément (un seul écrivain). Procédures d'incident, divergences vault et restauration : [RUNBOOK.md](./RUNBOOK.md).

## Vérification

```bash
npm run verify:all   # check:syntax + check:contracts + tests + build + smoke E2E
npm test             # Suite node:test (unitaires, intégration, résilience, API, SPA, MCP)
npm run benchmark:algorithm   # Benchmark déterministe ancien moteur vs moteur v2
```

Périmètre de tests et seuils de qualité : [TESTS.md](./TESTS.md).

## Documentation

| Document | Contenu |
|---|---|
| [ARCHITECTURE.md](./ARCHITECTURE.md) | Flux, responsabilités, choix techniques et décisions structurantes |
| [docs/ALGORITHM.md](./docs/ALGORITHM.md) | Moteur prévisionnel v2, calibration, HRP et benchmark reproductible |
| [AGENTS.md](./AGENTS.md) | Contrat destiné aux IA autorisées (conventions, invariants, protocole de commit) |
| [openapi.yaml](./openapi.yaml) | Spécification complète de l'API REST |
| [MCP.md](./MCP.md) | Outils MCP : entrées, sorties et scopes requis |
| [RUNBOOK.md](./RUNBOOK.md) | Mise en service, incidents, divergences vault, sauvegarde et restauration |
| [SECURITY.md](./SECURITY.md) | Modèle de sécurité, surface d'attaque, scopes et rotation des secrets |
| [DEPENDENCIES.md](./DEPENDENCIES.md) | Inventaire des dépendances (0 paquet runtime externe) |
| [TESTS.md](./TESTS.md) | Stratégie de test, couverture et commandes de vérification |
| [docs/adr/](./docs/adr/) | 9 Architecture Decision Records |

## Sécurité

Les lectures sont publiques par conception ; les écritures sont authentifiées par défaut (`REQUIRE_AUTH_FOR_WRITES=true`), les clés API sont scoppées et hashées, les sessions sont signées HMAC-SHA256 avec protection anti-CSRF, et aucun secret ne doit être commité dans le dépôt. Le modèle de menace complet, les scopes, la rotation des secrets et la checklist de production sont dans [SECURITY.md](./SECURITY.md).
