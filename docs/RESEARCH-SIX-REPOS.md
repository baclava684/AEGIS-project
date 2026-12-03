# Étude approfondie de six dépôts de référence

- **Date** : 2026-12-02 (Phase 3 du plan en dix phases ; refonte source-level
  après relecture — la première version s'arrêtait à une matrice de README).
- **Méthode** : clones `--depth 50` dans `/tmp/studies/` (éphémère), lecture
  des **sources** (pas seulement des README), comptage mesuré des fichiers,
  lignes et fichiers de test, dates de dernier commit, licences vérifiées
  dans les dépôts. Les compteurs `LOC` = `wc -l` sur les fichiers source
  (commentaires et lignes vides compris) ; « fichiers de test » = noms
  contenant `test`.
- **Principe de réutilisation** : aucun code copié (voir
  `docs/LICENSE-ANALYSIS.md`). Les adaptations sont conceptuelles, sauf les
  méthodes purement statistiques explicitement attribuées (§8).

## 0. Inventaire quantitatif mesuré

| Dépôt | Fichiers source | LOC | Fichiers de test | Dernier commit | Licence |
|---|---:|---:|---:|---|---|
| QuantConnect **LEAN** | 5 114 (cs/py/ts) | 834 764 | 850 | 2026-12-02 | Apache-2.0 |
| **Vibe-Trading** | 2 719 (py/ts) | 628 072 | 1 215 | 2026-12-02 | **MIT** (+NOTICE) |
| **StockSharp** | 1 940 (cs) | 479 484 | 250 | 2026-11-29 | **EULA propriétaire** |
| **Zipline** | 288 (py) | 114 070 | 88 | 2020-10-14 | Apache-2.0 |
| **Backtrader** | 345 (py) | 55 529 | 95 | 2023-04 | **GPL-3.0** |
| **TradingAgents** | 162 (ts) | 41 654 | **0** | 2026-11-25 (v1.0.1) | Apache-2.0 |
| *Méridien (référence, 2026-12-03)* | *src : 19 262 LOC / tests : 8 152 LOC / scripts : 1 930 LOC* | — | *225 tests, 35 fichiers* | — | *décision utilisateur* |

Les six dépôts représentent ~2,1 M de lignes étudiées. Méridien est deux
ordres de grandeur plus petit : l'étude porte sur des **patrons** (motifs
d'architecture, méthodes de mesure, disciplines de preuve), pas sur du code à
transplanter.

## 1. Vibe-Trading (MIT) — le dépôt le plus proche fonctionnellement

Lecture de `agent/backtest/` (régime, validation, métriques, run cards).

### Mécanismes lus dans les sources

- **`agent/backtest/validation.py` (649 lignes) — test de permutation**
  (`monte_carlo_test`, L34) : mélange l'ordre des PnL de trades ; hypothèse
  nulle « l'observé n'est pas meilleur qu'un ordre aléatoire des mêmes
  trades » ; `p_value = count(sim ≥ observé) / n_simulations` (L98) ;
  1 000 tirages, seed 42 ; bandes d'équité p5/p25/p50/p75/p95 pour un
  fan-chart ; garde mémoire `keep_paths = n_simulations × n_pnls ≤ 2 000 000`
  (L74). `_path_metrics` (L127) exige une équité strictement positive à
  chaque étape, sinon `None` (jamais un résultat partiel silencieux).
- **`validation.py` — IC bootstrap de Sharpe** (`bootstrap_sharpe_ci`, L152) :
  1 000 résamples, percentile IC, validation d'arguments (booléens rejetés,
  `n_bootstrap ≥ 1`), seed explicite.
- **`validation.py` — walk-forward de cohérence** (`walk_forward_analysis`,
  L248) : fenêtres séquentielles non chevauchées ; **les rendements de
  frontière sont inclus** (commentaire L305 : un `pct_change` naif sur la
  tranche « silently discarded all boundary moves ») ; `consistency_rate` =
  fenêtres profitables / total ; la docstring ** borne le périmètre** :
  « consistency diagnostic of an existing backtest, not parameter training
  or OOS testing ».
