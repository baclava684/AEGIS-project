# Moteur de découverte — conception, garanties, mesures

Ce document décrit ce qui est réellement implémenté dans
`src/engine/discovery/` (≈ 6 200 lignes de source, 33 tests dédiés ; 322 tests au total avec les suites existantes), les
invariants tenus, et les mesures effectuées. Il ne décrit pas une intention :
chaque garantie listée est couverte par un test ou par le banc
`scripts/benchmark-discovery.js`.

Périmètre : recherche historique, backtest, simulation papier. **Aucun ordre
réel, aucune connexion courtier, aucune exécution live** — il n'existe pas de
code d'ordre dans ce module.

## 1. Carte des modules

| Module | Lignes | Rôle |
| --- | ---: | --- |
| `canonical.js` | 190 | sérialisation canonique, SHA-256, identifiants stables, RNG à graine, rangs moyens, corrélations, quantiles |
| `data.js` | 327 | normalisation des barres, doublons, qualité, empreinte de panel, couverture calendaire, étiquettes forward, disponibilité temporelle |
| `ingest.js` | 166 | CSV/JSON/SQLite vers barres, provenance, erreurs de parsing |
| `features.js` | 828 | registre scellé de 93 variables versionnées, calcul causal, cache LRU, matrices cross-sectionnelles et interactions |
| `featureSelection.js` | 428 | IC par date, Newey-West, FDR, redondance, sélection par stabilité, ACP, importance par permutation |
| `models.js` | 645 | moyenne, ridge, elastic net, logistique, forêt aléatoire (histogrammes), boosting, arbre symbolique |
| `symbolic.js` | 372 | expressions, opérateurs protégés, simplification, programmation génétique Pareto |
| `validation.js` | 281 | split de holdout final, walk-forward purgé/embargoé, contrôle d'intégrité, coffre de holdout |
| `statistics.js` | 338 | HAC Newey-West, BH/BY, PSR, DSR, Sharpe maximal attendu, PBO, White reality check |
| `backtest.js` | 403 | poids cibles, contraintes, exécution décalée, coûts, slippage, impact, scénarios de coûts |
| `search.js` | 496 | espace de recherche versionné, échantillonnage, mutation, successive halving, NSGA-II, recherche aléatoire |
| `store.js` | 429 | SQLite : datasets, features, hypothèses, expériences, événements, runs, checkpoints, artefacts, holdout |
| `evaluator.js` | 571 | plis, sélection sur train uniquement, modèles, prévisions, portefeuille, objectifs, stress de coûts |
| `engine.js` | 942 | orchestration : préparation, génération, recherche, Pareto, validation, holdout, résumé |
| `agents.js` | 129 | agents de recherche : proposition et analyse, sans privilège de validation |
| `synthetic.js` | 62 | panels synthétiques déterministes pour bancs et tests |

## 2. Cycle de vie et compteurs distincts

Chaque candidat suit : `generated → launched → completed | pruned | failed`
puis, pour les finalistes, `independent → validated | rejected`, et enfin
`holdout` (une seule fois). Ces états sont des lignes distinctes dans
`experiments`, pas des compteurs en mémoire.

`engine.summary()` expose séparément :

- `generated_candidates` (candidats distincts générés),
- `experiments_total` et `status_counts` (expériences réellement enregistrées,
  élaguées, échouées, rejetées, terminées),
- `initial_screen_passes` (passes du crible de recherche),
- `independently_validated` (passes de la validation indépendante),
- `holdout_locked` (holdout consommé ou non).

Un test d'intégration vérifie que la somme des statuts égale
`experiments_total`, et qu'un candidat généré n'est jamais compté comme
expérience évaluée. Les échecs ne sont jamais supprimés : `status='failed'`
reste dans l'historique avec son message d'erreur.

## 3. Intégrité des données

- **Doublons** : politique explicite (`last`, `first`, `error`). Comptés et
  rapportés (`quality.duplicate_rows`), jamais supprimés silencieusement.
- **Dates civiles strictes** : `2023-02-29` est rejeté (test dédié).
- **Empreinte** : SHA-256 du panel trié par (symbole, date) et des métadonnées
  — l'ordre d'ingestion ne change pas l'identité du jeu de données.
- **Disponibilité** : `available_at` permet de ne lire que l'information
  publiée à l'instant simulé ; les champs `extra` sont exclus de l'empreinte.
