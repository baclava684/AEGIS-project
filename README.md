# Méridien — Plateforme d'analyse boursière calibrée & mémoire Obsidian

> « Ne jamais repartir de zéro. » Chaque analyse lit le vault Obsidian avant d'être produite, mesure ses propres erreurs à échéance et documente ses enseignements.

## Démarrage local

Prérequis : **Node.js ≥ 22.16.0** (`node:sqlite` et sa fonction de sauvegarde), npm et Git pour la sauvegarde locale du vault. Aucune dépendance npm externe à installer.

```bash
cp .env.example .env       # Configuration locale, sans secrets réels dans Git
npm run migrate            # Migrations SQLite 001 à 005
npm run seed               # Jeu FICTIF facultatif, interdit en production
npm run verify:all         # Lint, contrats, tests, build et smoke
npm start                  # HTTP + scheduler ; écouter sur 0.0.0.0:3000
```

En développement, le premier démarrage d'une base sans société charge aussi le jeu de démonstration automatiquement. Ses cours, états financiers et historiques **ne sont pas des données de marché**. Ils sont signalés dans l'interface et exclus de la calibration ; ne les utilisez pas pour une décision réelle. La vitrine `meridien.html` possède également un repli de démonstration hors ligne.

En production, l'application **ne charge pas** le seed et refuse une base contenant des sources `seed:*`, des données historiques `unverified:legacy*` ou la clé administrateur de développement active. Utiliser une base distincte avec données autorisées et suivre [RUNBOOK.md](./RUNBOOK.md) avant toute exposition publique.

## Raccourci bureau, logo & identité visuelle

```bash
npm run desktop:install    # installe l'icône + le raccourci « Méridien » sur le Bureau
npm run desktop            # démarre le serveur local et ouvre le terminal dans le navigateur
```

