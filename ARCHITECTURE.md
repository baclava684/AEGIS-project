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
[3] ANALYSIS ─────────► 7 couches configurées ; couche secteur neutralisée (ADR-013)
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
| Connecteurs live (opt-in) | `src/ingestion/live.js` | Cours CSV/JSON, RSS/Atom et flux JSON déclarés. Parseurs testés sur fixtures ; les fournisseurs actuels ne fournissent pas d'attestation de clôture. Aucun contournement de paywall ou d'authentification. |
| Synchronisation Discord | `src/engine/discordSync.js` | Deux accès légitimes seulement : export JSON autorisé (idempotent par `source_message_id`) et bot officiel (curseur `last_message_id` par canal) ; résolution automatique des signaux échus. |
| Moteur analytique | `src/engine/pipeline.js`, `validator.js` | Pipeline en 5 étages idempotents avec `correlation_id`. Bloque toute recommandation sans `review_date`, `invalidation_level`, `forecast_id` ou < 3 arguments étiquetés. |
| Diagnostics descriptifs | `src/engine/diagnostics.js` | Six diagnostics (volume anormal, rendement extrême, contradiction entre couches, divergence prix/fondamentaux, tendance des résultats, sous-valorisation) strictement descriptifs (ADR-010) : exposés dans les artefacts, l'épistémique et `model_json.diagnostic_flags`, jamais dans le score composite. `applicable: false` au lieu d'une conclusion sans donnée. |
| Prévision & calibration | `src/engine/forecasting.js`, `calibration.js`, `statistics.js` | Distribution de Student-t sur rendements logarithmiques, volatilité EWMA/long terme/MAD, incertitude de paramètre, calibration de Platt et d'intervalle conditionnée au régime, sans fuite temporelle. Détail : [docs/ALGORITHM.md](./docs/ALGORITHM.md). |
| Allocation | `src/engine/portfolio.js` | Covariance rétrécie sur dates communes, HRP, inclinaison par score, plafonds position/secteur par projections alternées, contributions au risque. |
| Observatoire Discord | `src/engine/discord.js` | Extraction, rejet des messages sans prix de référence, shrinkage bayésien (α = 20, jamais fiable avant `n >= 20`), plafonnement à 40 % de la couche 7. |
| Apprentissage | `src/engine/learning.js`, `marketQuotes.js` | Résolution automatique sur clôture attestée ; calcul, leçon et recalibration uniquement pour les résultats admissibles. Transaction SQLite et outbox pour la note de leçon ; recalibration bornée si `n >= 30` dans le régime. |
| Stratégies | `src/engine/strategies.js`, `backtest.js`, `portfolio.js` | Classement multifactoriel robuste, sélection diversifiée par secteur et corrélation, allocation HRP contrainte, reconstitution rétrospective des cours attestés avec rééquilibrage et coûts optionnels, provenance, données manquantes et biais explicités ; les contraintes de risque ne sont pas garanties. |
| Bibliothèque quantitative | `src/engine/quant/*` (10 modules) | Mesures de risque, économétrie, performance, crédit, modèles factoriels, taux, backtest VaR, validation croisée purgée, options. Ports de Vibe-Trading (MIT) et tables de MacKinnon (statsmodels, BSD-3) — voir [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md). `risk.js` et `varbacktest.js` sont consommés en production par `riskModel.js` ; les autres modules sont utilisés par les scripts de validation. |
| Modèle de risque | `src/engine/riskModel.js` | Validation **hors échantillon** de la VaR : à chaque date, VaR historique glissante (250 j, 95 %) estimée sur le passé seul, puis Kupiec, Christoffersen, couverture conditionnelle et zone supervisée. Exposée dans `methodology.risk_metrics.var_model_validation` ; `null` explicite si l'échantillon est insuffisant. |
| Moteur de validation | `src/engine/validation/*` | Mesures de qualité de prévision, inférence **par blocs de dates contiguës** (bootstrap, permutation appariée, nombre effectif d'observations), trois familles de DGP déterministes, banc d'évaluation sans fuite temporelle, parseur de données réelles. Utilisé par `scripts/benchmark-robustness.js`, `benchmark-real-data.js`, `experiment-volatility.js`. |
| Laboratoire de recherche | `src/engine/research/*`, migration 007 | Features OHLCV documentées, alignement transversal et d'événements, expressions symboliques fermées, recherche bornée successive-halving, FDR/DSR/PBO, walk-forward avec holdout, registre durable et API admin. Promotion interdite par conception. Job hebdomadaire `research_discovery` opt-in (`ENABLE_RESEARCH_AUTORUN=false` par défaut) ; pas de calcul distribué ni de réseaux profonds. Voir [docs/QUANTITATIVE-RESEARCH.md](./docs/QUANTITATIVE-RESEARCH.md). |
| Rapport hebdo | `src/engine/weeklyReport.js` | Semaine courante uniquement, 9 sections et au moins 1 200 mots ; validateur anti-banalité et signalement des données insuffisantes. |
| Scheduler | `src/scheduler/scheduler.js`, `calendar.js` | 15 jobs de base à cadences calendaires dans `TIMEZONE`, verrous SQLite, backoff et reprise sous hypothèse d'un scheduler unique ; le job `research_discovery` est ajouté uniquement si `ENABLE_RESEARCH_AUTORUN=true`. Un timeout ne tue pas le handler : aucun retry concurrent et verrou renouvelé jusqu'à sa fin effective. |
| Sécurité & IA | `src/security/auth.js`, `src/mcp/*` | Clés API scoppées (`read:data`, `read:vault`, `write:vault`, `write:analyses`, `admin:jobs`), sessions cookie signées, anti-CSRF, rate-limit, journal `audit_log`, outils MCP. |
| API HTTP | `src/server.js` | En-têtes de sécurité, CSP à nonce, pagination stricte, authentification des écritures, workflow d'administration, journal, 404 réels. |
| Terminal web | `src/web/appHtml.js`, `src/web/appClient.js` | Shell HTML + client SPA sans dépendance : navigation, rendu des pages, console d'administration, session cookie. |

## 3. Moteur prévisionnel et allocation

Le détail mathématique, les garde-fous et le benchmark reproductible sont dans
[docs/ALGORITHM.md](./docs/ALGORITHM.md). En résumé :

- **Forecast** : Student-t à queues épaisses (degrés de liberté estimés puis
  augmentés avec l'horizon), volatilité EWMA + long terme + MAD, traîne de
  volatilité, incertitude de paramètre, correction d'intervalle empirique bornée.
- **Calibration** : uniquement sur résultats attestés et déjà résolus ; Platt
  régularisé, demi-vie 240 jours, pondération par similarité de régime,
  asymétrie de prudence (on élargit plus volontiers qu'on ne resserre).
- **Allocation** : HRP sur covariance rétrécie et dates communes, inclinaison
  par score, contraintes de position/secteur par projections alternées avec
  résidus mesurés.
- **Apprentissage** : recalibration des couches bloquée sous `n = 30`, bornée à
  ±0,03, normalisée exactement à 1 ; scorecard enrichie (Brier, log-loss,
  compétence, ECE, Pinball, interval score, performance par couche).
- **Validation** : les mesures de couverture, d'intervalle score et de pinball
  sont confrontées à des **blocs de dates contiguës** (horizons qui se
  recouvrent, facteur marché commun) et non à des observations isolées. Le
  générateur de `validation/synthetic.js` est identique bit à bit à celui de
  `scripts/benchmark-algorithm.js` ; le banc réel (`scripts/benchmark-real-data.js`)
  utilise des horizons non chevauchants. Résultats : [docs/BENCHMARKS.md](./docs/BENCHMARKS.md) §7.

## 4. Choix structurants et justifications

- **Node.js ≥ 22.16 natif (`node:sqlite`, `node:http`, `node:test`)** : zéro paquet runtime externe ; `node:sqlite` peut émettre un avertissement expérimental selon la version de Node.
- **Vérité duale contrôlée (ADR-001)** : SQLite garantit l'atomicité des prix et des verrous ; Obsidian garantit la pérennité humaine, la lisibilité et le graphe de liens.
- **Double livrable front (arbitrage A1)** : `meridien.html` reste 100 % autonome hors ligne (zéro build, zéro CDN) et bascule sur l'API réelle quand il est servi par le moteur ; `src/web/appClient.js` consomme `/api/v1/*` via URLs relatives.
- **Authentification par défaut (ADR-007)** : lectures publiques, écritures protégées par clé scoppée ou session cookie ; le mode démonstration est une option explicite (`REQUIRE_AUTH_FOR_WRITES=false`), jamais un défaut.
- **Connecteurs réseau opt-in (ADR-008)** : `ENABLE_LIVE_FETCH=false` par défaut ; les flux sous licence sont déclarés dans `.env` et l'absence de configuration produit une erreur explicite, jamais une donnée inventée.
- **Moteur LLM opt-in** : `ENABLE_LLM=false` par défaut (2026-12-03). Les fournisseurs sans clé transmettaient le ticker, les titres de dépêches et les faits à des tiers non authentifiés, et le tilt de score rendait la prévision non reproductible sans gain mesuré. L'activation est une décision explicite de l'opérateur.

## 5. Authentification des écritures

```
Client API ── Authorization: Bearer <clé> ──► verifyApiKey (SHA-256) ──► scopes ──► écriture + audit_log
Navigateur ── POST /api/v1/auth/login ─────► cookie mrd_session (HttpOnly, SameSite=Strict)
                 └─ écriture : en-tête X-Requested-With: meridien-spa exigé (anti-CSRF)
                 └─ la clé reste révoquable : une session liée à une clé révoquée est refusée
```

## 6. Intégrité des résultats et provenance

- `quotes_daily.close_verified_at` et `close_verification` matérialisent une **attestation déclarée**, pas une preuve cryptographique. Les adaptateurs live intégrés n'en produisent pas ; l'import explicite accepte une preuve fournie par un opérateur ou fournisseur autorisé et la rejette si elle est invalide ou future.
- La résolution automatique demande la date de séance exacte, une clôture attestée au moins une heure après la clôture normale locale et une prévision publiée avant le début de cette date de séance. Places reconnues : `.PA`, `.AS`, `.DE`, `.MI`, `.L` ; autres places non résolues automatiquement. Le week-end reporte au lundi, **sans calendrier complet des jours fériés ou séances écourtées** : une échéance fériée reste généralement en attente et la preuve comme le calendrier exigent une revue humaine.
- Le prix manuel API/MCP ne comporte aucune attestation : sa résolution est conservée mais exclue de la calibration et ne déclenche pas de leçon automatique. Le Brier Discord reste `null` car la confiance d'extraction n'est pas une probabilité de succès. Les métriques des résultats seed, legacy incertains ou non attestés sont exclues/masquées.
- Le pipeline écrit prévision et recommandation dans une transaction SQLite, puis synchronise le vault. Lors de la résolution, prévision, recommandation, leçon et entrée de file de la leçon sont atomiques en SQLite ; l'écriture vault intervient après commit avec rejeu ciblé. Il n'y a pas de transaction distribuée SQLite/vault ; une file non vide dégrade la santé.
- La reconstitution des stratégies applique l'allocation choisie aujourd'hui aux cours historiques : **biais d'anticipation**, sans validation prédictive indépendante. Sans données adéquates les métriques sont `null` ; les dividendes, frais, impôts, change, taux sans risque et indice ne sont pas modélisés. Le classement n'applique pas de pénalité de volatilité quand elle manque et ne garantit donc pas le risque demandé.

## 7. Exploitation et limites de stockage

- Les migrations 003/004 ajoutent et réparent les colonnes de provenance ; 005 ajoute `forecasts.model_json` (version et diagnostics du modèle au moment de l'émission, `{}` pour l'historique). `004.down` conserve volontairement les corrections de provenance et ne recrée pas les anciens Brier Discord ; sauvegarder avant migration et ne pas promettre une restauration logique parfaite par `down`. Les archives anciennes n'ayant pas conservé leurs sources ne peuvent pas toutes être identifiées automatiquement : audit humain nécessaire avant production.
- En filesystem, les écritures sont remplacées atomiquement et le verrou local est acquis de manière atomique. Les chemins et symlinks existants sont contrôlés, mais les contrôles puis opérations ne sont pas immunisés contre les courses TOCTOU : le vault et ses parents doivent être inscriptibles uniquement par des acteurs de confiance. Le verrou ne coordonne pas un éditeur externe qui l'ignore : une édition simultanée peut être écrasée entre lecture et remplacement. Suspendre les éditions humaines pendant la synchronisation et conserver des sauvegardes.
- En REST Obsidian, le verrou est consulté puis écrit sans primitive atomique interprocessus : **un seul écrivain/scheduler** et arrêt complet avant intervention. Le snapshot distant n'est pas implémenté.
- `vault_backup` réalise séparément un snapshot SQLite vérifié, un commit Git et un snapshot filesystem du vault. Ces opérations ne sont pas atomiques entre elles ; il faut arrêter les écritures pour obtenir un point de restauration cohérent et sauvegarder le vault distant par un moyen externe.
- `/health` peut être `degraded` pour source, intégrité vault, file d'attente, provenance historique incertaine ou job en échec ; en production, un scheduler arrêté le dégrade aussi. Le statut `ok` n'atteste ni les données financières ni les sauvegardes ni la sécurité du déploiement.

## 8. Moteur de découverte (`src/engine/discovery/`)

Couche séparée de l'application HTTP, sans dépendance externe : ingestion et
contrôle qualité, registre scellé de 93 variables causales, criblage
statistique (IC par date, Newey-West, FDR), modèles (ridge, elastic net,
forêts/boosting par histogrammes, GP symbolique), recherche multi-objectif
(successive halving, NSGA-II), simulation d'exécution avec coûts, validation
indépendante (walk-forward purgé/embargoé, PSR/DSR, PBO, reality check) et
holdout final à usage unique.

Invariants :

- aucune ligne de holdout n'entre dans un pli de recherche ou de validation
  (vérifié pli par pli avant toute évaluation) ;
- la recherche, la validation indépendante et le holdout occupent des fenêtres
  chronologiques disjointes ; les cibles et la purge incluent le lag
  d'exécution ;
- un candidat ne peut pas certifier sa propre découverte : la validation est
  une étape distincte, les agents n'ont que proposition et analyse ;
- le DSR de validation reçoit le nombre d'essais et la dispersion des Sharpes
  de toute la recherche, pas seulement ceux du finaliste ;
- les échecs, élagages et rejets restent dans la base de recherche ;
- génération, lancement, achèvement, crible initial et validation
  indépendante sont comptés séparément.

Documentation : `docs/DISCOVERY-PLATFORM.md` (conception et mesures),
`docs/DISCOVERY-REPORT.md` (résultats et limites), CLI `npm run discover`.
