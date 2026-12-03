# Laboratoire de recherche quantitative

**Statut :** socle expérimental intégré, sans prétention de performance prédictive.
**Version :** `meridien-research-engine-1.0.0` · **Date :** 2026-12-03.

## 1. But et frontière de sécurité

Le moteur génère, échantillonne, teste, compare et conserve des facteurs de recherche. Il ne passe aucun ordre, n'écrit pas dans les prévisions de production, ne réentraîne pas le moteur de prévision et ne promeut jamais un facteur automatiquement. Une décision positive vaut uniquement **candidat pour revue humaine**.

Le moteur est volontairement borné. Il fournit un générateur symbolique déterministe, une recherche multi-fidélité, des méthodes de recherche de configurations discrètes et un registre SQLite durable. Il ne s'agit pas encore d'un cluster de calcul distribué ni d'un optimiseur capable d'exécuter des millions de backtests en un seul appel.

## 2. Données et espace des features

Modules : `src/engine/research/featureCatalog.js`, `expressions.js` et `validation.js`.

### Features quotidiennes

`buildMarketFeatureMatrix()` valide les dates et clôtures, neutralise un OHLC incohérent sans inventer les valeurs manquantes, impose une date de coupure et renvoie les données manquantes comme `NaN` (jamais comme zéro). Le catalogue décrit chaque feature : formule, sources, disponibilité, lookback, unité et hypothèses temporelles.

Parmi les variables calculées à la clôture `t` :

- rendement simple `C_t/C_(t-1)-1` et rendement logarithmique `ln(C_t/C_(t-1))` ;
- momentum `C_t/C_(t-w)-1` pour les fenêtres configurées ;
- volatilité réalisée, écart-type échantillonnal des rendements log sur `w` séances, non annualisé ;
- z-score du log-prix, drawdown depuis le plus haut glissant, RSI simple 14 séances ;
- z-score du log-volume et du log-turnover, variation de volume et `C × V` ;
- étendue OHLC `(H-L)/C` (proxy de range, **pas** un spread coté), ATR/close et ratio de volatilité 5/20.

Les fenêtres sont explicites, mais la génération ne se limite pas à ces indicateurs : les expressions AST composent les features disponibles en transformations et interactions nouvelles.

### Relations entre actifs et données d'événements

`buildCrossSectionalFeatureMatrix()` aligne les rendements par date, produit rendement relatif, rang transversal et corrélation glissante aux pairs. Il refuse de combler une observation absente par anticipation. Une conclusion transversale exige cependant un univers historique complet, sans biais de survivance, absent des données actuelles du projet.

`alignPointInTimeEvents()` porte une valeur publiée sur les séances suivantes. Une date de publication sans heure est exclue le jour même ; une date d'événement/période ne vaut pas date de disponibilité. Les événements historiques de résultats peuvent être inclus à la demande avec `include_point_in_time_events=true`, mais les révisions/vintages ne sont pas stockés : ces features sont donc marquées **non vintage-safe** et ne peuvent pas obtenir la décision de revue positive. Les périodes macro de la table actuelle ne sont pas utilisées comme dates de publication. Il n'y a pas de carnet d'ordres fiable ; aucun signal microstructurel n'est inventé.

## 3. Construction symbolique

`expressions.js` accepte un AST fermé (aucun `eval`, code utilisateur, réseau ou opérateur arbitraire) : `neg`, `abs`, `signed_log`, `tanh`, `rolling_zscore`, `lag`, `delta`, `add`, `sub`, `mul`, `safe_div`, `min`, `max`. Les arbres sont canonisés, hachés et évalués sur séries alignées ; une division par un quasi-zéro produit une valeur manquante.

`generateExpressionCandidates()` commence par les features de base, échantillonne des transformations et interactions de manière reproductible, puis construit éventuellement des expressions imbriquées. Le générateur ne matérialise pas l'espace cartésien. `estimateExpressionSpaceSize()` fournit une approximation de la taille syntaxique, qui peut compter des formules équivalentes et **ne signifie pas** que chaque formule a été évaluée.

## 4. Recherche et allocation du calcul

Modules : `search.js`, `tpe.js`, `engine.js`.

- grille cartésienne lazy et random search déterministe comme référence ;
- proposition TPE-like pour axes **discrets** : modèle lissé `p(x|bons)/p(x|mauvais)` ; ce n'est pas un optimiseur bayésien continu général ;
- générateur de mutations évolutionnaires pour des parents sélectionnés ;
- successive halving à budgets 25 %, 50 %, 100 %, `eta=3`, et évaluation approfondie des seuls candidats conservés ;
- déduplication exacte des configurations et élimination des signaux quasi identiques par corrélation des features et sorties.

L'API plafonne un appel à 250 candidats et quatre lancements par heure et par administrateur. Le service ne charge que les 10 000 observations les plus récentes par ticker. Le job autonome (128 candidats, un seul titre par passage) est **opt-in** par `ENABLE_RESEARCH_AUTORUN=true`, le dimanche à 22 h, et ne travaille qu'avec au moins 301 clôtures déclarées attestées. L'API locale autorise jusqu'à 1 000 candidats dans le service ; le générateur symbolique est borné à 1 000 000 d'éléments, mais cela ne rend pas ce volume calculable à coût raisonnable.

## 5. Validation scientifique et protections

Le facteur de référence est un signal univarié standardisé dont la direction est déterminée **uniquement sur l'historique d'entraînement**. Ce modèle minimal sert à tester l'information d'un facteur ; il ne constitue pas une architecture de portefeuille.

