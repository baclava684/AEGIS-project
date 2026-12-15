# Rapport final — moteur de découverte quantitative

Date : 2026-12-03. Branche : `arena/5e79fa4c-meridian-project`.
Périmètre : recherche historique, backtest, simulation papier. **Aucun ordre
réel n'a été passé, aucun compte de courtage n'a été connecté**, et le module
ne contient aucun code d'exécution d'ordre.

Ce rapport ne dit que ce qui a été exécuté. Les chiffres renvoient à
`docs/BENCHMARKS.md` §8 et à
`docs/benchmarks/discovery-benchmark-2026-12-03.json` (empreinte
`42a61e1795daa903`).

## 1. Ce qui a été livré

| Livrable | Emplacement | État |
| --- | --- | --- |
| Moteur de découverte (16 modules, 6 796 lignes) | `src/engine/discovery/` | implémenté, testé |
| CLI d'étude reproductible | `scripts/discover.js` (`npm run discover`) | exécutée de bout en bout |
| Banc de mesure | `scripts/benchmark-discovery.js` (`npm run benchmark:discovery`) | exécuté, résultats JSON |
| Tests dédiés | `tests/40…44-discovery-*.test.js` (38 tests ; **327 tests au total, 0 échec**) | passants |
| Matrice d'évaluation des dépôts | `docs/REPO-EVALUATION-MATRIX.md` | licences vérifiées le 2026-12-03 via l'API GitHub |
| Conception et garanties | `docs/DISCOVERY-PLATFORM.md` | à jour |
| Mesures | `docs/BENCHMARKS.md` §8 | chiffres réels |

Chaîne complète vérifiée par la CLI et les tests : ingestion → qualité →
matrice de variables → recherche (successive halving) → front de Pareto →
validation indépendante → holdout unique, avec persistance SQLite et artefacts
hachés.

## 2. Résultats mesurés

### 2.1 Performance (2 cœurs, données synthétiques)

| Mesure | Avant | Après |
| --- | ---: | ---: |
| 93 variables sur 8 000 barres | 15 414,7 ms | **136,0 ms** (×113,3) |
| Forêt aléatoire 20 arbres (6 000 × 10) | 12 607 ms | **157 ms** (×80) |
| Gradient boosting 20 arbres | 5 286 ms | **113 ms** (×47) |
| Matrice partagée vs recalcul (5 candidats) | 994,0 ms | **364,3 ms** (×2,73) |
| Évaluation d'un candidat | — | 300,7 ms (moyenne), 199,6 candidats/min |
| Backtest 25 × 500 séances | — | 54,9 ms (227 803 barres/s) |

Points importants : ces gains viennent d'algorithmes (fenêtres O(n), splits par
histogrammes, caches séparés), pas de matériel supplémentaire ni de
parallélisme. Aucune mesure ne démontre une supériorité face à Qlib,
vectorbt ou tsfresh.

### 2.2 Qualité statistique

- **Monde sans signal** : 8 runs (120 expériences), **0 candidat validé**,
  0 détection statistique.
- **Signal lag-2 injecté, configuration par défaut (horizon 5, long-only)** :
  4 détections statistiques sur 30 expériences, **1 validation sur 2 runs**.
- **Signal lag-2, configuration alignée (horizon 1, long-short, coûts 3+1 bp)** :
  4 détections statistiques, **2 validations sur 2 runs**, 0 faux positif sur
  3 runs nuls.
- La cible est alignée sur l'exécution (`close[t+1+h]/close[t+1]-1`) et la
  validation utilise une fenêtre chronologique disjointe de la recherche.
- Le holdout final a été consommé une seule fois dans l'essai CLI de
  démonstration ; le second appel lève une erreur. Il n'a pas été utilisé pour
  choisir un modèle.

### 2.3 Ce que cela ne prouve pas

- 0/8 faux positifs ne prouve pas un taux nul : l'échantillon est trop petit.
- Les taux de détection reposent sur 2 graines de signal par bloc.
- Les panels sont synthétiques ; rien ne généralise à un marché réel.
- La détection dépend du couple horizon/portefeuille : c'est une propriété du
  signal injecté et du protocole, pas une garantie de robustesse générale.

## 3. Défauts trouvés et corrigés pendant cette phase