- **`agent/backtest/regime.py` (246 lignes) — densité d'arêtes**
  (`compute_edge_density`, L24) : fraction des paires d'actifs dont le |ρ|
  glissant (60 barres) franchit 0,5 — jauge scalaire « à quel point le
  marché est fusionné » ; NaN pendant le warmup ; « undefined pairs are
  missing evidence, not non-edges » (L50). **`detect_regimes` (L60)** :
  machine à états à **hystérésis (Schmitt-trigger)** — entrée à 0,65,
  sortie à 0,45, bande morte anti-oscillation ; lissage **rétrograde causAL**
  (« A centered window here silently reads the future », L86).
- **`agent/backtest/frozen.py`** : entrées d'expérience **figées et
  vérifiées sha256**, sans réseau ; contrôle d'échappement de chemin
  (`is_relative_to(root)`) contre les snapshots malveillants.
- **`agent/backtest/run_card.py`** : « trust layer » — run card JSON +
  Markdown par exécution : provenance du modèle, hash de fichiers,
  inventaire des artefacts, métriques scalaires séparées des structurées.
- **`agent/backtest/metrics.py`** : stats par raison de sortie, séries de
  turnover (positions / trades / exécutions), `_tail_shape_metrics` (queue
  de distribution), `effective_bars_per_year` dérivé de l'index réel.

### Ce que Méridien en retient

| Mécanisme Vibe | État dans Méridien |
|---|---|
| Test de permutation + IC bootstrap | **Adopté au banc** (§8, `scripts/benchmark-algorithm.js`) ; restait noté « candidat » dans la feuille de route |
| Walk-forward, rendements de frontière inclus | **Adopté au banc** : 5 fenêtres chronologiques + taux de consistance (`walk_forward` dans le JSON, §8) ; la stabilité demi-échantillon reste en complément |
| Hystérésis de densité d'arêtes | **Adopté en code** (§8) : déclencheur de Schmitt sur le chemin de volatilité dans `detectMarketRegime` (`src/engine/forecasting.js`) |
| Omega, inverse-volatilité, ERC, taux de diversification, turnover | **Adoptés en code** (§8) : `statistics.js`, `portfolio.js`, `backtest.js`, banc |
| Entrées figées sha256 | Partiel : seed déterministe 20261202 + DGP figé ; snapshots hashés = item feuille de route |
| Run card de provenance | Partiel : `correlation_id` + artefacts `stages.*` du pipeline ; run card dédiée = item feuille de route |
| Docstring qui borne le périmètre (« pas de OOS ») | Discipline reprise : aucun chiffre du banc n'est présenté comme OOS réel (`docs/BENCHMARKS.md` §6) |

## 2. TradingAgents (Apache-2.0) — 162 fichiers, **zéro test**

### Mécanismes lus dans les sources

- **`src/agents/budget.ts` — budget de contexte** : estimation à 2
  caractères/token, volontairement conservatrice (« market data tokenizes
  densely: digits and tables ») ; quand ça ne tient plus, les **résultats les
  plus anciens sont élagés en premier**, remplacés par un pointeur d'id
  réutilisable ; **jamais** les rapports d'agents, skills chargés, ni les
  résultats que le modèle n'a pas encore vus (L47 `elidable`).
