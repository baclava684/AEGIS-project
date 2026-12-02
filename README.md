# Méridien — Plateforme d'analyse boursière calibrée & mémoire Obsidian

> « Ne jamais repartir de zéro. » Chaque analyse lit le vault Obsidian avant d'être produite, mesure ses propres erreurs à échéance et documente ses enseignements.

## Démarrage en 5 commandes

```bash
cp .env.example .env       # 1. Configurer les variables d'environnement
npm run migrate            # 2. Appliquer les migrations SQLite
npm run seed               # 3. Initialiser le jeu de démonstration (optionnel)
npm test                   # 4. Vérifier l'intégralité de la suite de tests
npm start                  # 5. Lancer le serveur HTTP + scheduler sur http://0.0.0.0:3000
```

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
| `DB_PATH` | `./data/meridien.db` | Base SQLite transactionnelle |
| `OBSIDIAN_VAULT_PATH` | `./Méridien-Vault` | Mode 1 : accès direct au vault Obsidian |
| `OBSIDIAN_VAULT_MODE` | `auto` | `auto` (REST si URL + clé), `filesystem` ou `rest` |
| `OBSIDIAN_REST_URL` / `OBSIDIAN_REST_KEY` | vide | Mode 2 : Obsidian Local REST API |
| `ENABLE_LIVE_FETCH` | `false` | `true` : connecteurs réseau (cours, RSS, flux JSON déclarés) ; `false` : base locale déterministe |
| `QUOTES_*_URL`, `NEWS_RSS_*`, `DIVIDENDS_FEED_*`, `EARNINGS_FEED_*` | voir `.env.example` | Sources live (modèles d'URL, noms, jetons) |
| `ENABLE_SCHEDULER` | `true` | Démarre les 13 jobs de `JOB_SPECS` sur leur cadence calendaire (fenêtre ouvrée, heure quotidienne ou hebdomadaire) |
| `TIMEZONE` | `Europe/Paris` | Fuseau d'interprétation des cadences (changements d'heure compris) |
| `TRUST_PROXY` | `false` | Honore `X-Forwarded-For` pour le rate-limit (à n'activer que derrière un reverse proxy de confiance) |
| `REQUIRE_AUTH_FOR_WRITES` | `true` | Toute écriture API exige une clé scoppée ou une session ; `false` = instance locale de démonstration |
| `SESSION_SECRET` / `SESSION_TTL_MS` / `COOKIE_SECURE` | dev / 8 h / `false` | Signature, durée et transport des sessions cookie |
| `DEFAULT_ADMIN_API_KEY` | dev key | Clé API scoppée initiale (à remplacer en prod) |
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
  engine/                  Pipeline 5 étages, 7 couches, validateur, Discord (+ discordSync), apprentissage, stratégies, rapport hebdo
  scheduler/               13 jobs, verrous distribués SQLite, reprise après crash
  security/                Clés API scoppées, sessions signées, anti-CSRF, rate-limit, journal d'audit
  mcp/                     Outils MCP + serveur stdio JSON-RPC 2.0
  web/                     Shell HTML (appHtml.js) + client SPA (appClient.js) branchés sur l'API live
assets/                    Logo SVG maître, icônes favicon/PWA, manifeste, raccourcis bureau
scripts/                   CLI migrate, seed, vault-sync, lint, check-contracts, build, smoke-e2e, lanceur bureau
tests/                     Suite automatisée node:test (unitaires, intégration, résilience, API, SPA)
docs/adr/                  9 Architecture Decision Records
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

Les lectures sont publiques ; les écritures exigent une clé API scoppée (`Authorization: Bearer`) ou une session cookie
ouverte dans `/admin`. Le rapport et le formulaire de la vitrine `/meridien.html` utilisent l'API réelle quand la page
est servie par le moteur, et conservent un repli de démonstration hors ligne.

## Documentation complémentaire

- [ARCHITECTURE.md](./ARCHITECTURE.md) — Flux, responsabilités et choix techniques
- [AGENTS.md](./AGENTS.md) — Contrat destiné aux IA autorisées
- [openapi.yaml](./openapi.yaml) — Spécification complète de l'API REST
- [MCP.md](./MCP.md) — Outils exposés aux IA (entrées/sorties/scopes)
- [RUNBOOK.md](./RUNBOOK.md) — Procédures incidents, divergences vault et restauration
- [SECURITY.md](./SECURITY.md) — Surface d'attaque, scopes et rotation de secrets
- [DEPENDENCIES.md](./DEPENDENCIES.md) — Inventaire et justification (0 dépendance runtime externe)
- [TESTS.md](./TESTS.md) — Couverture et commandes de vérification