| Défaut | Preuve | Correction |
| --- | --- | --- |
| Variables en O(n × fenêtre) avec allocations par fenêtre (`parkinson_126` : 2,3 s) | banc §8.2 | sommes préfixes, files monotones, entropie incrémentale, séries mémoïsées ; équivalence numérique vérifiée |
| Forêt/boosting très lents (tri complet par nœud, `splice` O(n²)) | profil CPU, 12,6 s / 5,3 s | histogrammes de quantiles + Fisher-Yates partiel ; 157 ms / 113 ms |
| Cache de criblage thrashé (plafond commun 256 < 93 variables × 3 plis) | 300+ misses pour 279 entrées utiles | plafonds distincts par type de cache |
| Corrélation gloutonne O(k² n log n) | profil CPU (10 % + 10 %) | rangs précalculés une fois par variable, corrélation sans allocation |
| Empreinte de panel dépendante de l'ordre d'ingestion | deux livraisons permutées → deux `dataset_id` | tri (symbole, date) avant hachage + test d'invariance |
| `mergedConfig` laissait passer des clés `undefined` | CLI en échec sur `modelTypes` absent | clés `undefined` ignorées ; défaut explicite `modelTypes: null` |
| `summary()` sans `runId` renvoyait `run: null` | test d'intégration | recherche du dernier run du jeu de données |
| Rapport CLI utilisait le résumé de `run()` au lieu du run persisté | `pareto_size` indéfini | fusion résumé persisté + compteurs frais |
| Cible `close[t+h]/close[t]` alors que l'exécution est à `t+1` | le mouvement `t → t+1` était compté avant l'entrée | cible `close[t+1+h]/close[t+1]`, métadonnées d'entrée/sortie, purge sur la fin réelle |
| « Validation indépendante » rejouée sur les dates de recherche | les candidats avaient déjà influencé la sélection sur ces dates | fenêtre de validation chronologique disjointe (30 % du développement) |
| DSR de validation calculé sans les essais de recherche | `trialCount` non transmis, dispersion des Sharpes absente | nombre d'essais et Sharpes de tous les candidats (élagués inclus) injectés dans le DSR |
| Expériences dédupliquées sans le protocole | deux runs avec coûts/fenêtres différents partageaient la même ligne | empreinte candidat + protocole (coûts, holdout, validation, plis) |

Ces défauts ont été trouvés par exécution (tests, CLI, profilage), pas par
relecture.

## 4. Composants rejetés et raisons

| Composant | Raison du rejet |
| --- | --- |
| backtrader (GPL-3.0) | licence incompatible ; modèle événementiel non nécessaire |
| deap (LGPL-3.0) | licence incompatible ; NSGA-II réimplémenté |
| vectorbt (Apache-2.0 + Commons Clause) | clause non OSI ; aucun code copié, idées seulement |
| StockSharp (EULA) | propriétaire, connectivité courtier hors périmètre |
| TA-Lib (C/Cython) | dépendance native ; indicateurs réimplémentés et testés |
| Qlib, tsfresh, Optuna, MLflow, alphalens, pyfolio, scikit-learn, statsmodels | stacks Python/pandas ; idées reprises, code réécrit et testé ici |
| skfolio, Riskfolio-Lib | hors chemin critique (allocation avancée) ; réévaluables plus tard |

Détail complet, avec URL, licences, étoiles et dates de vérification :
`docs/REPO-EVALUATION-MATRIX.md`.

## 4 bis. Duplication avec `src/engine/research/` (fusion de `main`)

Pendant cette branche, `main` a fusionné un laboratoire de recherche distinct
(`src/engine/research/`, migration 007, API et job opt-in). Les deux couches
implémentent des idées voisines (FDR, DSR, PBO, walk-forward) avec des
contrats différents : `research/` est intégré au service HTTP et borné en
débit ; `discovery/` est une couche de campagne hors requête, avec registre de
variables causal, coffre de holdout, NSGA-II/GP et simulation d'exécution
complète.

Aucun des deux moteurs n'a été supprimé : le faire sans mesure reviendrait à
remplacer un composant éprouvé par un autre non mesuré dans le contexte de
l'autre. La consolidation est une tâche ouverte (P4-12), avec une piste
explicite : `discovery/` comme noyau statistique, `research/` comme façade
applicative. Tant que ce n'est pas fait, deux implémentations de FDR/DSR/PBO
coexistent et peuvent diverger : c'est un risque de maintenance assumé et
documenté.

## 5. Limites

1. **Échelle** : ~200–570 candidats/min sur 2 cœurs. Le million d'expériences
   n'est pas atteint et ne serait pas scientifiquement utile en l'état : le
   goulot est le criblage et la validation, pas la génération.