- **`src/agents/loop.ts` — caps** : plafonds `timeMs` / `turnTokens` ;
  `capReached` → statut `capped` + **`WRAP_UP` forcé** (réponse finale
  depuis ce qu'on a, en disant ce qui manque) ; période de grâce
  `reserveMs` pour permettre cette réponse.
- **`src/agents/prompts.ts`** : discipline de **citation par id** (`[e7]`,
  L15) ; `DATA_NOT_INSTRUCTIONS` (les résultats outil sont des données, pas
  des ordres) ; `COMPACTION_INSTRUCTIONS` (L105) : la synthèse conserve
  instruments/dates, chiffres + outil + date, conclusions **avec ce
  qu'elles reposaient**, inférences marquées comme inférences, questions
  ouvertes ; `LESSON_SYSTEM` (L127) : revoir une décision « without
  hindsight claims ».
- **Mesure** : 162 fichiers TypeScript, 41 654 lignes, **0 fichier de test**
  (`find -name '*test*'` → 0). Un agent LLM non testé, à coût non borné.

### Ce que Méridien en retient

- Le bloc **`epistemic`** (faits / estimations / hypotheses,
  `src/engine/pipeline.js` L492) reprend le flux « hypothèses indépendantes
  → contradiction → synthèse tracée » sans LLM : le diagnostic de
  contradiction entre couches (`src/engine/diagnostics.js` L142) matérialise
  le débat, et l'étiquetage FAIT/ESTIMATION/HYPOTHÈSE du rapport hebdomadaire
  reprend la règle « inférence marquée comme inférence ».
- La leçon **sans revendication rétrospective** correspond à la boucle
  `learning.js` (leçon = observation vérifiée, pénalité bornée, jamais
  réécriture de l'historique).
- **Rejeté** : agents LLM multiples (dépendance runtime, coût, 0 test) —
  incompatible avec « zéro dépendance » et « pas de modification modèle sans
  validation ».

## 3. Backtrader (GPL-3.0) — couche d'analyse découplée, contagion GPL

### Mécanismes lus dans les sources

- **`backtrader/analyzer.py` L89 — classe de base `Analyzer`** : lie
  l'analyseur à la stratégie (`self.datas`, `notify_trade/order/cashvalue`),
  cycle `start/stop/next/prenext`, et impose une seule contract :
  **`get_analysis()` retourne un dict-like**. Le mode d'emploi est libre
  (« The mode of operation is open and no pattern is preferred »).
- **`backtrader/cerebro.py` L643** : `addanalyzer` / `addobserver` /
  `addstrategy` — composition déclarative.
- **`analyzers/` : 16 analyseurs** dont `sharpe.py` (conversion du taux sans
  risque Days 252 / Weeks 52 / Months 12 / Years 1, option
  `devstd_sample`), `sqn.py` L78 : `SQN = √n × moyenne / écart-type` avec la
  réserve explicite **« reliable when the number of trades ≥ 30 »**,
  `calmar`, `drawdown`, `tradeanalyzer`, `pyfolio`.
- **`linebuffer.py`** : `LineBuffer` avec double mode `next()` / `once()` —
  exécution événementielle ou vectorisée sur la même sémantique.
- **49 indicateurs**, 95 fichiers de test, dernier commit 2023-04 (gelé).

### Ce que Méridien en retient

- **Concept uniquement (GPL incompatible avec zéro dépendance)** : les
  métriques vivent dans une couche **découplée de la décision** — c'est
  exactement la règle appliquée : Sharpe/Sortino/Calmar, MAE/RMSE, hit rate
  et stabilité sont produits par `scripts/benchmark-algorithm.js`, jamais par
  `src/engine/`.
- L'exemple SQN (fiabilité seulement à n ≥ 30) **recoupe la règle de
  recalibration** de Méridien (`src/engine/recalibration.js` L68 : pas de
  modification si n < 30 dans le régime) — convergente, mais n'a pas été
  copiée.
- **Aucun code GPL intégré.**

## 4. Zipline (Apache-2.0) — horloge, coûts, ledger

### Mécanismes lus dans les sources

- **`zipline/gens/sim_engine.pyx` L26** : horloge à événements
  `BAR / SESSION_START / SESSION_END / BEFORE_TRADING_START_BAR` ;
  `MinuteSimulationClock` yield (horodatage, type) — la simulation ne dépend
  jamais du mur d'horloge.
- **`gens/tradesimulation.py`** : `AlgorithmSimulator.transform` — par barre :
  exécution des ordres → transactions → commissions → `metrics_tracker` ;
  hooks `once_a_day` ; politiques d'annulation d'ordres explicites.
- **`finance/slippage.py` L247 — `VolumeShareSlippage`** : impact
  **quadratique** `prix × (1 ± price_impact × volume_share²)`,
  `volume_limit` 2,5 % du volume de la barre par défaut, `price_impact` 0,1 ;
  exception `LiquidityExceeded` plutôt qu'un remplissage partiel muet.
  Base abstraite `SlippageModel` + `NoSlippage` / `FixedSlippage` /
  `MarketImpactBase` interchangeables.
- **`finance/commission.py`** : `CommissionModel` abstraite ; `PerShare`,
  `PerContract`, `PerTrade`, `NoCommission`.
- **`finance/ledger.py` L41 — `PositionTracker`** : `execute_transaction`,
  `handle_commission`, splits/dividendes ; stats **mises en cache sur
  drapeau dirty** (L288) ; `PeriodStats = (net_liquidation, gross_leverage,
  net_leverage)`.

### Ce que Méridien en retient

- **Modèle de coûts modulaire** : `backtest.js` applique un coût
  forfaitaire `transactionCostBps` et **documente honnêtement ce qu'il ne
  couvre pas** (L187 : « ne couvre ni spread, ni slippage, ni impact de
  marché »). Un slippage quadratique à la Zipline reste candidat, mais
  exigerait des séries de volumes réelles — hors périmètre zéro dépendance
  actuel.
- La **séparation horloge / exécution / ledger** correspond aux étages du
  pipeline Meridien (`ingest → context → analysis → forecast → decision →
  persist`, artefacts `stages.*`).

## 5. StockSharp (EULA propriétaire) — étude seule, aucun code

### Mécanismes lus dans les sources

- **`Algo.Testing/Emulation/MarketEmulator.cs` L7** : « Market emulator v2
  with modular architecture » — enveloppe `MatchingEngineAdapter` et ajoute
  volumes aléatoires, conversion tick/L1 → carnet, appariement de bougies,
  commissions, limites de prix. L'émulation est un **adaptateur qui
  enveloppe** l'adaptateur réel (décorateur), pas un mode parallèle.
- **`Algo.Testing/EmulationMessageAdapter.cs`** : wrapper
  `MessageAdapterWrapper` — tout le backtest est une **réduction de
  messages** (générateur → adaptateur → portefeuille).
- **`Algo.Testing/Generation/`** : `MarketDataGenerator`,
  `MarketDepthGenerator`, `OrderLogGenerator`, `TradeGenerator` — données
  synthétiques par couche d'observabilité.
- **Échelle** : 1 940 fichiers C#, 479 484 lignes, 250 fichiers de test,
  381 fichiers d'indicateurs.

### Ce que Méridien en retient

- **Aucun code** : licence EULA, usage étudié uniquement (voir
  `docs/LICENSE-ANALYSIS.md`).
- **Inspiration documentaire** : le pattern « émulateur = réduction de
  messages » confirme que le banc synthétique de Méridien doit rester une
  couche d'instrumentation distincte du moteur de décision (choix déjà
  appliqué : le DGP vit dans `scripts/`, pas dans `src/engine/`).

## 6. QuantConnect LEAN (Apache-2.0) — handlers remplaçables par configuration

### Mécanismes lus dans les sources

- **`Engine/LeanEngineAlgorithmHandlers.cs` L37** : conteneur de **13
  interfaces** — `IResultHandler`, `ISetupHandler`, `IDataFeed`,
  `ITransactionHandler`, `IRealTimeHandler`, `IMapFileProvider`,
  `IFactorFileProvider`, `IDataProvider`, `IDataCacheProvider`,
  `IObjectStore`, `IDataPermissionManager`, `IDataMonitor`…
- **`FromConfiguration` (L229)** : chaque handler est résolu **par nom de
  type en configuration** (`Config.Get("setup-handler", "ConsoleSetupHandler")`
  → `composer.GetExportedValueByTypeName<T>`) : remplacer l'exécution
  backtest par l'exécution live = changer une ligne de config.
- **`Engine/LeanEngineSystemHandlers.cs`** : `IApi`, `IMessagingHandler`,
  `IJobQueueHandler`, `ILeanManager` — séparés des handlers algorithme.
- **`Engine/DataFeeds/`** : `AggregationManager : IDataAggregator`,
  providers de chaînes **avec cache décorateur**
  (`CachingFutureChainProvider`) ; **`Engine/TransactionHandlers/`** :
  `ITransactionHandler` avec implémentations `Backtesting` et `Brokerage`.
- **Échelle** : 5 114 fichiers, 834 764 lignes, 850 fichiers de test,
  activité au jour de l'étude.

### Ce que Méridien en retient

- **Architecture plugin confirmée** : la granularité ingestion / analyse /
  prévision / décision / persistance de Méridien est la bonne — les
  diagnostics ajoutés (ADR-010) sont un « handler » descriptif qui
  **n'alimente pas le scoring**, au même titre qu'un `IDataFeed` remplaçable
  ne décide pas de la stratégie.
- **Rejeté** : porter le framework complet (4 574 fichiers C# + Python pour
  un besoin couvert par `pipeline.js` + scheduler).

## 7. Tableau de traçabilité (étude → emplacement Méridien)

| # | Mécanisme étudié | Dépôt (fichier) | Statut | Emplacement Méridien |
|---|---|---|---|---|
| 1 | Test de permutation + IC bootstrap | Vibe `validation.py` L34/L152 | **Adopté (banc)** | `scripts/benchmark-algorithm.js` §significance |
| 2 | Walk-forward, frontières incluses | Vibe `validation.py` L248 | **Adopté (banc)** | `benchmark-algorithm.js` `walkForwardConsistency` (5 fenêtres + consistance) |
| 3 | Hystérésis Schmitt de régime | Vibe `regime.py` L60 | **Adopté (code)** | `src/engine/forecasting.js` `detectMarketRegime` (bande 30–38 %) |
| 3b | Ratio d'Omega | Vibe `metrics.py` L638 | **Adopté (code)** | `src/engine/statistics.js` `omegaRatio` ; `backtest.js` `risk_metrics.omega_ratio` |
| 3c | Inverse-volatilité + ERC | Vibe `optimizers/equal_volatility.py`, `risk_parity.py` | **Adopté (code)** | `src/engine/portfolio.js` `equalVolatilityWeights`, `equalRiskContributionWeights` |
| 3d | Taux de diversification | Vibe `risk_xray.py` L380 `_diversification` | **Adopté (code)** | `src/engine/portfolio.js` `diversificationRatio` (diagnostics HRP) |
| 3e | Turnover `0,5 × Σ|Δw|` | Vibe `metrics.py` L501 `calc_turnover_series` | **Adopté (banc)** | `benchmark-algorithm.js` `turnoverBetweenWindows` |
| 4 | Entrées figées sha256 / run card | Vibe `frozen.py`, `run_card.py` | Partiel | seed 20261202, `correlation_id`, `stages.*` |
| 5 | Étiquetage épistémique, citation par id | TradingAgents `prompts.ts` | Adopté (concept) | `pipeline.js` L492 `epistemic` ; `weeklyReport.js` étiquettes |
| 6 | Leçon sans hindsight | TradingAgents `LESSON_SYSTEM` | Adopté (concept) | `learning.js` (leçon vérifiée, pénalité min(0,12 ; 3×)) |
| 7 | Caps + synthèse forcée | TradingAgents `loop.ts` | Rejeté (LLM) | — |
| 8 | Métriques découplées de la décision | Backtrader `analyzer.py` | Adopté (principe) | `scripts/benchmark-algorithm.js` uniquement |
| 9 | Réserves de fiabilité à n ≥ 30 | Backtrader `sqn.py` L46 | Convergent | `recalibration.js` L68 (règle n < 30) |
| 10 | Horloge événementielle / ledger | Zipline `sim_engine.pyx` L26 | Adopté (structure) | étages `stages.*` du pipeline |
| 11 | Slippage quadratique à volume | Zipline `slippage.py` L247 | Non adopté (données) | `backtest.js` L187 documente l'écart |
| 12 | Émulateur = réduction de messages | StockSharp `MarketEmulator.cs` | Inspiration | DGP isolé dans `scripts/` |
| 13 | Handlers remplaçables par config | LEAN `FromConfiguration` L229 | Adopté (principe) | 6 étages du pipeline, diagnostics non scorés |

## 8. Méthodes adoptées en code (cette itération)

**Neuf méthodes de Vibe-Trading (licence MIT, méthodes statistiques
génériques)** ont été adaptées et codées dans Méridien. Deux couches
distinctes :

**Couche de mesure** — `scripts/benchmark-algorithm.js`, aucun comportement
de décision modifié, champs **additifs** dans le JSON (contrôle neutre :
0 retrait, 0 modification sur les métriques existantes) :

1. **Test de permutation apparié** bilatéral (signes) sur les différences
   interval score / pinball / MAE / couverture entre règle ancienne et v2.
2. **IC bootstrap percentile 95 %** du Sharpe moyen par stratégie
   (fenêtres rééchantillonnées avec remise).
3. **Walk-forward à 5 fenêtres chronologiques** : couverture par fenêtre +
   taux de consistance (fenêtres dont la couverture tient la cible − 10 pts).
4. **Turnover entre fenêtres** `0,5 × Σ|Δw|` par stratégie — la frénésie de
   rééquilibrage devient mesurable (glouton 0,138 ; HRP 0,082 ; inv-vol
   0,005).

**Couche d'algorithme** — `src/engine/`, testée dans
`tests/20-algorithm-core.test.js` (test « Prédation Vibe-Trading ») :

5. **Ratio d'Omega** (`omegaRatio`, gain seuil 0) : exposé dans
   `risk_metrics.omega_ratio` du backtest.
6. **Pondération inverse-volatilité** (`equalVolatilityWeights`) : règle de
   référence au banc + composante déjà utilisée dans le mélange 85/15 HRP.
7. **Contribution au risque égale** (`equalRiskContributionWeights`) :
   itération multiplicative sans dépendance (SLSQP scipy remplacé), repli
   inverse-volatilité assumé sur covariance dégénérée.
8. **Taux de diversification** (`diversificationRatio`) : ajouté aux
   diagnostics HRP (descriptif, jamais coté — ADR-010).
9. **Déclencheur de Schmitt** dans `detectMarketRegime` : bande morte
   30–38 % sur le chemin rétrograde de volatilité — supprime le
   va-et-vient sur le seuil, seuil ponctuel et drawdown préservés.

Tirages déterministes (seed 20261202, `mulberry32`). Attribution complète :
commentaires d'en-tête dans chaque fichier + tableau
`docs/LICENSE-ANALYSIS.md` §4.

## 9. Choix rejetés et raisons

| Élément | Dépôt | Raison du rejet |
|---|---|---|
| Framework event-driven complet | Backtrader, Zipline | Redondant avec le pipeline 6 étages ; réimplémentation inutile |
| Code StockSharp | StockSharp | EULA propriétaire — aucune réutilisation possible |
| Code Backtrader | Backtrader | GPL-3.0 — contagion incompatible avec zéro dépendance |
| Agents LLM multiples, caps, compaction | TradingAgents | Dépendance LLM runtime, coût non borné, **0 test de leur part** |
| Horloge/ledger LEAN complète | LEAN | 834 k lignes pour un besoin couvert par `pipeline.js` + scheduler |
| Slippage quadratique | Zipline | Exige des volumes réels ; `transactionCostBps` + document honnête suffisent au périmètre actuel |
| Emulateur par messages | StockSharp | Inspiration documentaire uniquement (licensure) |

## 10. Compatibilité et licence

Voir `docs/LICENSE-ANALYSIS.md` §4 : **neuf méthodes** ont été adaptées en
code (§8), toutes issues du seul dépôt **Vibe-Trading (MIT)** et toutes
attribuées (commentaires d'en-tête + tableau d'attribution). Les autres
dépôts restent conceptuels : Lean (Apache-2.0) et Zipline (Apache-2.0) sont
étudiés sans copie de code, StockSharp (EULA) et backtrader (GPL-3.0) sont
étudiés sans aucune réutilisation, TradingAgents est ignoré faute de tests
et de licence exploitable. Aucun code GPL ou propriétaire n'est incorporé.
