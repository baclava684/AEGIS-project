# Intelligence open source — Méridien (opération du 15–16 décembre 2026)

Point d'entrée des livrables du cahier « OPEN-SOURCE CODE INTELLIGENCE ». Les documents existants du dépôt sont
réutilisés plutôt que dupliqués ; le tableau du §6 indique où se trouve chaque livrable demandé.

## 1. Ce que le dépôt impose (audit de départ)

- **Pile réelle** : Node.js ≥ 22, ES modules, serveur `node:http`, SQLite `node:sqlite`, SPA sans framework ni build
  (`src/web/appHtml.js`, `src/web/appClient.js`), **zéro dépendance runtime** (`DEPENDENCIES.md`), ESLint seul en
  développement, tests `node:test`. Pas de React, pas de Python dans le runtime, pas de PostgreSQL.
- Conséquence : la plupart des 318 entrées du cahier (React/Next, design systems React, frameworks Python, bases
  distribuées, orchestrateurs, Kubernetes…) ne peuvent pas être intégrées **sans changer d'architecture**. Elles sont
  classées D (métadonnées vérifiées, code non lu) ou E (licence), pas présentées comme évaluées en profondeur.
- La réutilisation de valeur passe donc par quatre voies, toutes utilisées ici :
  1. **outils exécutés hors runtime** (sécurité, navigateur, accessibilité) ;
  2. **implémentations de référence** pour des tests différentiels (valeurs figées dans des fixtures) ;
  3. **réimplémentation de patrons** lus dans le code source, attribuée dans la documentation, sans code copié ;
  4. **paquet amont** uniquement si une décision produit le justifie (aucun ajout runtime dans cette opération).

## 2. Méthode et limites (honnêtes)

- **Registre** : `docs/oss/registry.json`, produit par `npm run oss:registry` (`scripts/oss-registry-refresh.js`).
  Uniquement avec git (l'API GitHub est fermée dans l'environnement) : existence, branche par défaut, dernier commit
  et sa date, tags de version, fichiers de licence lus et classés par `scripts/oss-licence.js` (tests 79). Les champs
  d'évaluation saisis à la main ne sont jamais écrasés par un rafraîchissement. Un dépôt n'est jamais « validé une fois
  pour toutes » : relancer le rafraîchissement avant toute intégration.
- **Ce qui n'est pas dans le registre** : étoiles, issues ouvertes, avis de sécurité GitHub, cadence de releases
  GitHub (API indisponible). La « maintenance » se lit sur la date du dernier commit et les tags.
- **Inspection du code** : 7 dépôts lus au niveau des fichiers et symboles, 5 outils exécutés sur Méridien, 3 paquets
  mesurés, plus 8 dépôts étudiés le 2026-12-03 (`docs/REPO-EVALUATION-MATRIX.md`). Les 264 entrées de catégorie D
  n'ont **pas** été inspectées au-delà des métadonnées.
- Trois agents d'inspection parallèles ont été lancés puis interrompus par la limite d'usage avant tout résultat ;
  les inspections ont été faites directement ensuite.
- Faute de frappe du cahier : `openbq-org/OpenBB` (n° 1) ; même commit HEAD que `OpenBB-finance/OpenBB` le 15/12,
  seule l'URL officielle est référencée.

## 3. Intégrations réalisées (toutes testées)

| Priorité | Intégration | Source open source | Mode | Commit |
| --- | --- | --- | --- | --- |
| P0 | Analyse de secrets de l'historique : **clé FMP exposée** (à révoquer), contrôle `check:secrets` sans dépendance dans `verify:all`, job CI gitleaks à binaire vérifié | gitleaks (MIT) | outil | `b0ce9f7` |
| P0 | Vulnérabilités des dépendances : 0 (base OSV hors ligne) | osv-scanner (Apache-2.0), npm audit | outil | `b0ce9f7` |
| P0 | Corrections issues de Semgrep : étiquette AES-GCM tronquée acceptée, analyse Discord quadratique (16,7 s), recherche de prototype ; durcissement du repli i18n | Semgrep (LGPL), règles publiques | outil | `b0ce9f7` |
| P1 | Sessions web enregistrées côté serveur, liste des appareils, révocation ciblée et « autres appareils » ; scénario multi-PC Chromium 7/7 | Better Auth (MIT) — patron | réimplémentation | `a766e30` |
| P2 | Formulaire 4 : sens A/D, titre, délai, détention indirecte, dérivés, notes de bas de page avec champs annotés | edgartools (MIT) — comparaison | réimplémentation | `d9fb106` |
| P2 | Élus : titulaire (élu/conjoint/conjoint commun/à charge, V7 §5.2) et fourchette imprimée | market-trackers (MIT), Quantgress (MIT) | réimplémentation | `3e5ddeb` |
| P3 | Test différentiel des métriques (5 identiques à 1e-9, 2 conventions documentées) ; écart HRP mesuré | quantstats (Apache-2.0), PyPortfolioOpt (MIT) | référence | `e3eb4ab` |

Aucun fichier de code tiers n'a été copié dans le dépôt ; aucune dépendance runtime ajoutée.

## 4. Audit de licences (résumé)

Familles détectées sur 305 dépôts atteignables : 247 permissives, 13 copyleft faible (LGPL/MPL/EPL), 8 copyleft fort
(GPL, CC-BY-SA), 13 copyleft réseau (AGPL), 9 source disponible ou restreinte, 15 non reconnues automatiquement
(détail par dépôt : `docs/oss/CATALOGUE.md`). Points d'attention pour une éventuelle intégration :

