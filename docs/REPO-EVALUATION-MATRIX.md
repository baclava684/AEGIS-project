# Matrice d'évaluation des dépôts — moteur de découverte

Toutes les lignes ont été vérifiées le **2026-12-03** via l'API REST GitHub
(`GET /repos/{owner}/{repo}` pour licence, étoiles, dernier push, archivage ;
`GET /repos/{owner}/{repo}/license` pour le texte quand le SPDX est
`NOASSERTION`). Les étoiles et dates sont celles renvoyées ce jour-là ; elles
servent à situer la maintenance, pas à classer la qualité.

Rappel du contexte : Méridien tourne en Node.js **sans dépendance externe**
(`dependencies: {}`). Tout code copié devrait donc être porté, testé et
justifié ligne à ligne. La décision par défaut est la **réimplémentation
indépendante d'idées**, après lecture des sources, et non l'import de paquets
Python.

## 1. Dépôts déjà étudiés en phase d'audit

| Dépôt | Licence | Étoiles | Dernier push | Modules regardés | Décision | Raison / limite |
| --- | --- | ---: | --- | --- | --- | --- |
| `HKUDS/Vibe-Trading` (MIT) | MIT | 39 576 | 2026-12-03 | pipeline d'agents, backtest, exécution | **Idées seulement** (orchestration, journal d'agents) | Très proche fonctionnellement, mais Python + dépendances LLM ; aucune réutilisation de code, aucune exécution d'ordres reprise |
| `TauricResearch/TradingAgents` (Apache-2.0) | Apache-2.0 | 124 613 | 2026-12-01 | rôles d'agents, débats, mémoire | **Idées seulement** (séparation proposition / critique) | Dépôt sans tests au moment de l'étude ; agents LLM non déterministes, inadaptés à une validation statistique reproductible |
| `mementum/backtrader` (GPL-3.0) | GPL-3.0 | 23 857 | 2024-08-19 | moteur d'événements, slippage, commissions | **Rejeté pour le code** | GPL-3.0 incompatible avec la licence du projet ; le modèle événementiel a été réimplémenté en boucle vectorisée |
| `quantopian/zipline` (Apache-2.0) | Apache-2.0 | 20 290 | 2024-02-13 | horloge, ledger, coûts, calendrier | **Idées seulement** | Projet peu actif ; ledger et calendrier réimplémentés sans dépendance |
| `StockSharp/StockSharp` (EULA propriétaire) | NOASSERTION (EULA) | 11 195 | 2026-11-29 | connecteurs, simulation | **Rejeté** | Licence propriétaire, C#, connectivité courtier hors périmètre |
| `QuantConnect/Lean` (Apache-2.0) | Apache-2.0 | 22 858 | 2026-12-03 | handlers remplaçables, data feed, brokerage model | **Idées seulement** (configurabilité des coûts) | Stack C#/.NET massive ; le principe « coûts = configuration explicite » est repris, pas le code |

## 2. Nouvelles sources évaluées pour la couche découverte

