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
l'autre. La consolidation statistique (P4-12) est décrite en §4 ter :
`discovery/` est désormais le noyau statistique et `research/statistics.js`
une façade qui y délègue. Les moteurs de walk-forward et de recherche restent
distincts.

## 4 ter. P4-12 — consolidation

**Méthode (mesure d'abord).** `scripts/compare-statistics.js` alimente les deux
implémentations avec des entrées identiques et déterministes : 5 graines
(1, 7, 42, 2024, 31337), séries gaussiennes, AR(1), asymétriques, nulles, et
cas limites (ex æquo, NaN/null/±Inf, p-values hors [0, 1], n = 3/4/5,
p-values toutes égales, variance nulle, N impair). Sortie complète, avant et
après : `docs/experiments/P4-12-statistics-comparison.json` (`runs.before`,
`runs.after`). Test : `tests/65-statistics-consolidation.test.js`.

**Écarts mesurés avant consolidation** (écart absolu maximal ; entre
parenthèses, cas où une seule implémentation rend `null`) :

| Grandeur | research/ ↔ discovery/ | Nature de l'écart |
| --- | --- | --- |
| q-values BH et BY (1 134 valeurs chacune) | 0 (0), 0 décision divergente à α = 0,05 | identiques ; c(m) = Σ 1/i des deux côtés |
| Pearson, écart-type ddof=1 | 0 | identiques |
| Φ⁻¹ (Acklam) | 0 | identiques |
| Φ | 6,95e-8 | research/ : Abramowitz–Stegun 7.1.26 ; noyau : `quant/linalg.normalCdf` (précision machine) |
| PSR : Sharpe / asymétrie / kurtosis | 0 / 5,3e-15 / 2,5e-14 (6) | même formule ; n = 3 accepté par research/ seul ; série constante (voir défaut 1) |
| PSR : probabilité | 6,94e-8 (6) | uniquement la précision de Φ |
| E[max SR] à variance égale | 4,4e-16 | même formule de Bailey & López de Prado |
| DSR à variance égale | 6,93e-8 (10) | précision de Φ ; n = 3 |
| Newey–West : moyenne / erreur standard / p-value | 0 / 4,3e-4 / 5,6e-2 (4 à 8) | même noyau de Bartlett ; conventions de garde (n ≥ 3 vs n ≥ 4, retard plafonné à n−1 vs n−2, variance plancher 0 vs 1e-24) — écarts seulement pour n ≤ 4 ou série constante |
| PBO CSCV | **0,5** (noyau vs research/) | défaut 2 + conventions de rang |
| moyenne | 0,5 | research/ convertissait `null` en 0 (`Number(null)`), le noyau l'ignore — corrigé (défaut 3) |

**Défauts trouvés et corrigés.**

1. *research/ — série constante (PSR/DSR).* Pour 30 rendements égaux à 0,001,
   la variance « nulle » laissait un résidu flottant (~1e-38) : avant,
   SR ≈ 1,5e15, asymétrie −1, kurtosis −2, **PSR = 1** ; après, `probability:
   null`, `reason: 'zero_variance'` (garde du noyau : écart-type ≤ 1e-18).
2. *discovery/ — PBO sur la moitié des combinaisons.* Le noyau fixait le bloc 0
   côté train (C(S−1, S/2−1) combinaisons) au motif qu'une combinaison et son
   complément « portent la même information ». C'est faux dès N ≥ 4 : les
   rôles train/test s'inversent, le gagnant IS change. La définition de Bailey,
   Borwein, López de Prado & Zhu (2017) énumère les C(S, S/2) combinaisons.
   Exemple calculé à la main (4 candidats × 4 blocs, test 65) : avant 2/3
   (3 combinaisons), après 5/6 (6 combinaisons). Sur les fixtures, l'écart
   atteignait 0,5 ; après correction, noyau = implémentation de référence
   indépendante (écart 0 sur 66 cas). Le banc `benchmark-discovery --quick`
   donne les mêmes PBO et les mêmes validations avant/après (moteur avec
   N ≤ 3 finalistes, cas où les deux énumérations coïncident).

**Ce qui est unifié** (source unique dans `src/engine/discovery/statistics.js`,
API publique de `research/statistics.js` inchangée) :

- FDR BH/BY : `benjaminiHochberg`/`benjaminiYekutieli` appellent
  `falseDiscoveryRate` (contrat research/ conservé : p absente ≠ p = 0) ;
- Newey–West : noyau `neweyWestLongRunVariance`, partagé par `neweyWestTest`
  et `hacMeanTest` (qui garde sa bande automatique floor(4·(n/100)^(2/9))) ;
- PSR et moments : `returnMoments` / `probabilisticSharpeRatio`
  (`minObservations: 3` côté research/) ;
- E[max SR] : `expectedMaxSharpeFromVariance` ;
- PBO : `probabilityOfBacktestOverfitting` du noyau, avec les conventions
  historiques de research/ passées en options (`ranking: 'ordinal'`,
  `overfitRule: 'lambda_lt_0'`, `undefinedSharpe: -Infinity`) ;
- Φ : `quant/linalg.normalCdf` ; Φ⁻¹ : `statistics.normalQuantile` ;
  Pearson : `canonical.pearson`.

Après consolidation : q-values, PSR, Φ, Pearson à 0 d'écart, DSR à variance
égale ≤ 2,2e-16, PBO noyau = référence. Non-régression de la façade contre un
instantané pris avant délégation (`tests/fixtures/p4-12-research-baseline.json`) :
FDR, PBO et Pearson identiques bit à bit ; p-values et probabilités déplacées
d'au plus 1,4e-7 (précision de Φ) ; seul changement de nature : le défaut 1.
Aucun seuil ni défaut moteur modifié (`maxPbo = 0,5`, seuil PBO ≤ 0,5 de
research/, FDR BY, PSR ≥ 0,9 inchangés).

**Conventions conservées et documentées (pas des défauts).**

- *E[max SR]* : research/ n'a pas les Sharpes des essais et utilise la
  variance théorique sous H0, 1/(T−1) ; le noyau utilise leur dispersion
  empirique. Sur des essais nuls simulés, les deux E[max SR] restent proches
  (ex. T = 250, N = 2 000 : 0,2185 contre 0,2182 à 0,2223).
- *PBO* : research/ compte un split surappris si λ < 0 et départage les ex
  æquo par indice ; le noyau compte λ ≤ 0 (rang médian inclus, plus
  conservateur) avec rangs moyens. Écart nul pour N pair sans ex æquo ;
  jusqu'à 0,17 pour N = 5 (fixture `odd_N5_T60`).
- *Newey–West* : gardes différentes pour n ≤ 4 et séries constantes (voir
  tableau).

**Corrigé ensuite (défaut 3).** Les helpers descriptifs de research/
(`finiteValues`, donc `mean`, `sampleVariance`, `hacMeanTest`, DSR)
convertissaient `null`, `undefined`, `''` et les booléens en nombres
(`Number(null) = 0`) : une donnée manquante comptait comme un rendement nul,
contraire à l'invariant « null jamais 0 ». Ils l'ignorent désormais ; les
chaînes numériques restent acceptées. Test 65 (échoue sur l'ancien code).
L'instantané de non-régression ne contenait aucune valeur manquante et reste
identique.

**Ce qui reste.** Les moteurs de walk-forward, de recherche et
de persistance des deux couches restent séparés : leurs contrats diffèrent
(§12 de `docs/DISCOVERY-PLATFORM.md`) et aucune mesure ne justifie encore leur
fusion.

## 5. Limites

1. **Échelle** : ~200–570 candidats/min sur 2 cœurs. Le million d'expériences
   n'est pas atteint et ne serait pas scientifiquement utile en l'état : le
   goulot est le criblage et la validation, pas la génération.
2. **Parallélisme partiel** (P4-9, 15/12/2026) : `search.workers` répartit les
   évaluations de recherche sur un pool `worker_threads` (écritures dans le fil
   principal, ordre conservé) ; résultats identiques au séquentiel (tests 68 ;
   9 runs du banc identiques champ par champ). Gain mesuré sur 4 cœurs, run
   complet de 66 expériences, médiane de 3 : 19,6 s (1) → 16,2 s (2, ×1,20) →
   15,1 s (3, ×1,30) ; une série antérieure non enregistrée donnait ×1,23 / ×1,43,
   l'écart entre séries est du même ordre que le gain ; validation et rapport restent séquentiels
   (`scripts/benchmark-parallel-search.js`, `docs/experiments/P4-9-parallel-search.json`).
   Défaut trouvé par ce banc et corrigé : l'ordre des expériences dépendait de
   l'horloge (même milliseconde ⇒ tri par identifiant haché). La reprise
   après interruption est testée (P4-11).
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
| Deux moteurs de recherche (`research/` et `discovery/`) | double maintenance du walk-forward et de la recherche | statistiques consolidées dans le noyau `discovery/` (P4-12, §4 ter), test 65 de non-régression | fusionner walk-forward/recherche si une mesure le justifie |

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
8. **Consolidation `research/` ↔ `discovery/`** (P4-12) : statistiques
   et helpers descriptifs faits (§4 ter) ; reste le walk-forward, sans
   supprimer de test.
