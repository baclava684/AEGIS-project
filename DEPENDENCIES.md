# DEPENDENCIES.md — Inventaire et justifications

**Budget contractuel (§11.2)** : ≤ 25 paquets runtime externes.
**État réel** : **0 paquet runtime externe** (`dependencies: {}`) ; deux dépendances de développement (`eslint`, `globals`) pour les règles statiques ciblées. `package-lock.json` épingle l'arbre de développement.

**Bibliothèque navigateur vendorisée (1)** : TradingView Lightweight Charts™ 5.4.0 (Apache-2.0), copiée dans
`vendor/lightweight-charts/` depuis le paquet npm officiel (intégrité `sha512` du tarball consignée dans
`manifest.json`). Ce n'est pas un paquet npm runtime : aucune entrée `dependencies`, aucun CDN.

| Bibliothèque | Rôle | Justification | Garde-fous |
|---|---|---|---|
| `lightweight-charts` 5.4.0 (200 Ko, zéro dépendance, `fancy-canvas` inclus dans le bundle autonome) | Graphique chandeliers/volume/moyennes/éventail de prévision de la fiche société | Un moteur canvas performant (zoom, défilement, réticule, échelles) sur 10 ans de séances dépasse ce que le SVG artisanal peut offrir ; ECharts (~1 Mo) et Plotly (~3,5 Mo) écartés pour leur poids, visx pour sa dépendance React. | Servie en même origine sous une URL versionnée ; SHA-256 vérifié par le serveur avant envoi (503 sinon) ; chargée à la demande sur la seule fiche société ; repli SVG si indisponible ; avis NOTICE et lien d'attribution TradingView affichés sur le graphique (exigence de licence). |


## Modules natifs Node.js 22 utilisés

| Module natif | Rôle | Alternative tierce écartée et pourquoi |
|---|---|---|
| `node:sqlite` (`DatabaseSync`) | Stockage SQLite transactionnel (WAL, migrations, verrous distribués) | `better-sqlite3` / `prisma` — compilation native C++ fragile, surface supply-chain inutile. |
| `node:http` | Serveur HTTP, API REST, `/health`, en-têtes de sécurité | `express` / `fastify` — surcouche superflue pour ~20 routes typées. |
| `node:crypto` | SHA-256 (hashes vault & clés API), HMAC-SHA256 (sessions), nonces CSP | `bcryptjs` / `jsonwebtoken` — inutile pour des clés aléatoires 192 bits. |
| `node:test` + `node:assert` | Tests unitaires, d'intégration et de résilience | `jest` / `vitest` — 200+ sous-dépendances pour le même résultat. |
| `node:fs` / `node:child_process` | Accès direct vault Obsidian (Mode 1) + commits Git locaux (sur accord : `git_backup`) | — |
| `fetch` (runtime) | Connecteurs live et synchronisation bot Discord, uniquement si activés | `axios` / `undici` — `fetch` est natif et suffisant. |
| SVG + CSS + JS vanilla | Dataviz et interface sans CDN (repli du graphique interactif) | `chart.js` / `d3` / `gsap` — dépendances non justifiées au regard du budget. |
| Tableaux typés JS + `node:crypto` | Calcul vectorisé léger, features, AST symbolique et hachage de dataset | NumPy/Pandas introduiraient une seconde pile runtime pour des séries actuellement limitées. |

## Outil de développement

| Paquet | Rôle | Limite |
|---|---|---|
| `eslint` + `globals` (`devDependencies`) | Variables inutilisées, identifiants non définis et règles statiques ciblées via `npm run check:lint` ; versions verrouillées par `package-lock.json` | Aucun lint de style complet ni vérification de types. Non requis pour lancer le service. |

**Police vendorisée** : IBM Plex (SIL OFL 1.1), 6 fichiers WOFF2 dans `vendor/ibm-plex/`, tirés des paquets npm `@fontsource`.
Les empreintes sont dans `manifest.json`, contrôlées avant envoi. Aucun CDN.

