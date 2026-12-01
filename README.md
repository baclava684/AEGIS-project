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
| `OBSIDIAN_REST_URL` / `OBSIDIAN_REST_KEY` | vide | Mode 2 : repli Obsidian Local REST API |
| `ENABLE_LIVE_FETCH` | `false` | Active ou désactive les appels externes |
| `ENABLE_SCHEDULER` | `true` | Démarre les tâches périodiques internes (les 13 jobs de `JOB_SPECS`, cadence `intervalMs`) |
| `TRUST_PROXY` | `false` | Honore `X-Forwarded-For` pour le rate-limit (à n'activer que derrière un reverse proxy de confiance) |
| `DEFAULT_ADMIN_API_KEY` | dev key | Clé API scoppée initiale (à remplacer en prod) |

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
  ingestion/               Circuit breakers, cache SWR, connecteurs multi-sources
  vault/                   Moteur Obsidian (index, verrous, blocs AUTO/HUMAN, graphe, backup)
  engine/                  Pipeline 5 étages, 7 couches, validateur, Discord, apprentissage, stratégies, rapport hebdo
  scheduler/               13 jobs, verrous distribués SQLite, reprise après crash
  security/                Clés API scoppées, sessions, rate-limit, journal d'audit
  mcp/                     Outils MCP + serveur stdio JSON-RPC 2.0
  web/                     Interface web complète branchée sur l'API live
scripts/                   CLI migrate, seed, vault-sync, lint, check-contracts, build, smoke-e2e
tests/                     Suite automatisée node:test (unitaires, intégration, résilience)
docs/adr/                  6 Architecture Decision Records
```

## Documentation complémentaire

- [ARCHITECTURE.md](./ARCHITECTURE.md) — Flux, responsabilités et choix techniques
- [AGENTS.md](./AGENTS.md) — Contrat destiné aux IA autorisées
- [openapi.yaml](./openapi.yaml) — Spécification complète de l'API REST
- [MCP.md](./MCP.md) — Outils exposés aux IA (entrées/sorties/scopes)
- [RUNBOOK.md](./RUNBOOK.md) — Procédures incidents, divergences vault et restauration
- [SECURITY.md](./SECURITY.md) — Surface d'attaque, scopes et rotation de secrets
- [DEPENDENCIES.md](./DEPENDENCIES.md) — Inventaire et justification (0 dépendance runtime externe)
- [TESTS.md](./TESTS.md) — Couverture et commandes de vérification
