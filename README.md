# Méridien

Plateforme d'analyse boursière calibrée, avec mémoire durable Obsidian.

> « Ne jamais repartir de zéro. » Chaque analyse lit le vault Obsidian avant d'être produite, mesure ses propres erreurs à échéance et documente ses enseignements.

> **Licence du dépôt :** aucune licence générale n'est actuellement déclarée à la racine. `THIRD_PARTY_NOTICES.md` couvre les portions tierces, mais ne détermine pas les droits applicables au reste du projet ; une décision du propriétaire est nécessaire avant toute redistribution.

Méridien combine une base transactionnelle SQLite (vérité numérique), un vault Obsidian (mémoire humaine et graphe de connaissances), un moteur de prévision calibré, un registre de recherche quantitative reproductible et un scheduler de 15 jobs (avec un job de découverte optionnel). Il expose un terminal web, une API REST et un serveur MCP pour IA.

## Sommaire

1. [Télécharger le projet](#1-télécharger-le-projet)
2. [Prérequis](#2-prérequis)
3. [Configurer l'application](#3-configurer-lapplication)
4. [Démarrer l'application (développement)](#4-démarrer-lapplication-développement)
5. [Démarrer l'application (production)](#5-démarrer-lapplication-production)
6. [Vérifier le bon fonctionnement](#6-vérifier-le-bon-fonctionnement)
7. [Raccourci bureau (optionnel)](#7-raccourci-bureau-optionnel)
8. [Documentation complémentaire](#8-documentation-complémentaire)

---

## 1. Télécharger le projet

```bash
# Cloner le dépôt
git clone https://github.com/baclava684/Meridian-project.git

# Entrer dans le dossier
cd Meridian-project
```

L'application n'a aucune dépendance npm d'exécution : elle utilise les modules natifs de Node.js. `npm install` n'est pas nécessaire pour `npm start` ; il installe les outils de lint (dépendances de développement) requis par `npm run verify:all` et les tests de contribution.

---

## 2. Prérequis

| Outil | Version minimale | Rôle |
|-------|------------------|------|
| Node.js | ≥ 22.16.0 | Runtime de l'application (utilise `node:sqlite`) |
| npm | livré avec Node.js | Scripts de démarrage, migration, test |
| Git | quelconque | Clonage du dépôt |

Vérifiez votre installation :

```bash
node --version      # doit afficher v22.16.0 ou plus
npm --version
git --version
```

---

## 3. Configurer l'application

### 3.1 Copier le fichier d'exemple d'environnement

```bash
cp .env.example .env
```

Le fichier `.env` est lu automatiquement au démarrage. Il ne remplace jamais une variable déjà définie dans votre environnement.

### 3.2 Variables essentielles à vérifier dans `.env`

| Variable | Défaut | Commentaire |
|----------|--------|-------------|
| `NODE_ENV` | `development` | Mettez `production` en déploiement réel |
| `HOST` | `0.0.0.0` | Adresse d'écoute du serveur HTTP |
| `PORT` | `3000` | Port du serveur HTTP |
| `DB_PATH` | `./data/meridien.db` | Chemin de la base SQLite |
| `OBSIDIAN_VAULT_PATH` | `./Méridien-Vault` | Chemin vers votre vault Obsidian |
| `OBSIDIAN_VAULT_MODE` | `auto` | `auto` \| `filesystem` \| `rest` |
| `SESSION_SECRET` | `change-me-...` | **À changer impérativement en production** (min. 32 caractères) |
| `DEFAULT_ADMIN_API_KEY` | clé de dev | **À remplacer en production** |
| `REQUIRE_AUTH_FOR_WRITES` | `true` | Gardez `true` sauf instance de démo locale |
| `ENABLE_RESEARCH_AUTORUN` | `false` | Job hebdomadaire de recherche sur clôtures attestées uniquement ; activation volontaire |

Les variables supplémentaires (sources live, LLM, Discord, TLS, etc.) figurent toutes dans `.env.example` avec leurs valeurs par défaut.

> **Important :** ne commitez jamais votre `.env` contenant de vrais secrets (clés API, tokens Discord, `SESSION_SECRET`). Il est déjà ignoré par Git via `.gitignore`.

---

## 4. Démarrer l'application (développement)

```bash
# 1. Appliquer les migrations SQLite (versions 001 à 007)
npm run migrate

# 2. Charger le jeu de démonstration (FICTIF — jamais en production)
npm run seed

# 3. Démarrer le serveur HTTP + scheduler
npm start
```

Ou en mode rechargement automatique à chaque modification :

```bash
npm run dev
```

Le laboratoire de recherche quantitatif est consultable par l'API admin et n'altère jamais les modèles de production. Pour ajouter le job de découverte hebdomadaire (un titre par passage, clôtures attestées requises), activez explicitement `ENABLE_RESEARCH_AUTORUN=true` ; il reste désactivé par défaut. Détails et limites : [`docs/QUANTITATIVE-RESEARCH.md`](./docs/QUANTITATIVE-RESEARCH.md).

Ouvrez ensuite votre navigateur sur :

```
http://localhost:3000
```

### Ce qu'il se passe au premier démarrage

- Une base SQLite vide est créée à l'emplacement `DB_PATH`.
- En développement, un jeu de données de démonstration se charge automatiquement : ses cours, états financiers et historiques **ne sont pas des données de marché**, sont signalés dans l'interface et exclus de la calibration. Ne les utilisez pas pour une décision d'investissement réelle.
- Le terminal web est accessible à `/`, les analyses à `/analyses`, l'administration à `/admin`, et la santé du service à `/health`.

---

## 5. Démarrer l'application (production)

```bash
# 1. Passer en mode production
export NODE_ENV=production

# 2. Appliquer les migrations
npm run migrate

# 3. Démarrer le service
npm start
```

En production :
- Le jeu de démonstration est **interdit** (le seed ne s'exécute pas).
- Les contrôles de sécurité sont activés (HTTPS fortement recommandé, `COOKIE_SECURE=true`, `SESSION_SECRET` fort).
- Toute écriture API exige une clé API scopée ou une session ouverte.

Pour servir l'application derrière un reverse proxy (Nginx, Caddy, Traefik…), mettez `TRUST_PROXY=true` **uniquement** si le proxy est de confiance et définit `X-Forwarded-For`.

---

## 6. Vérifier le bon fonctionnement

### Test complet recommandé

```bash
npm ci                 # une fois après le clonage : outils de développement verrouillés
npm run verify:all
```

Cette commande exécute, dans l'ordre :
1. `npm run check:syntax` — syntaxe JS, JSON-LD, zéro CDN, zéro `localhost` côté navigateur
2. `npm run check:lint` — règles ESLint contre les variables mortes et erreurs statiques sélectionnées
3. `npm run check:contracts` — contrastes WCAG 2.2 AA, budgets, documentation obligatoire
4. `npm test` — suite complète (unitaires, intégration, résilience, API, SPA, MCP)
5. `npm run build` — artefacts `dist/` + manifeste SHA-256
6. `npm run smoke` — parcours HTTP de bout en bout

### Commandes utiles d'exploitation

| Commande | Rôle |
|----------|------|
| `npm test` | Lance la suite de tests `node:test` |
| `npm run db:backup` | Snapshot SQLite vérifié |
| `npm run db:restore -- <fichier.sqlite>` | Restauration (service arrêté) |
| `npm run ops:check [-- --online]` | Diagnostic de préparation |
| `npm run mcp` | Serveur MCP (stdio + pont HTTP) |
| `npm run import:market -- <fichier.json>` | Import de données de marché autorisées |
| `node scripts/benchmark-algorithm.js --json` | Benchmark synthétique déterministe (ancienne règle vs v2) |
| `node scripts/benchmark-robustness.js` | Robustesse multi-DGP multi-graines (inférence par blocs) |
| `node scripts/benchmark-real-data.js --download` | Banc sur données réelles (CSV MIT, non commité) |
| `node scripts/experiment-volatility.js` | Comparaison d'estimateurs de volatilité |
| `node scripts/experiment-signal.js` | Valeur prédictive du tilt de score composite |

### Santé du service

Une fois démarré, consultez :

```
http://localhost:3000/health
```

---

## 7. Raccourci bureau (optionnel)

Windows et macOS :

```bash
# Créer l'icône + raccourci « Méridien » sur le Bureau
npm run desktop:install

# Démarrer le serveur local et ouvrir le terminal en plein écran
npm run desktop
```

Avec un navigateur compatible (Chrome, Chromium, Edge, Brave ou Vivaldi), le lanceur ouvre une nouvelle fenêtre en plein écran. **F11** permet toujours de quitter puis de réactiver ce mode ; le mode kiosque n'est pas utilisé. Si le navigateur n'est pas détecté sous Linux, son exécutable peut être précisé avec `MERIDIEN_BROWSER=/chemin/vers/navigateur npm run desktop`.

Un profil navigateur dédié et persistant évite qu'une instance déjà ouverte ignore les options de démarrage. Il conserve les réglages de Méridien séparément de votre navigation habituelle. Sous Windows, le lanceur PowerShell active cette fenêtre puis envoie un **F11 natif**, y compris avec Brave.

Détail : `assets/desktop/README.md`.

---

## 8. Documentation complémentaire

| Document | Contenu |
|----------|---------|
| [ARCHITECTURE.md](./ARCHITECTURE.md) | Flux, responsabilités, choix techniques |
| [docs/ALGORITHM.md](./docs/ALGORITHM.md) | Moteur prévisionnel v2, calibration, HRP |
| [docs/QUANTITATIVE-RESEARCH.md](./docs/QUANTITATIVE-RESEARCH.md) | Découverte de features symboliques, validation multi-fidélité, corrections statistiques et registre expérimental |
| [AGENTS.md](./AGENTS.md) | Contrat de contribution pour IA autorisées |
| [openapi.yaml](./openapi.yaml) | Spécification complète de l'API REST |
| [MCP.md](./MCP.md) | Outils MCP : entrées, sorties, scopes |
| [RUNBOOK.md](./RUNBOOK.md) | Mise en service, incidents, sauvegarde, restauration |
| [SECURITY.md](./SECURITY.md) | Modèle de sécurité, scopes, rotation des secrets |
| [DEPENDENCIES.md](./DEPENDENCIES.md) | Inventaire des dépendances (0 paquet runtime externe) |
| [TESTS.md](./TESTS.md) | Stratégie de test, couverture, commandes |
| [docs/AUDIT-INITIAL.md](./docs/AUDIT-INITIAL.md) | Audit initial : défauts identifiés et mesures avant |
| [docs/AUDIT-2026-12-03.md](./docs/AUDIT-2026-12-03.md) | Audit de vérification : défauts A1–A10, corrections, mesures, limites |
| [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) | Textes de licence MIT / BSD-3 et inventaire des ports |
| [docs/RESEARCH-SIX-REPOS.md](./docs/RESEARCH-SIX-REPOS.md) | Étude comparée de six dépôts de référence |
| [docs/LICENSE-ANALYSIS.md](./docs/LICENSE-ANALYSIS.md) | Licences étudiées et compatibilité (0 dépendance) |
| [docs/TARGET-ARCHITECTURE.md](./docs/TARGET-ARCHITECTURE.md) | Architecture cible et état d'avancement |
| [docs/PLAN-PRIORISE.md](./docs/PLAN-PRIORISE.md) | Plan priorisé et choix écartés |
| [docs/BENCHMARKS.md](./docs/BENCHMARKS.md) | Benchmarks avant/après, robustesse, données réelles, limites |
| [docs/DISCOVERY-PLATFORM.md](./docs/DISCOVERY-PLATFORM.md) | Moteur de découverte : modules, invariants de validation, tests, mesures |
| [docs/DISCOVERY-REPORT.md](./docs/DISCOVERY-REPORT.md) | Rapport final : résultats mesurés, composants rejetés, limites, prochaines étapes |
| [docs/REPO-EVALUATION-MATRIX.md](./docs/REPO-EVALUATION-MATRIX.md) | Matrice d'évaluation des dépôts (licences vérifiées, décisions) |
| [docs/benchmarks/](./docs/benchmarks/) | Rapports JSON des mesures (robustesse, données réelles, volatilité) |
| [docs/MAINTENANCE.md](./docs/MAINTENANCE.md) | Guide de maintenance et d'évolution |
| [docs/LIMITATIONS-ROADMAP.md](./docs/LIMITATIONS-ROADMAP.md) | Limites restantes et feuille de route |
| [docs/adr/013-neutralisation-momentum-non-valide.md](./docs/adr/013-neutralisation-momentum-non-valide.md) | Neutralisation de la couche sectorielle non validée |
| [docs/EVENT-SIMULATION.md](./docs/EVENT-SIMULATION.md) | Simulateur événementiel de recherche : contrat causal, coûts, validation, limites |
| [docs/FORECAST-GOVERNANCE.md](./docs/FORECAST-GOVERNANCE.md) | Registre de prévisions auditable et preuves Obsidian/Discord non fiables |
| [docs/AUDIT-ADDENDUM-2026-12-03.md](./docs/AUDIT-ADDENDUM-2026-12-03.md) | Corrections du harnais, avant/après vérifiable, nouveaux modules |

---

## ⚠️ Avertissement

Méridien est un **outil d'aide à la décision, pas un conseil en investissement**. Ses résultats dépendent de la qualité des données et des hypothèses, et doivent être relus avant toute décision. Le jeu de démonstration contient des données fictives et ne doit jamais servir de base à une décision réelle.