Installateur : détecte le Bureau (`xdg-user-dir DESKTOP`, `~/Bureau`, `~/Desktop`), copie
l'icône dans `~/.local/share/icons/hicolor/512x512/apps/` et installe `meridien.desktop`
(Bureau + menu d'applications, marqué « de confiance » pour GNOME). Windows et macOS :
voir `assets/desktop/README.md`.

Identité : `assets/icons/logo.svg` (même source que l'icône de fenêtre) décliné en
`favicon.svg`, `favicon.ico`, `icon-192.png`, `icon-256.png`, `icon-512.png`,
`apple-touch-icon.png` et `assets/manifest.webmanifest` (PWA installable). Les routes
`/favicon.ico`, `/favicon.svg`, `/icon-*.png`, `/apple-touch-icon.png` et
`/manifest.webmanifest` sont servies par `src/server.js` depuis une liste blanche stricte :
zéro CDN, zéro requête tierce.

Le terminal intègre des éléments 3D et des animations d'entrée : globe méridien en CSS 3D
sur la vue d'ensemble, inclinaison douce des cartes au pointeur, apparition échelonnée des
blocs, carte de connexion animée (logo flottant, spinner, coche tracée, secousse sur erreur).
Tout est neutralisé sous `prefers-reduced-motion: reduce`.

## Deux livrables complémentaires (arbitrage A1)

- **LIVRABLE A (`meridien.html`)** : landing + démonstrateur autonome en **un seul fichier HTML**, zéro CDN, zéro build, ouvrable par double-clic hors ligne. Aussi servi à `/meridien.html`.
- **LIVRABLE B (`src/`, `migrations/`, `scripts/`)** : application complète (serveur HTTP, API REST, base transactionnelle SQLite, client vault Obsidian idempotent, moteur 7 couches, observatoire Discord, boucle d'apprentissage, rapport hebdomadaire validé, scheduler 13 jobs, serveur MCP).

## Variables d'environnement clés

| Variable | Défaut | Rôle |
|---|---|---|
| `BRAND_NAME` | `Méridien` | Nom affiché dans l'UI |
| `HOST` / `PORT` | `0.0.0.0` / `3000` | Écoute serveur HTTP |
| `NODE_ENV` | `development` | `production` active les contrôles bloquants et interdit le seed |
| `DB_PATH` | `./data/meridien.db` | Base SQLite transactionnelle |
| `VAULT_BACKUP_DIR` | `./.vault-backups` | Snapshots SQLite et vault, hors du vault |
| `OBSIDIAN_VAULT_PATH` | `./Méridien-Vault` | Mode 1 : accès direct au vault Obsidian |
| `OBSIDIAN_VAULT_MODE` | `auto` | `auto` (REST si URL + clé), `filesystem` ou `rest` |
| `OBSIDIAN_REST_URL` / `OBSIDIAN_REST_KEY` | vide | Mode 2 : Obsidian Local REST API ; un seul écrivain, HTTPS et vérification TLS en production |
| `ENABLE_LIVE_FETCH` | `false` | `true` : connecteurs réseau (cours, RSS, flux JSON déclarés) ; `false` : base locale déterministe |
| `QUOTES_*_URL`, `NEWS_RSS_*`, `DIVIDENDS_FEED_*`, `EARNINGS_FEED_*` | voir `.env.example` | Sources live (modèles d'URL, noms, jetons) |
| `ENABLE_SCHEDULER` | `true` | Démarre les 13 jobs de `JOB_SPECS` sur leur cadence calendaire (fenêtre ouvrée, heure quotidienne ou hebdomadaire) |
| `TIMEZONE` | `Europe/Paris` | Fuseau d'interprétation des cadences (changements d'heure compris) |
| `TRUST_PROXY` | `false` | Honore `X-Forwarded-For` pour le rate-limit (à n'activer que derrière un reverse proxy de confiance) |
| `REQUIRE_AUTH_FOR_WRITES` | `true` | Toute écriture API exige une clé scoppée ou une session ; `false` = instance locale de démonstration |
| `SESSION_SECRET` / `SESSION_TTL_MS` / `COOKIE_SECURE` | dev / 8 h / `false` | Signature, durée et transport des sessions ; secret fort et `COOKIE_SECURE=true` obligatoires en production |
| `DEFAULT_ADMIN_API_KEY` | clé de développement | Clé initiale forte, distincte du secret de session ; initialisée uniquement si aucune clé n'existe |
| `DISCORD_BOT_TOKEN` / `DISCORD_EXPORT_PATH` | vide | Synchronisation Discord autorisée (bot officiel ou export JSON) |

> Le fichier `.env` à la racine est chargé automatiquement au démarrage (`src/config.js`), sans jamais écraser une variable déjà définie dans l'environnement. Le serveur MCP (`npm run mcp`) exige en revanche `MERIDIEN_API_KEY` **dans l'environnement** (aucun repli sur la clé admin).

## Carte du dépôt

```
meridien.html              LIVRABLE A (landing autonome hors ligne, Variante 1)
migrations/                Migrations SQLite réversibles (up / down)
src/
  app.js                   Bootstrap applicatif (DB, Vault, Ingestion, Pipeline, Scheduler)
  server.js                Serveur HTTP + API REST /api/v1/* + /health + SEO
  config.js / logger.js    Configuration et journaux structurés JSON
  db/                      SQLite (node:sqlite), migrator, seeds
  ingestion/               Circuit breakers, cache SWR, connecteurs locaux + connecteurs live (live.js)
  vault/                   Moteur Obsidian (index, verrous, blocs AUTO/HUMAN, graphe, backup, Mode 1 + Mode 2 REST)
  engine/                  Pipeline 5 étages, 7 couches, prévision Student-t (forecasting), calibration (calibration), HRP (portfolio), apprentissage, stratégies, rapport hebdo
  scheduler/               13 jobs, verrous distribués SQLite, reprise après crash
  security/                Clés API scoppées, sessions signées, anti-CSRF, rate-limit, journal d'audit
  mcp/                     Outils MCP + serveur stdio JSON-RPC 2.0
  web/                     Shell HTML (appHtml.js) + client SPA (appClient.js) branchés sur l'API live
assets/                    Logo SVG maître, icônes favicon/PWA, manifeste, raccourcis bureau
scripts/                   CLI migrate, seed, vault-sync, lint, check-contracts, build, smoke-e2e, benchmark-algorithm, lanceur bureau
tests/                     Suite automatisée node:test (unitaires, intégration, résilience, API, SPA)
docs/adr/                  10 Architecture Decision Records
```

## Pages du terminal web

| Route | Contenu |
|---|---|
| `/` | Vue globale : calibration, sociétés, dividendes à venir |
| `/analyses`, `/analyses/{ticker}` | Liste des valeurs, fiche société (graphique, prévision, arguments, risques, leçons) |
| `/previsions`, `/recommandations`, `/strategies`, `/calendrier`, `/discord`, `/rapports` | Suivi, décisions, génération, calendrier, observatoire, rapports |
| `/journal`, `/journal/{slug}` | Notes d'analyse publiées (DB + vault `15_Journal/`) |
| `/methode`, `/acces`, `/styleguide`, `/status` | Méthode, demande d'accès, composants, santé |
| `/admin` | Console d'administration : demandes d'accès, clés API, audit, jobs, opérations vault |

Les lectures sont publiques, y compris des extraits et notes `HUMAN` du vault liés aux fiches sociétés : ne pas y placer de contenu confidentiel sur une instance exposée sans protection supplémentaire. Les écritures exigent une clé API scoppée (`Authorization: Bearer`) ou une session cookie
ouverte dans `/admin`. Le rapport et le formulaire de la vitrine `/meridien.html` utilisent l'API réelle quand la page
est servie par le moteur, et conservent un repli de démonstration hors ligne.

## Données, résultats et limites

- L'import transactionnel `npm run import:market -- <fichier.json>` accepte des sociétés et des cours autorisés ; le format et les précautions figurent dans le [runbook](./RUNBOOK.md#5-importer-des-données-autorisées-et-activer-les-connecteurs-live). Les fournisseurs live actuels **n'attestent pas** qu'un cours est la clôture définitive.
- La résolution automatique et la calibration requièrent une clôture de la séance exacte, une provenance déclarée et une attestation explicite horodatée. Une saisie manuelle via l'API ou MCP reste non attestée et n'alimente pas automatiquement l'apprentissage. Les attestations sont déclaratives, non cryptographiques. Le calendrier ne couvre pas tous les jours fériés ni les séances écourtées : revue humaine nécessaire.
- Les stratégies reconstituent des **cours historiques attestés appliqués à l'allocation actuelle** : il existe un biais d'anticipation. Les dividendes, frais, impôts, change, Sharpe ou indice non documentés ne sont pas inventés. Une volatilité manquante ne prouve pas un faible risque. Le rapport généré concerne uniquement la semaine courante et signale les lacunes.
- La sauvegarde et la restauration doivent être testées : `npm run db:backup`, `npm run db:restore -- <snapshot.sqlite> [--force]` et `npm run ops:check [-- --online]`. SQLite et le vault n'ont **pas de snapshot atomique commun** ; le vault REST doit être sauvegardé séparément et n'accepte qu'un seul écrivain. Les sondes ne remplacent pas la vérification humaine de la sécurité, des licences et des données réelles.

## Documentation complémentaire

- [ARCHITECTURE.md](./ARCHITECTURE.md) — Flux, responsabilités et choix techniques
- [docs/ALGORITHM.md](./docs/ALGORITHM.md) — Moteur prévisionnel v2, calibration, HRP et benchmark reproductible
- [AGENTS.md](./AGENTS.md) — Contrat destiné aux IA autorisées
- [openapi.yaml](./openapi.yaml) — Spécification complète de l'API REST
- [MCP.md](./MCP.md) — Outils exposés aux IA (entrées/sorties/scopes)
- [RUNBOOK.md](./RUNBOOK.md) — Procédures incidents, divergences vault et restauration
- [SECURITY.md](./SECURITY.md) — Surface d'attaque, scopes et rotation de secrets
- [DEPENDENCIES.md](./DEPENDENCIES.md) — Inventaire et justification (0 dépendance runtime externe)
- [TESTS.md](./TESTS.md) — Couverture et commandes de vérification
- [docs/AUDIT-INITIAL.md](./docs/AUDIT-INITIAL.md) — Audit initial : défauts identifiés et mesures avant
- [docs/RESEARCH-SIX-REPOS.md](./docs/RESEARCH-SIX-REPOS.md) — Étude comparée de six dépôts de référence
- [docs/LICENSE-ANALYSIS.md](./docs/LICENSE-ANALYSIS.md) — Licences étudiées et compatibilité (0 dépendance)
- [docs/TARGET-ARCHITECTURE.md](./docs/TARGET-ARCHITECTURE.md) — Architecture cible et état d'avancement
- [docs/PLAN-PRIORISE.md](./docs/PLAN-PRIORISE.md) — Plan priorisé et choix écartés
- [docs/BENCHMARKS.md](./docs/BENCHMARKS.md) — Benchmarks avant/après, comparaisons et limites
- [docs/MAINTENANCE.md](./docs/MAINTENANCE.md) — Guide de maintenance et d'évolution
- [docs/LIMITATIONS-ROADMAP.md](./docs/LIMITATIONS-ROADMAP.md) — Limites restantes et feuille de route