| Dépôt | Licence | Étoiles | Dernier push | Modules étudiés | Décision | Raison / limite |
| --- | --- | ---: | --- | --- | --- | --- |
| `microsoft/qlib` | MIT | 50 823 | 2026-11-04 | `qlib/workflow` (task/R recorder), rolling `DataHandler`, expression engine | **Idées, réimplémentées** : tâches roulantes point-in-time, enregistrement des runs, expressions de variables | Le moteur d'expression Alpha158 et le cache disque sont liés à pandas/pyarrow ; réimplémentés en JS pur. Pas de test comparatif de performance vs Qlib (hors périmètre : pas d'exécution Python dans ce dépôt) |
| `polakowo/vectorbt` | **Apache-2.0 + Commons Clause** | 10 026 | 2026-11-28 | séparation signaux/exécution, `Portfolio.from_signals`, stats | **Idées seulement** ; **aucun code copié** | La Commons Clause interdit la revente et n'est pas OSI ; texte vérifié via `/license`. La séparation « scores → poids cibles → exécution » a été réimplémentée |
| `blue-yonder/tsfresh` | MIT | 9 496 | 2026-11-30 | extraction massive de features, `FeatureSelector`, FDR, `calculate_relevance_table` | **Idées, réimplémentées** : filtrage par pertinence + FDR avant sélection | Les ~780 features et l'accélération distribuée reposent sur pandas/dask ; ici 93 définitions déterministes, testées pour la causalité. Aucun benchmark croisé (API Python indisponible dans le runtime) |
| `optuna/optuna` | MIT | 15 135 | 2026-11-29 | samplers, pruners (`SuccessiveHalvingPruner`, `MedianPruner`), `Study` storage | **Idées, réimplémentées** : espace versionné, successive halving, déduplication par empreinte, promotion de ressources | Le stockage relationnel Optuna et les samplers TPE ne sont pas repris ; le nôtre est SQLite et déterministe (graine → même échantillon) |
| `mlflow/mlflow` | Apache-2.0 | 29 070 | 2026-12-03 | tracking (runs, params, metrics, artifacts), lineage | **Idées, réimplémentées** : runs/expériences/artefacts avec hash SHA-256, statuts et événements | Pas de serveur MLflow ni de client REST ; base SQLite locale et fichiers JSON, suffisants pour la traçabilité exigée |
| `quantopian/alphalens` | Apache-2.0 | 4 536 | 2024-02-12 | `get_clean_factor_and_forward_returns`, IC par date, quantiles | **Idées, réimplémentées** : IC de rang par date, ICIR, retours par quantile | Peu actif depuis 2024 ; dépend de pandas. Les formules sont réécrites et testées (Newey-West, FDR) |
| `quantopian/pyfolio` | Apache-2.0 | 6 448 | 2023-12-23 | métriques de performance, drawdown, turnover | **Idées, réimplémentées** : Sharpe, Sortino, drawdown, turnover, coûts | Inactif ; dépendances lourdes. Métriques recalculées dans `backtest.js` et vérifiées par tests |
| `scikit-learn/scikit-learn` | BSD-3-Clause | 68 458 | 2026-12-03 | Ridge, ElasticNet, forêts, boosting, KFold | **Référence de comportement**, code non copié | Les modèles sont réécrits en JS (ridge résolu par équations normales, arbres par histogrammes). Tests de qualité : forêt/boosting > ridge sur relation non linéaire ; ridge ≈ OLS sur linéaire |
| `statsmodels/statsmodels` | BSD-3-Clause | 11 783 | 2026-12-03 | HAC Newey-West, tests multiples | **Référence de comportement** | Formules HAC et Benjamini-Hochberg/Yekutieli réécrites et testées sur cas analytiques (moyenne nulle, tendance) |
| `TA-Lib/ta-lib-python` | BSD-2-Clause | 12 457 | 2026-11-28 | RSI, ATR, volatilité | **Rejeté** (API C/Cython) | Nécessite la bibliothèque C ; les indicateurs utilisés (RSI incrémental, Parkinson, Amihud) sont réimplémentés et vérifiés par équivalence numérique |
| `skfolio/skfolio` | BSD-3-Clause | 2 695 | 2026-12-02 | optimisation de portefeuille, contraintes | **Non intégré** | Couvre l'allocation avancée, hors du chemin critique de la découverte ; candidat pour une phase ultérieure (contraintes de risque) |
| `dcajasn/Riskfolio-Lib` | BSD-3-Clause | 4 639 | 2026-11-04 | CVaR, HRP, contraintes | **Non intégré** | Dépendances lourdes (C++/cvxpy) ; HRP existe déjà dans `src/engine/portfolio.js` |
| `trevorstephens/gplearn` | BSD-3-Clause | 1 901 | 2026-08-14 | programmation génétique symbolique, opérateurs protégés, parsimonie | **Idées, réimplémentées** | La GP est réécrite en JS pur avec opérateurs protégés, simplification algébrique et Pareto taille/qualité |
| `deap/deap` | **LGPL-3.0** | 6 466 | 2026-04-17 | `creator`, `toolbox`, sélection NSGA-II | **Rejeté pour le code** | LGPL-3.0 : copie et dérivation incompatibles avec la politique du dépôt ; NSGA-II réimplémenté (tri non dominé + crowding) |