- Rendements cibles non chevauchants (`stride = horizon`) et coupure chronologique ; les labels dont la fin atteint le test sont purgés.
- Découpage par défaut : 50 % apprentissage initial, 30 % développement walk-forward à fenêtres expansives et 20 % test final verrouillé. Les budgets de successive halving ne changent que la portion du développement évaluée.
- Coût de rotation configurable en points de base, sensibilité 1×/2×/5×, comparaison cash, buy-and-hold et momentum simple.
- Rapport par fold et par régime de volatilité/tendance, corrélation du facteur, turnover, stabilité des folds et comparaison incrémentale au baseline momentum.
- Correction FDR Benjamini–Yekutieli (conservatrice sous dépendance arbitraire) des tests de screening et des finalistes ; Deflated Sharpe Ratio via probabilité de Sharpe et maximum attendu approximatif ; PBO via CSCV quand l'effectif et le nombre de finalistes le permettent.
- Le test HAC Newey–West utilise une référence normale asymptotique : c'est un diagnostic, pas une inférence parfaite pour petit échantillon. Le DSR et la PBO ne remplacent pas une réplication sur des données réellement indépendantes.

Un candidat ne peut être « candidat pour revue humaine » que si ses features sont point-in-time-safe, si les seuils de screening et de test verrouillé sont satisfaits, si le Sharpe net, la stabilité, le DSR, la PBO et le test incrémental contre momentum sont acceptables. Les échecs restent dans le registre. Réutiliser le même test final dans plusieurs expériences le contamine ; le moteur le signale, mais ne peut pas créer une nouvelle période de marché.

## 6. Registre permanent

Migration `007_quantitative_research` crée :

- `research_experiments` : ID, ticker, hypothèse, statut, version SHA-256 du jeu de données, cutoff, configurations et définitions de features utilisées, modèle/hyperparamètres, méthodes d'entraînement et de validation, benchmarks, statistiques, coût, décision, reproductibilité, erreur et auteur ;
- `research_feature_catalog` : catalogue courant des définitions mathématiques et exigences temporelles ;
- `research_candidate_results` : expression et définition exacte par expérience, étapes de fidélité, métriques de développement/OOS et décision ;
- `research_feature_evaluations` : historique de chaque feature par expérience.

Aucune expérience ni évaluation négative n'est purgée automatiquement. Les requêtes de liste sont paginées. Le SHA-256 couvre les barres ordonnées et, s'ils existent, les vecteurs et définitions des features additionnelles.

## 7. Lancement et consultation

Toutes les routes de recherche sont privées et exigent `admin:jobs` (ou une session disposant de ce scope) :

```http
POST /api/v1/admin/research/run
Content-Type: application/json
Authorization: Bearer <clé administrateur>

{"ticker":"AIR.PA","horizon":5,"candidate_limit":128,"costs_bps":10,"seed":20261203}
```

- `GET /api/v1/admin/research/experiments?limit=50&offset=0` liste les essais, y compris les échecs ;
- `GET /api/v1/admin/research/experiments/{id}` renvoie les candidats paginés ;
- `GET /api/v1/admin/research/features` affiche le catalogue et le nombre d'évaluations.

L'API est synchrone et plafonnée. Les données non attestées peuvent être utilisées en mode exploratoire uniquement (`allow_unverified=true`, jamais en production, sources seed/demo exclues). Elles sont explicitement marquées non validées. Le job périodique utilise uniquement les clôtures attestées et saute un titre insuffisamment documenté.

## 8. Capacité de calcul et choix techniques

Le socle est natif Node.js 22, SQLite et tableaux typés : zéro dépendance runtime. La base d'échantillons de Méridien (principalement clôtures quotidiennes single-asset) ne justifie pas pour l'instant une grappe Ray/Dask, un GPU ou une seconde pile Python. Polars/DuckDB pourraient aider sur des panneaux multi-actifs volumineux ; PyTorch/JAX seraient pertinents pour représentation auto-supervisée ou modèles séquentiels après constitution d'un dataset horodaté nettement plus large. Aucun de ces frameworks n'est branché, benchmarké ou prétendu opérationnel.

Un microbenchmark reproductible est disponible via `npm run benchmark:quant-research` : il évalue 128 candidats sur 10 000 barres synthétiques en mémoire (horizon 5, seed fixe). Dans le sandbox de développement, la passe features + validation a pris **2 237 ms** (`compute_cost_ms` ; hors génération des barres, lecture SQLite et attestation métier). C'est un repère local, non un SLA ni une mesure de performance financière ; aucun comparatif Polars/DuckDB/Ray n'est revendiqué faute de dataset réel multi-actifs.

Le prochain palier doit être précédé d'un benchmark reproductible du nombre de barres/features, du débit d'évaluation, de la mémoire et du coût de validation sur le corpus réel. Un exécuteur parallèle pourra remplacer le `map` local sans modifier les contrats d'expérience ; le calcul distribué, cache persistant/incrémental, hyperband multi-brackets, GBDT, modèles bayésiens calibrés et architectures profondes sont des travaux futurs.

## 9. Promotion

Le cycle est **GENERATE → SCREEN → WALK-FORWARD → LOCKED TEST → COMPARE → RECORD**. Une « candidate_for_human_review » n'est pas déployée. Toute promotion exige un nouveau jeu de données, une validation indépendante, une comparaison de modèle, une revue des coûts et une décision d'opérateur séparée. Aucun endpoint n'écrit dans `forecasts`, `layer_weights` ou les stratégies de production.