- **Interdits pour la copie de code** : AGPL (Grafana, Loki, Tempo, k6, MinIO, Zitadel, Renovate, Unleash, Netdata,
  AppFlowy, PyMuPDF, signalbot…), GPL, Commons Clause (vectorbt), SSPL (Redis — tri-licence à relire), BUSL
  (Terraform, Outline ; composants Meilisearch), Elastic-2.0 (Airbyte), FSL (Sentry), Sustainable Use (n8n),
  licence commerciale (Highcharts), licence « standard » propre (GSAP).
- **Utilisables comme outils séparés** (non distribués avec Méridien) : Semgrep (moteur LGPL ; règles sous licence
  propre à relire avant automatisation), axe-core (MPL-2.0), k6 (AGPL) en exécution externe.
- **Non reconnues automatiquement, à relire à la main avant tout usage** : PostgreSQL, SQLite (domaine public),
  CockroachDB, Dragonfly, Redpanda, tldraw, Liveblocks, date-fns, FormatJS, Replicache (aucun fichier de licence
  racine), GlitchTip, mplfinance, GraphQL spec (OWFa), ECMA-402.
- Aucune question juridique n'est tranchée ici : toute réutilisation hors licence permissive passe par une revue.

## 5. Recommandations classées (prochaines intégrations)

1. **fast-check** (MIT, devDependency) : tests par propriétés des parseurs (Form 4, fourchettes, Discord), de la
   consolidation des dividendes et des statistiques. À justifier dans `DEPENDENCIES.md`.
2. **Couche fournisseurs** : modèles normalisés par type de donnée validés à la frontière (patron OpenBB `Fetcher` /
   standard models), avec confiance par méthode d'extraction (patron market-trackers `provenance.ts`).
3. **Cohérence des métriques** : décider (ADR) d'une définition unique de Sharpe/Sortino entre découverte, backtest et
   simulation (`docs/oss/QUANT-REFERENCE-COMPARISON.md`).
4. **Graphiques** : lightweight-charts ou uPlot seulement si un besoin produit (chandeliers, très longues séries)
   apparaît — décision de goût et de budget.
5. **Rejetés pour l'architecture actuelle** : CRDT (Yjs, Automerge), bus d'événements (Kafka, NATS), bases
   distribuées, orchestrateurs (Kestra, Dagster, Airflow, Temporal), identité externe (Keycloak, Zitadel) — aucun
   besoin mesuré pour un service auto-hébergé mono-instance ; à réévaluer si le déploiement change.

## 6. Correspondance avec les livrables demandés

| Livrable demandé | Emplacement |
| --- | --- |
| OPEN_SOURCE_DISCOVERY, OPEN_SOURCE_REPOSITORY_CATALOG, REPOSITORY_COMPARISON_MATRIX | `docs/oss/CATALOGUE.md` (+ `docs/REPO-EVALUATION-MATRIX.md`, `docs/RESEARCH-SIX-REPOS.md`) |
| REPOSITORY_TECHNICAL_AUDIT, REPOSITORY_SOURCE_CODE_MAP | `docs/oss/CATALOGUE.md` §« Décisions manuelles » (chemins et symboles) ; `docs/INSIDER.md`, `docs/POLITICAL-DISCLOSURES.md`, `docs/oss/QUANT-REFERENCE-COMPARISON.md` |
| REPOSITORY_COMPATIBILITY_MATRIX | §1 ci-dessus + colonne « Motif » du catalogue |
| REPOSITORY_LICENCE_AUDIT | §4 ci-dessus + `docs/LICENSE-ANALYSIS.md` |
| THIRD_PARTY_ATTRIBUTIONS | `THIRD_PARTY_NOTICES.md` (code porté) ; patrons et références consultés : §3 ci-dessus |
| CODE_REUSE_ARCHITECTURE, INTEGRATION_ARCHITECTURE | §1 et §3 ci-dessus ; `ARCHITECTURE.md` |
| DATA_PROVIDER_ARCHITECTURE | `docs/PROVIDER-REGISTRY.md` (SEC EDGAR, AMF/Info-financière, Alpha Vantage, Finnhub, Twelve Data et autres), `docs/DATA-INTEGRATIONS.md` |
| AI_AGENT_ARCHITECTURE | `docs/ASSISTANT.md`, `MCP.md` |
| QUANT_RESEARCH_ARCHITECTURE | `docs/QUANTITATIVE-RESEARCH.md`, `docs/DISCOVERY-PLATFORM.md`, `docs/oss/QUANT-REFERENCE-COMPARISON.md` |
| SECURITY_ARCHITECTURE | `SECURITY.md`, `docs/oss/SECURITY-SCAN.md`, `docs/PERMISSIONS.md` |
| INTEGRATION_BACKLOG, NEXT_ACTIONS | §5 ci-dessus, `TASK_BACKLOG.md`, `NEXT_ACTIONS.md` |
| INTEGRATION_LOG, EXECUTION_LOG | §3 ci-dessus, `EXECUTION_LOG.md` |
| DEPENDENCY_CHANGELOG | `DEPENDENCIES.md` (aucune dépendance runtime ajoutée ; outils hors dépôt listés) |
| TESTING_REPORT, PERFORMANCE_REPORT | `docs/op/REPORT-2026-12-15.md`, `docs/verification/multi-pc-2026-12-15.json`, `docs/experiments/` |
| REMAINING_TECHNICAL_DEBT, IMPLEMENTATION_STATUS, TASK_BACKLOG | `IMPLEMENTATION_STATUS.md`, `TASK_BACKLOG.md` |