## 3. Synthèse des décisions

- **Code copié : aucun.** Aucun fichier de ces dépôts n'a été recopié ; seules
  des idées d'architecture et des définitions mathématiques publiques ont été
  réimplémentées et testées.
- **Licences bloquantes** : GPL-3.0 (backtrader), LGPL-3.0 (deap), Commons
  Clause (vectorbt), EULA (StockSharp).
- **Licences permissives mais stack incompatible** : Qlib, tsfresh, Optuna,
  MLflow, alphalens, pyfolio, scikit-learn, statsmodels, TA-Lib, gplearn —
  Python/pandas/Cython contre un runtime Node sans dépendance.
- **Écartés pour l'instant, pas condamnés** : skfolio, Riskfolio-Lib
  (allocation avancée) ; ils redeviendraient pertinents si le périmètre
  s'étend à l'optimisation de portefeuille sous contraintes.

## 4. Ce que cette matrice ne prouve pas

- Aucune comparaison de performance n'a été faite entre nos modules et ces
  dépôts : les exécuter demanderait d'installer Python, pandas et leurs
  dépendances, qui ne font pas partie du runtime Node actuel. Ce choix d'intégration n'est pas une impossibilité technique d'évaluer Python séparément.
- Les nombres d'étoiles ne mesurent ni la qualité du code ni la validité
  statistique des méthodes.
- Les idées reprises (successive halving, NSGA-II, FDR, HAC, PBO) sont des
  méthodes publiées ; les implémentations sont indépendantes et testées, mais
  elles ne bénéficient pas de la revue de code de ces projets.

## 5. Vérification au niveau des sources (clones superficiels, 2026-12-03)

Les huit dépôts ci-dessous ont été clonés avec `git clone --depth 1` dans un
répertoire temporaire, **sans installation, sans exécution de leur code et sans
copie dans le dépôt**. Les fichiers sources ont été ouverts directement. Les
commits sont ceux des clones ; les dates de push API du tableau ci-dessus
peuvent différer (autres branches).