**Application de bureau (`desktop/`, paquet séparé)** : Electron 45 (MIT, fenêtre et Node embarqué), electron-builder 26 (MIT, installeurs) et
playwright-core (Apache-2.0, tests). Le serveur et l'interface n'en dépendent pas. `overrides` impose des versions corrigées de `tar`, `plist`,
`semver` et `minimatch` : `npm audit` ne signale rien. Raisons dans l'ADR-023, comparatif des animations dans `docs/DESKTOP.md`.

**AEGIS (2026-12-22)** : aucun paquet ajouté. Comparatif de 8 projets : `docs/oss/COMPARATIF-AEGIS-2026-12-22.md`.

## Évaluation des frameworks de recherche (décision 2026-12-03)

| Technologie | Usage possible | Décision actuelle |
|---|---|---|
| Ray / Dask | Exécution parallèle/distribuée d'expériences | **Différé** : le corpus et les budgets de recherche actuels ne justifient pas un cluster ; l'API borne le travail. L'interface d'expérimentation doit rester séparable avant une adoption future. |
| Polars | Transformations de grands panneaux, expressions columnar | **Différé** : aucun benchmark sur un univers historique sans biais ; le volume du service actuel est modeste. À réévaluer si la préparation devient le coût dominant. |
| DuckDB | Analytique locale columnar/Parquet | **Différé** : SQLite reste le registre transactionnel ; un moteur analytique peut être évalué si les datasets externes versionnés grossissent. |
| PyTorch / JAX | Représentation auto-supervisée, réseaux temporels, accélération GPU | **Non intégrés** : aucune preuve que la profondeur est justifiée par la quantité de données indépendantes. Pas de modèle Transformer/TCN/RNN entraîné ou de performance revendiquée. |
| LightGBM / CatBoost, bibliothèques GBDT | Baseline non linéaire tabulaire | **Non intégrées** : source de dépendance runtime et/ou de distribution non disponible dans le socle ; il faut d'abord une validation point-in-time multi-actifs et un benchmark OOS. |

Les helpers locaux couvrent une grille lazy, random search, un TPE-like discret, mutations évolutionnaires, successive halving, correction FDR, DSR et PBO. Ce sont des primitives expérimentales testées par le dépôt, pas l'équivalent complet d'Optuna, Hyperband, Ray Tune ou d'un stack de recherche industriel.

Le point de référence reproductible `npm run benchmark:quant-research` exécute features + validation sur 10 000 barres synthétiques et 128 candidats en 2 237 ms dans le sandbox (hors génération, DB et attestation). Il justifie le maintien du moteur local borné pour ce profil précis ; il ne permet pas de conclure sur un univers multi-actifs réel. Aucun framework externe n'a été comparé ou intégré.

## Validation navigateur V8 optionnelle (2026-12-14)

`playwright-core`, `@sparticuz/chromium`, `axe-core` et Swagger Parser ont été utilisés
**hors du dépôt**, dans des répertoires temporaires, pour vérifier respectivement le
navigateur/accessibilité et OpenAPI. Ils ne sont ni des dépendances runtime ni des
paquets installés par `npm ci` ici. Versions navigateur/axe dans
`docs/verification/v8-browser.json`, procédure dans `docs/V8-VERIFICATION.md`.
La commande facultative `npm run check:browser` exige une installation externe et
une instance de test isolée ; elle ne fait pas partie de `verify:all` standard.

## Outils open source utilisés hors dépôt (2026-12-15/16)

Aucune dépendance runtime ni de développement ajoutée. Utilisés dans des répertoires temporaires, binaires à somme
SHA-256 vérifiée : gitleaks 8.30.1 (MIT, aussi téléchargé par le job CI `secrets`), osv-scanner 2.7.1 (Apache-2.0),
Semgrep 1.189.0 (LGPL, venv), quantstats 0.0.86 et PyPortfolioOpt 1.6.0 (venv, valeurs de référence figées dans
`tests/fixtures/quantstats-reference.json` via `scripts/reference/quantstats_reference.py`). Détail :
`docs/oss/README.md`, `docs/oss/SECURITY-SCAN.md`, `docs/oss/QUANT-REFERENCE-COMPARISON.md`.