2. **Pas de parallélisme** : aucun worker, aucun multi-processus ; les
   checkpoints existent mais la reprise reste séquentielle.
3. **Données** : les essais portent sur des panels synthétiques et, via la CLI,
   sur les fichiers fournis par l'utilisateur. Aucune campagne sur données de
   marché réelles n'est incluse dans ce rapport.
4. **Modèles** : arbres approchés par bins (pas de splits exacts), ridge sans
   recherche d'hyperparamètre interne, GP symbolique limitée à de petites
   populations.
5. **Coûts** : commission + slippage + impact paramétriques, sans carnet
   d'ordres, sans latence, sans contrainte de liquidité intraday.
6. **Validation** : PBO et reality check désactivés sous 8 dates alignées ;
   les seuils (PSR ≥ 0,9, consistance de signe ≥ 0,6) sont des choix
   conservateurs non optimisés empiriquement.
7. **Généralisation** : les résultats de calibration viennent de runs
   synthétiques. Mise à jour du 15 décembre 2026 (P4-10) : sur 300 mondes nuls,
   5 runs (1,67 %, IC 95 % [0,54 % ; 3,85 %]) valident un faux positif en
   configuration par défaut, 9 (3,00 %, [1,38 % ; 5,62 %]) en « matched » — le
   « 0/8 » du §2.2 ne signifiait pas un taux nul. Voir
   `docs/experiments/P4-10-null-fpr.md`.

## 6. Risques

| Risque | Impact | Atténuation actuelle | Reste à faire |
| --- | --- | --- | --- |
| Surapprentissage par recherche massive | découvertes non reproductibles | holdout unique, FDR BY, DSR avec nombre d'essais, PBO | suivre le taux de validation hors échantillon par campagne |
| Fuite temporelle dans une nouvelle variable | résultats invalides | test de troncature sur chaque variable sélectionnée | appliquer le test à toute nouvelle définition avant enregistrement |
| Biais de sélection des données importées | résultats non généralisables | rapport de couverture, trous signalés, splits non corrigés | exiger des sources point-in-time documentées |
| Coûts sous-estimés | Sharpe irréaliste | scénarios 0/1/2/5×, contrôle « Sharpe après coûts > 0 » | ajouter un modèle d'impact dépendant de la volatilité |
| Dépendance à SQLite expérimental (`node:sqlite`) | rupture à une montée de version Node | version Node épinglée `>=22.16` | surveiller les changements d'API |
| Agents utilisés comme certification | gouvernance contournée | permissions testées (proposer/analyser seulement) | journaliser toute tentative refusée |
| Deux moteurs de recherche (`research/` et `discovery/`) | divergence des statistiques, double maintenance | contrats documentés, tests séparés | consolider (P4-12) après mesure comparative |

## 7. Prochaines tâches (dans l'ordre)

1. **Campagne sur données réelles** : importer un historique multi-symboles
   point-in-time, exécuter `npm run discover`, publier les compteurs et les
   taux de validation — sans changer les seuils après coup.
2. **Parallélisation des évaluations** : workers `node:worker_threads` sur des
   plis indépendants, avec checkpoints déjà en place ; mesurer le gain réel
   plutôt que de l'extrapoler.
3. **Criblage par lots** : vectoriser les tests univariés sur toutes les
   variables d'un pli (rangs par date mis en cache), viser < 30 ms par candidat
   à pool large.
4. **Robustesse de la validation** : estimer le taux de faux positifs sur
   ≥ 100 runs nuls et publier un intervalle de confiance, pas un pourcentage
   ponctuel.
5. **Diversification des découvertes** : ajouter des objectifs de nouveauté
   (corrélation entre candidats du front) pour éviter un front de Pareto
   composé de variantes quasi identiques.
6. **Registre de variables extensible** : permettre l'enregistrement de
   nouvelles définitions avec test de troncature obligatoire à l'enregistrement.
7. **Reprise de campagne** : tester explicitement l'interruption en cours de
   recherche puis la reprise depuis les checkpoints (aujourd'hui la mécanique
   existe mais n'est couverte que par le store, pas par un run interrompu).
8. **Consolidation `research/` ↔ `discovery/`** (P4-12) : comparer les deux
   implémentations de FDR/DSR/PBO sur les mêmes séries, puis faire converger
   l'API applicative vers le noyau `discovery/` sans supprimer de test.