| Dépôt | Commit cloné | Fichiers sources inspectés | Constat |
| --- | --- | --- | --- |
| `microsoft/qlib` | `5435523` (2026-10-08) | `qlib/workflow/task/gen.py` (`RollingGen`, `task_generator`), `qlib/data/dataset/handler.py` (`DataHandler`), `qlib/data/ops.py` (`Rolling`, `Ref`), `examples/benchmarks/LightGBM/workflow_config_lightgbm_Alpha158.yaml` | MIT confirmé. Les workflows utilisent bien la cible `Ref($close, -2) / Ref($close, -1) - 1`, qui exclut le mouvement déjà réalisé avant l'exécution : c'est le même alignement que notre `executionLag = 1`. Rolling et recorder confirment l'intérêt d'une séparation tâches/runs, sans reprise de code. |
| `polakowo/vectorbt` | `16eae93` (2026-11-28) | `LICENSE.md`, `vectorbt/portfolio/base.py` (`Portfolio`, `from_signals`) | Licence **Apache-2.0 + Commons Clause** confirmée dans le texte (« right to Sell » exclu). Séparation signaux/portefeuille confirmée ; non-OSI, donc idées seulement. |
| `blue-yonder/tsfresh` | `655cddf` (2026-11-30) | `tsfresh/feature_selection/relevance.py` (`calculate_relevance_table`, `fdr_bh`/`fdr_by`), `selection.py`, `transformers/feature_selector.py` | MIT confirmé. La sélection repose bien sur des p-values de pertinence puis Benjamini-Hochberg/Yekutieli ; notre pipeline IC/HAC → FDR suit la même logique, sans les extracteurs pandas. |
| `optuna/optuna` | `a2b99b2` (2026-11-30) | `optuna/pruners/_successive_halving.py`, `optuna/pruners/_median.py`, `optuna/study/study.py` (`Study.optimize`), `optuna/storages/_rdb/models.py` | MIT confirmé. Successive halving et stockage relationnel confirmés. Notre implémentation reste déterministe et SQLite, sans reprendre TPE ni le code async. |
| `mlflow/mlflow` | `6e9bca3` (2026-12-03) | `mlflow/store/artifact/artifact_repo.py`, `mlflow/store/artifact/cli.py`, `mlflow/server/auth/sqlalchemy_store.py` | Apache-2.0 confirmé. Le modèle runs/params/métriques/artefacts et le store SQL confirment le choix d'un registre local ; aucun serveur ni client MLflow n'est nécessaire ici. |
| `trevorstephens/gplearn` | `0390aea` (2026-01-11) | `gplearn/_program.py` (fitness, `parsimony_coefficient`), `gplearn/functions.py` (opérateurs protégés), `gplearn/tests/test_functions.py` | BSD-3-Clause confirmé. Opérateurs protégés et pénalité de parcimonie confirmés ; notre GP reprend ces principes avec simplification et front de Pareto, sans code copié. |
| `HKUDS/Vibe-Trading` | `b997a1d` (2026-12-03) | `agent/backtest/`, `agent/cli/commands/execution.py`, `live.py`, `paper_trade.py`, `agent/tests/` | MIT confirmé. Le dépôt contient une chaîne d'exécution live/paper et des connecteurs ; ces chemins sont explicitement hors périmètre ici. Seules les idées de journalisation et de séparation proposition/évaluation sont retenues. |
| `TauricResearch/TradingAgents` | `121265d` (2026-11-25) | `src/agents/`, `src/engine/`, `src/tools/`, `specs/agents/` ; recherche de tests | Apache-2.0 confirmé. Aucun fichier de test trouvé dans le clone ; architecture de rôles/débats non déterministe, inadaptée à une validation statistique reproductible sans harnais supplémentaire. |

Portée de cette vérification : six dépôts ont fait l'objet d'une lecture de
fichiers sources ciblés ; pour Vibe-Trading et TradingAgents, les preuves
supplémentaires ci-dessus portent sur les licences et l'arborescence, et non
sur une revue complète de leurs implémentations. Les autres entrées restent
une présélection documentaire/métadonnées et ne constituent pas une revue
source exhaustive de tous les candidats demandés. Le point le plus
utile pour ce dépôt est la convention de cible de Qlib, qui a directement
motivé la correction d'alignement `executionLag` dans `data.js`, `features.js`
et les plis de purge.

## 3. OPERATION OVERDRIVE — 2026-12-21

47 dépôts proposés évalués ; source de vérité structurée : `docs/oss/evaluation-2026-12-21.json`
(publiée dans le vault : une note `DEPOT--*` par dépôt dans `16_Technique`). Code lu au commit
indiqué pour 12 d'entre eux (clones superficiels). Lean est désormais **porté** (statistiques), et
non plus « idées seulement » ; Qlib passe des idées au **portage** d'Alpha158.

| Décision | Dépôts |
|---|---|
| Intégré | lightweight-charts (vendorisé), shellcheck, actionlint, zizmor, gitleaks, OSV-Scanner, Trivy, Semgrep (audit), Dependabot |
| Porté avec attribution | Qlib (Alpha158, analytique IC), Lean (statistiques de portefeuille et de transactions), yfinance (qualité des historiques) |
| Idées réimplémentées | backtesting.py, vectorbt (formules seulement : AGPL / Commons Clause), litellm (routeur LLM), OpenBB (inventaire d'API, AGPL), public-apis, Scorecard (critères CI), Syft (SBOM), Playwright (contrôles navigateur) |
| Écarté (motif dans le JSON) | FinRL, ECharts, Plotly, visx, AOS, Motion/Framer Motion, GSAP, react-three-fiber, drei, shadcn/ui, Tailwind, axios, FastAPI, Supabase, sh, detect-secrets, Grype, Checkov, Ruff, Bandit, mypy, pytest, pre-commit, SonarQube, Commitizen, semantic-release |