- **Qualité signalée, pas corrigée** : sauts type split et séries figées sont
  rapportés (`split_like_jumps`, `stale_symbols`) sans ajustement inventé.

## 4. Causalité des variables

Le registre standard contient 93 définitions versionnées (`1.0.0`), scellées
après construction. Chaque définition déclare famille, entrées, `lookback`,
paramètres, formule et coût.

Test clé : pour chaque variable d'une sélection (momentum, SMA, volatilité,
RSI, entropie spectrale…), la valeur au temps `t` calculée sur un panel
tronqué à `t` est identique à celle calculée sur le panel complet (tolérance
`1e-12`). C'est un test de non-anticipation, pas une revue de code.

Optimisation mesurée : les fenêtres glissantes sont en O(n) (sommes préfixes,
files monotones) et les séries dérivées (closes, rendements, volumes, termes de
Parkinson) sont mémoïsées par symbole. Équivalence numérique vérifiée contre
les implémentations naïves (écart max < 1e-9, aucun décalage de `null`).

## 5. Protocole de validation (non modifiable par les agents)

1. **Holdout final** : les dernières `fraction` dates (20 % par défaut) sont
   retirées *avant* toute recherche. Aucune ligne de holdout n'entre dans un
   pli de recherche (test d'intégrité sur chaque pli).
2. **Walk-forward purgé et embargoé** : plis chronologiques, purge des
   étiquettes qui chevauchent la frontière train/test, embargo configurable.
   `assertSplitIntegrity` vérifie l'absence de partage, l'absence de futur dans
   le train et le recouvrement d'étiquettes.
3. **Sélection sur train uniquement** : couverture, variance, IC HAC, FDR
   (BH), redondance (corrélation de rang sur le train).
4. **Validation indépendante** : autres plis, autres ressources, mêmes règles.
5. **Correction du nombre d'essais** : le nombre d'essais de recherche déclaré
   (`countSearchTrials`) entre dans le DSR ; FDR BY sur les p-values de
   validation.
6. **PBO** : probabilité de surapprentissage par recombinaison de blocs
   (partitions 4), interprétée `risque_non_dominant` sous 0.5.
7. **White reality check** : bootstrap par blocs sur le meilleur candidat
   contre la distribution des candidats.
8. **Holdout scellé** : `HoldoutVault` réserve l'accès en base ; un échec
   pendant l'évaluation consomme quand même l'accès unique. Un second appel
   lève une erreur.

## 6. Recherche multi-objectif et gestion des ressources

- Espace de recherche **versionné et hashé** (`SearchSpace`), échantillonnage
  reproductible à graine fixée, normalisation stricte (valeurs hors bornes
  refusées).
- **Déduplication** par empreinte canonique du candidat ; une expérience déjà
  existante est reprise (`resumed`) au lieu d'être relancée.
- **Successive halving** : ressources 1 → max, `reductionFactor`, élagage
  tracé (`pruned`) avec le motif.
- **NSGA-II** : tri non dominé + distance de crowding sur les objectifs
  (IC rang, Sharpe portefeuille après coûts, drawdown, turnover, complexité,
  stabilité de signe).
- **Checkpoints** par candidat et par étape (`dataset`, `search`,
  `independent_validation`, `summary`) : une reprise ne réévalue pas ce qui est
  déjà terminé.
- **Artefacts** JSON par expérience, hachés SHA-256 et enregistrés en base.

## 7. Simulation d'exécution

- Poids cibles construits depuis les scores (top-k, long-short, rang,
  proportionnel), avec contraintes de poids max, levier brut, long-only.
- Exécution **décalée** (`executionLag`, 1 séance par défaut) : le poids
  décidé en `t` s'applique en `t+1`.
- Coûts explicites : commission en bp, slippage en bp, impact proportionnel à
  la participation au volume moyen (`advWindow`), plafond de turnover.
- Scénarios de coûts (`costScenarios`) : multiplicateurs 0/1/2/5 pour montrer
  la sensibilité, pas pour choisir le meilleur.

## 8. Agents de recherche

`ResearchAgent` peut proposer des candidats et analyser des résultats. Il ne
peut pas : modifier les règles de validation, certifier une découverte, ni
accéder au holdout. Ces trois opérations lèvent `Privilège refusé` — testé.

## 9. Couverture de tests

33 tests dédiés, ajoutés aux suites existantes (322 tests au total après fusion de `main`, 0 échec) :

| Fichier | Tests | Ce qui est épinglé |
| --- | ---: | --- |
| `tests/40-discovery-data-features.test.js` | 7 | canonicalisation, doublons/dates, étiquettes, couverture, registre scellé, **non-anticipation**, matrice cross-sectionnelle |
| `tests/41-discovery-statistics-validation.test.js` | 8 | HAC, BH/BY, PSR/DSR, PBO, reality check, purge/embargo, holdout à usage unique, modèles |
| `tests/42-discovery-search-symbolic-store.test.js` | 8 | espace/graines, successive halving, NSGA-II, recherche aléatoire, expressions/GP, store (dédup, échecs, checkpoints), permissions d'agent |
| `tests/43-discovery-engine-integration.test.js` | 8 | calibration monde nul/signal, holdout unique, compteurs distincts, lineage, reproductibilité, invariance de permutation, absence de holdout dans les plis, agents |
| `tests/44-discovery-cli.test.js` | 2 | étude CLI de bout en bout, cohérence base/rapport, essai à blanc sans artefact |

## 10. Mesures

Voir `docs/BENCHMARKS.md` §8 et le JSON
`docs/benchmarks/discovery-benchmark-2026-12-03.json`. Les chiffres sont
produits par `npm run benchmark:discovery` sur la machine d'exécution, avec
matériel, graines et durée enregistrés. Ils mesurent des coûts de calcul et un
taux de calibration, pas une performance de marché.

## 11. Limites assumées

- **Échelle** : le débit mesuré (voir §8 des benchmarks) permet des milliers
  d'évaluations par heure sur un panel de quelques dizaines de symboles, pas le
  million d'expériences. Le million reste un objectif conditionné à la
  parallélisation et à la pertinence statistique, pas une revendication.
- **Un seul actif de test réel** : les panels réels importés dépendent des
  données disponibles ; les panels synthétiques ne prouvent rien sur les
  marchés.
- **Modèles** : arbres par histogrammes (bins quantiles) au lieu de splits
  exacts ; ridge sans validation croisée interne des hyperparamètres.
- **Coûts** : modèles paramétriques simple (commission + slippage + impact),
  pas de carnet d'ordres ni de latence.
- **PBO/reality check** : dépendants du nombre de candidats et de la longueur
  des séries ; sous 8 dates alignées ils sont désactivés plutôt que simulés.
- **Pas de comparaison croisée** avec Qlib/vectorbt/tsfresh : impossible sans
  exécuter Python, hors du périmètre du runtime.

## 12. Relation avec le laboratoire `src/engine/research/`

La fusion de `main` a apporté un **laboratoire de recherche** distinct
(`src/engine/research/`, migration `007_quantitative_research`, API et job
autonome opt-in). Les deux couches partagent des intentions mais pas le même
contrat :

| Aspect | `engine/research/` (main) | `engine/discovery/` (cette branche) |
| --- | --- | --- |
| usage | service HTTP + job planifié, 250 candidats/appel, 4 lancements/h | CLI et module, campagnes longues hors requête |
| variables | catalogue OHLCV + DSL d'expressions fermé | 93 définitions versionnées, test de troncature systématique |
| recherche | random, TPE discret, mutations, successive halving | + NSGA-II, GP symbolique Pareto |
| validation | walk-forward, test verrouillé, FDR BY, DSR, PBO | + coffre de holdout à usage unique, reality check, purge/embargo vérifiés pli par pli |
| exécution | rendements de facteur, coûts de rotation | portefeuille complet : poids contraints, lag, slippage, impact, turnover |
| persistance | tables 007 + registre des essais | base de recherche séparée, artefacts SHA-256, checkpoints |

**C'est une duplication à traiter, pas un acquis.** Deux moteurs qui
implémentent FDR/DSR/PBO séparément peuvent diverger. Décision immédiate :
aucun des deux n'est supprimé sans mesure ; la consolidation est inscrite
comme tâche P4-12 dans `docs/PLAN-PRIORISE.md`. Piste privilégiée : faire de
`discovery/` le noyau statistique (features causales, holdout, coûts) et de
`research/` la façade applicative (API, scheduler, registre SQLite applicatif),
en supprimant les implémentations redondantes après tests de non-régression.
