# Benchmarks avant / après

- **Date** : 2026-12-02 (Phases 2 et 8 du plan en dix phases)
- **Mise à jour** : 2026-12-03 — §7 ajouté (robustesse multi-DGP, données
  réelles, calibration, estimateurs de volatilité, validation VaR) et §3.1/§3.3
  corrigés. **Les §1 à §6 décrivent un banc à graine unique ; lire §7 avant
  d'en tirer une conclusion.**
- **Commande** : `npm run benchmark:algorithm` (ou `--json`)
- **Reproductibilité** : seed 20261202, données 100 % synthétiques, aucune
  donnée de marché réelle.

## 1. Méthode et deux comparaisons distinctes

Deux choses changent entre l'état initial et l'état final du banc :

1. **Les métriques ajoutées** (MAE, RMSE, hit rate, stabilité, par régime,
   Sharpe/Sortino/Calmar) — *neutres* : vérification par contrôle neutre : le
   banc avec le DGP d'origine et les nouvelles métriques reproduit le
   `/tmp/baseline-bench.json` **à l'identique** (seul `generated_at` et les
   nouveaux champs diffèrent ; 0 écart sur toutes les métriques existantes).
2. **La correction du DGP** (P0-1) — *volontairement non neutre* : le
   `volatilityPath` à trois régimes est désormais réellement injecté dans les
   prix. Le marché synthétique est plus dur (les régimes existent vraiment).

Par conséquent :

- **Comparaison primaire** : ancienne règle vs règle v2 *dans la même exécution*
  (même marché, même échantillon) — c'est la mesure valide des améliorations.
- **Comparaison avant/après d'exécution** : les chiffres du banc d'origine
  restent documentés (§2) mais ne sont pas comparables en absolu à ceux du
  banc corrigé — le marché a changé, pas seulement le modèle.

## 2. Avant (DGP d'origine, `/tmp/baseline-bench.json`)

846 prévisions à 90 séances, 41 fenêtres d'allocation.

| Mesure | Ancienne règle | v2 |
|---|---|---|
| Couverture P10–P90 | 91,73 % | 82,51 % |
| Pinball | 3,9266 | 3,9675 |
| Interval score | 57,5175 | 56,3793 |
| Largeur | 51,5556 | 43,6572 |
| Volatilité réalisée | 26,978 % | 22,362 % (HRP) |
| Drawdown maximal | −14,67 % | −12,616 % |
| Contribution risque max | 33,423 % | 31,689 % |

## 3. Après (DGP à régimes réels — comparaison dans la même exécution)

### 3.1 Prévision (846 prévisions, horizon 90 séances)

| Mesure | Ancienne règle | v2 | Δ / lecture |
|---|---|---|---|
| Couverture P10–P90 (cible 80 %) | 51,18 % | **64,66 %** | +13,5 pts vers la cible |
| Interval score (↓ mieux) | 75,76 | **65,79** | −13,2 % |
| Pinball (↓ mieux) | 5,207 | **4,851** | −6,8 % |
| Largeur P10–P90 | 31,29 % | 39,43 % | +26 % — coût d'une couverture honnête |
| MAE sur P50 (↓ mieux) | 16,09 | **15,95** | −0,9 % |
| RMSE sur P50 (↓ mieux) | 19,51 | **19,45** | −0,3 % |
| Taux directionnel | n/a¹ | **56,15 %** | 846 appels directionnels |
| Stabilité (écart demi-échantillon) | 5,44 pts² | 8,75 pts | 60,28 % → 69,03 % |

¹ L'ancienne règle fixe P50 = prix de référence : elle n'émet aucun appel
directionnel (`hit_rate_pct = null`, jamais 0).
² Stabilité de l'ancienne règle à lire avec son niveau : 48,46 % → 53,90 %,
c'est-à-dire *stable dans la sous-couverture*. Un écart faible autour d'un
mauvais niveau n'est pas une vertu.

**Couverture par régime (v2)** — la mesure demandée pour les changements de régime :

| Régime | n | Couverture v2 | Interval score |
|---|---|---|---|
| Calme (0–40 % du calendrier) | 180 | 47,22 % | — |
| Modéré (40–70 %) | 384 | 72,40 % | — |
| Stress (70–100 %) | 282 | 65,25 % | — |

Lecture honnête : le modèle **sous-couvre en régime calme** (47 %) — la
volatilité EWMA glisse vers le bas mais la bande construite avant la transition
reste trop étroite pour la suite — et couvre mieux dès que la volatilité
monte. C'est exactement le genre de faiblesse que l'injection de régimes rend
visible et que l'ancien DGP masquait.

> **Correction (2026-12-03, voir §7.1).** Ce tableau porte sur **une seule
> graine**. Sur 12 graines indépendantes, la couverture calme moyenne est
> **77,5 %** (47,2 % à 98,3 %), compatible avec la cible : la « sous-couverture
> en régime calme » n'est **pas** une propriété du modèle mais un aléa de cette
> réalisation. Le vrai défaut est le **changement de régime non annoncé**
> (σ sous-estimée de 40 % quand l'horizon chevauche une transition).

**Calibration walk-forward** (inchangée, défauts `CAL_*` conservés) :
couverture 69,74 % mais interval score **78,32** (pire que 65,79 sans
calibration) et RMSE 21,20 (pire que 19,45). 11 configurations de
`CAL_TARGET`/`CAL_LOCATION_MULT`/`CAL_SCALE_MULT` testées : toutes dégradent
l'interval score vs non-calibré. **Aucune amélioration calibration n'est
revendiquée** — les défauts restent à 0,8 / 1,0 / 1,0.

### 3.2 Allocation (41 fenêtres de 90 séances, 6 stratégies)

| Stratégie | Volatilité | Drawdown | Dispersion RC | RC max | Rendement ann. | Sharpe | Sortino | Calmar |
|---|---|---|---|---|---|---|---|---|
| Ancienne (gloutonne EW) | 25,645 % | −15,389 % | 6,982 | 32,286 % | 6,687 % | 0,352 | 0,768 | 2,252 |
| EW même sélection¹ | 25,645 % | −15,389 % | 6,982 | 32,286 % | 6,687 % | 0,352 | 0,768 | 2,252 |
| HRP même sélection¹ | 24,035 % | −14,359 % | 10,693 | 38,171 % | 7,291 % | 0,424 | 0,896 | 2,519 |
| **v2 HRP contraint** | **23,225 %** | **−13,997 %** | 9,421 | **30,957 %** | **7,633 %** | **0,427** | **0,901** | **2,531** |
| Inverse-volatilité² | 24,511 % | −14,862 % | **0,797** | 17,738 % | 5,862 % | 0,330 | 0,738 | 2,283 |
| Contribution égale (ERC)² | 24,348 % | −14,786 % | **0,000** | **16,670 %** | 5,834 % | 0,334 | 0,744 | 2,271 |

¹ « Même sélection » isole l'effet de l'allocation de l'effet de sélection :
la différence ancienne→v2 n'est pas un biais de sélection de titres.
² Règles simples de référence (Vibe-Trading, MIT) ajoutées à la prédation de
code : elles posent la question « l'HRP bat-il des règles gratuites ? ». La
réponse sur ce banc : le Sharpe est le plus élevé avec HRP, mais les règles
simples égalisent les contributions au risque (dispersion ≤ 0,8 pt, RC max
16,7 % exacte pour 6 actifs) à turnover quasi nul — voir §3.3.

**Δ ancienne règle → v2** : volatilité −9,4 %, drawdown +9 % (moins profond),
rendement annualisé +14,1 %, **Sharpe +21,3 %, Sortino +17,3 %, Calmar +12,4 %**,
RC maximale −4,1 %.

**Contre-indication documentée** : la dispersion des contributions de risque
*augmente* (6,98 → 9,42, +34,9 %) alors que la RC maximale et la volatilité
baissent — comme déjà noté à l'§10 d'ALGORITHM.md. Aucun indicateur unique ne
résume la qualité d'une allocation.

### 3.3 Significativité des écarts (test de permutation + IC bootstrap)

Méthodes adaptées de Vibe-Trading (**MIT**, `agent/backtest/validation.py`),
codées dans `scripts/benchmark-algorithm.js` — couche de mesure uniquement.
Tirages déterministes (seed 20261202), champs additifs (contrôle neutre :
0 écart sur les métriques existantes).

**Prévision — permutation appariée bilatérale** (signes, 2 000 tirages,
correction Monte-Carlo +1 ; 846 paires v2−ancien, même exécution) :

| Métrique | Δ moyen (v2 − ancien) | p | Verdict |
|---|---|---|---|
| Interval score | −9,971 | **0,0005** | écart distinguishable du bruit |
| Pinball | −0,356 | **0,0005** | idem |
| MAE | −0,140 | **0,029** | idem (seuil 5 %) |
| Couverture (0/1) | +0,135 | **0,0005** | idem — la couverture change bien |

**Allocation — IC bootstrap percentile 95 % du Sharpe moyen** (2 000
résamples avec remise, 41 fenêtres) :

| Stratégie | Moyenne | IC 95 % |
|---|---|---|
| Ancienne (gloutonne EW) | 0,352 | [−0,226 ; 0,888] |
| v2 HRP contraint | 0,428 | [−0,157 ; 0,974] |
| HRP même sélection | 0,424 | [−0,181 ; 0,945] |
| Inverse-volatilité | 0,330 | [−0,200 ; 0,841] |
| Contribution égale (ERC) | 0,334 | [−0,215 ; 0,877] |

> **Correction (2026-12-03, voir §7.1).** Les quatre p-values de prévision
> ci-dessus sont **invalides** : 846 paires ne sont pas 846 observations
> indépendantes (horizon 90 séances, pas de 5 → 17 recouvrements par
> observation ; 6 titres partagent un facteur marché). Avec des blocs de dates
> contiguës, la p-value médiane sur 12 graines passe de 0,005 à **0,37**.
> L'écart d'interval score reste réel mais n'est **pas** établi significatif.

**Lecture honnête** : les IC des cinq stratégies **se recouvrent
largement** — sur 41 fenêtres, l'écart de Sharpe entre l'ancienne règle et
v2 n'est **pas** distinguishable du bruit à ce seuil de confiance, et les
règles simples sont tout aussi indistinguables. Les
gains de Sharpe/Sortino/Calmar du §3.2 sont des écarts de moyennes
observés, pas des différences statistiquement établies. C'est exactement
l'usage prévu de ces méthodes : ne pas surinterpréter un banc de 41
fenêtres. Les écarts de **risque** (volatilité, drawdown, RC max) et
d'**interval score** restent les conclusions solides.

### 3.4 Turnover et walk-forward (mesures ajoutées par la prédation)

**Turnover entre fenêtres consécutives** — convention Vibe-Trading (MIT),
`0,5 × Σ|w_t − w_{t−1}|`, première fenêtre exclue :

| Stratégie | Turnover moyen |
|---|---|
| Ancienne (gloutonne EW) | 0,1375 |
| HRP même sélection | 0,2225 |
| **v2 HRP contraint** | **0,0820** |
| Inverse-volatilité | 0,0048 |
| Contribution égale (ERC) | 0,0049 |

L'HRP contraint divise par 1,7 le churn de l'ancienne règle ; les règles
simples, elles, sont quasi statiques (17 fois moins de turnover que l'HRP).
Le turnover est un coût caché : sur données réelles, chaque unité de
`0,5 × Σ|Δw|` se paie en frais.

**Walk-forward à 5 fenêtres chronologiques** (concept Vibe-Trading, MIT,
`agent/validation.py`) — couverture P10–P90 par fenêtre :

| Modèle | Fenêtres | Couverture par fenêtre (%) | Consistance¹ |
|---|---|---|---|
| Ancienne règle | 5 | 47,1 / 32,4 / 81,2 / 25,3 / 70,5 | 40 % |
| v2 | 5 | 50,0 / 56,5 / 85,3 / 39,4 / 92,8 | 40 % |
| v2 calibré | 5 | 47,7 / 60,0 / 97,7 / 44,7 / 99,4 | 40 % |

¹ Fraction des fenêtres dont la couverture tient la cible moins 10 points
(≥ 70 %). **Résultat honnête** : l'écart de moitiés (8,8 pts) masquait une
hétérogénéité temporelle bien plus forte — la couverture v2 oscille de 39 %
à 93 % selon la fenêtre, et aucun des trois modèles ne dépasse 2 fenêtres
sur 5 au-dessus du seuil. La stabilité temporelle reste un point ouvert
(`LIMITATIONS-ROADMAP.md`), maintenant *mesuré* au lieu d'estimé.

### 3.5 Rendement : prudence méthodologique

Les rendements, Sharpe, Sortino et Calmar ci-dessus sont calculés sur
**séries synthétiques déterministes**. Ils servent à comparer des stratégies
*entre elles* sur un même échantillon, pas à prétendre à une performance. La
règle de la mission reste : **ne jamais sélectionner uniquement sur le
rendement historique** — le banc impose le couple (risque, rendement) et les
métriques de couverture avant tout.

## 4. Comparatif de backtests

| Comparaison | Résultat |
|---|---|
| Ancienne règle vs v2 (même exécution) | v2 gagne sur couverture, interval score, pinball, MAE, RMSE ; largeur supérieure (attendu) |
| Allocation gloutonne vs HRP contraint (même sélection) | HRP meilleur sur les 4 métriques de risque et les 4 métriques rendement/risque |
| EW vs HRP (mêmes titres) | Isole l'allocation : HRP améliore vol, DD, Sharpe, Sortino, Calmar |
| Calibration vs non-calibration | **La calibration perd** sur l'interval score et la RMSE — défauts inchangés |
| Stabilité par régime | Nouvelle mesure : sous-couverture en régime calme identifiée |

## 5. Timing et régression

| Étape | Avant | Après |
|---|---|---|
| `npm test` | 82/82, 41,1 s | 92/92 (2026-12-02) → **225/225** (2026-12-03) |
| Benchmark | 12,2 s | ~15 s (2026-12-02) → **3,3 s** après le correctif O(n² log n) de `buildMarketFeatures` (sortie bit-identique) |
| `npm run verify:all` | vert | **vert** (lint, contrats, tests, build, smoke) |
| Benchmark neutre (DGP figé) | — | **identique au baseline** (contrôle) : 8 clés additives, 0 retrait, 0 modification |

## 6. Ce qui n'est pas démontré

- Aucune rentabilité réelle, aucun avantage de marché (données synthétiques).
- Aucun gain de calibration (prouvé négatif, documenté).
- Aucune amélioration de la scorecard production (non étendue — voir
  `LIMITATIONS-ROADMAP.md`).
- ~~La couverture < 80 % en régime calme reste ouverte~~ — **rectifié** :
  artefact de graine unique (§3.1, §7.1).

---

## 7. Validation indépendante (2026-12-03)

Les §1 à §6 reposent sur **un marché synthétique, une graine, 846 prévisions
dépendantes**. Cette section les confronte à des preuves indépendantes.
Rapports complets : `docs/benchmarks/*.json`. Détail des défauts : `AUDIT-2026-12-03.md`.

### 7.1 Robustesse multi-DGP — `scripts/benchmark-robustness.js`

12 graines (20261202 + i·7919), horizon 90, pas 5, 2 000 tirages, blocs de
18 dates contiguës. Couverture en % (moyenne ± écart-type [min ; max]) :

| Famille de DGP | Couverture v2 | Couverture ancien | IS v2 | IS ancien | v2 gagne | p(bloc) < 0,05 | p(bloc) médiane |
|---|---|---|---|---|---|---|---|
| Régimes | 72,1 ± 11,3 [52,6 ; 87,7] | 63,6 ± 11,6 [46,1 ; 81,1] | 74,40 ± 29,87 | 79,55 ± 33,06 | 10/12 | 1/12 | 0,37 |
| GARCH(1,1) | 80,8 ± 4,9 | 80,9 ± 5,9 | 42,97 ± 17,36 | 42,84 ± 18,67 | 3/12 | 2/12 | 0,53 |
| Sauts (Merton) | 74,9 ± 7,2 | 75,7 ± 10,4 | 60,58 ± 7,71 | 60,70 ± 8,78 | 5/12 | 2/12 | 0,56 |

**Conclusion** : l'avantage de v2 sur l'ancienne règle est **propre au DGP à
régimes** et n'est significatif dans aucune famille. Les p-values naïves du
§3.3 (0,0005) surestiment la certitude d'un facteur ~75.

Couverture par régime (moyenne sur 12 graines, DGP à régimes) :

| Modèle | Calme | Modéré | Stress | Dispersion (écart-type sur 12 graines) |
|---|---|---|---|---|
| v2 | 77,5 | 71,8 | 69,0 | ± 11,3 |
| Ancien | 77,4 | 63,7 | 54,8 | ± 11,6 |
| v2 calibré (walk-forward) | 78,5 | 77,4 | 80,6 | **± 5,1** |

La calibration walk-forward **stabilise la couverture** sous changements de
régime (écart-type divisé par 2,2) mais **dégrade l'interval score** sous GARCH
(47,38 contre 42,97) et sous sauts (65,19 contre 60,58). Elle n'est pas
activée par défaut.

### 7.2 Premier banc sur données réelles — `scripts/benchmark-real-data.js`

`plotly/datasets` `all_stocks_5yr.csv` (MIT), 498 titres, 2013-02-08 →
2018-02-07, sha256 `6aea253c…`. Horizons **non chevauchants**, 2 000 tirages.

| Horizon | Dates | Couverture v2 [IC 95 %] | IS v2 | IS ancien | ΔIS | p(bloc) | Direction P50 |
|---|---|---|---|---|---|---|---|
| 30 j | 33 | 82,14 % [78,4 ; 85,6] | 28,40 | 30,84 | −2,40 | **0,001** | 46,5 % |
| 90 j | 11 | 82,53 % [75,7 ; 87,2] | 49,11 | 55,61 | −6,35 | 0,146 | 47,1 % |
| 180 j | 5 | 84,19 % [80,6 ; 87,5] | 70,66 | 92,06 | −21,05 | 0,455 | 45,3 % |

- Sur données réelles, v2 **couvre légèrement plus que la cible** (82-84 %
  pour 80 %) et bat l'ancienne règle à tous les horizons ; l'écart n'est
  significatif qu'à 30 jours (puissance insuffisante à 90 et 180 j).
- Le **taux directionnel du P50 est inférieur au hasard** (45-47 %) : avec un
  score composite nul, la dérive neutre produit un biais baissier systématique.
  C'est la manifestation mesurée du défaut A7 (score composite jamais validé).
- **Biais de survivance** : seuls les titres présents dans l'indice fin 2018
  figurent. Ces chiffres sont optimistes et non généralisables.

### 7.3 Calibration walk-forward sur données réelles

| Horizon | Couverture calibrée | Couverture v2 | IS calibré | ΔIS | p(bloc) |
|---|---|---|---|---|---|
| 30 j | 80,92 % | 82,14 % | 28,432 | +0,023 | 0,93 |
| 90 j | 82,14 % | 82,53 % | 48,068 | −1,087 | 0,53 |

Neutre sur l'intervalle score ; rapproche la couverture de la cible à 30 j.
Combiné à §7.1 : la calibration est un **stabilisateur de couverture sous
régimes**, pas une amélioration de précision. Défauts inchangés.

### 7.4 Expérience : 8 estimateurs de volatilité alternatifs — aucun retenu

Mêmes variables, même projection ; seule la volatilité change. EWMA λ 0,94 /
0,90, volatilité longue 780 j, réversion vers la moyenne ρ = 0,97 / 0,98,
HAR-RV, GARCH(1,1), plancher conservateur. ΔIS vs v2 (négatif = mieux) :

| Terrain | Meilleur candidat | ΔIS | p | Verdict |
|---|---|---|---|---|
| Réel 30 j | v2 (référence) | — | — | EWMA, GARCH et plancher **significativement moins bons** (p ≤ 0,004) |
| Réel 90 j | réversion ρ = 0,97 | −0,66 | 0,22 | non significatif |
| Réel 180 j | réversion ρ = 0,97 | −0,54 | 0,31 | non significatif |
| Régimes × 12 | plancher | −0,97 (moy.) | 2 gains / 1 perte sig. | non robuste |
| GARCH × 12 | EWMA 0,94 / longue 780 j | −0,27 | 2/12 sig. | contredit par le réel 30 j |
| Sauts × 12 | HAR | −0,59 | 1/12 sig. (en défaveur) | non robuste |

**Décision** : estimateur v2 conservé. Un estimateur qui gagne sur un DGP et
perd sur les autres n'est pas une amélioration.

### 7.5 Validation du modèle de risque — `src/engine/riskModel.js`

VaR historique glissante (250 j, 95 %) confrontée aux rendements réalisés,
désormais exposée dans `methodology.risk_metrics.var_model_validation` :

| Série de test | Dépassements | Attendus | Kupiec p | Verdict |
|---|---|---|---|---|
| Gaussienne iid, σ = 1,2 % (1 250 obs.) | 58 | 62,5 | 0,55 | modèle accepté (zone verte) |
| Volatilité × 5 en cours d'échantillon | 90 | 62,5 | 0,0008 | modèle **rejeté** — détecte l'inadéquation |

Test de non-fuite : un choc en position `t` n'entre pas dans la VaR jugée en `t`.

### 7.6 Performance

| Mesure | Avant | Après |
|---|---|---|
| `buildMarketFeatures` (600 lignes) | 11,41 ms/appel | **1,66 ms** (×6,9) |
| Banc réel 30 j (498 titres, 2 000 tirages) | 191,0 s | **33,0 s** |
| Banc réel 90 j | 61,2 s | **10,6 s** |
| Banc réel 180 j | 27,6 s | **4,7 s** |
| Benchmark historique | 12,0 s | **3,3 s** |

Sortie bit-identique : SHA-256 identique sur 35 jeux de variables ; interval
score et couverture du banc réel inchangés au quatrième décimale.

### 7.8 Valeur prédictive du tilt de score composite — `scripts/experiment-signal.js`

> **Correctif 2026-12-21** : les exactitudes équilibrées par modèle ci-dessous lisaient le sens d'appel du
> modèle `neutre` pour tous les modèles (défaut corrigé). Les taux de réussite globaux et les tests de
> permutation ne sont pas affectés. Mesure corrigée, sur la base parisienne (10 ans) et avec IC par blocs :
> `docs/DIRECTION-REPORT-2026-12-21.md`.

Le banc évalue `compositeScore = 0`. En production, quand seules les cotations
sont disponibles, la couche 6 est la seule active : le score vaut
`clamp(mom30 × 5, ±0,85)` et la couverture `0,137`. Effet **isolé** de ce tilt
(mêmes variables, même couverture), 498 titres, horizons non chevauchants :

| Horizon | ΔIS (tilt) | p | Δ taux directionnel | p | IC de rang | p (signe par blocs) | Base haussière |
|---|---|---|---|---|---|---|---|
| 30 j | +0,213 | 0,097 | +5,8 pts | 0,0075 | +0,001 | 0,97 | 59,0 % |
| 90 j | +0,011 | 0,97 | +11,1 pts | 0,0039 | +0,043 | 0,42 | 64,2 % |
| 180 j | +0,316 | 0,50 | +12,8 pts | 0,0625 | +0,037 | 0,63 | 65,9 % |

Le taux directionnel progresse significativement, **mais** :

| Contrôle | Résultat à 30 j |
|---|---|
| IC de rang tilt → rendement | +0,001 (p 0,97) : aucun classement |
| Dates haussières (26) — exactitude équilibrée | 45,9 → 54,1 % avec le tilt |
| Dates baissières (7) — exactitude équilibrée | **57,2 → 49,7 %** : l'effet s'inverse |
| Règle triviale « toujours haussier » | 59,0 % — au-dessus de tous les modèles |

Sur DGP synthétiques sans momentum (3 familles × 12 graines), l'IC moyen vaut
+0,005 / +0,016 / −0,000 et l'exactitude équilibrée bouge de +1,7 / +2,2 /
−2,4 pts : un monde sans signal produit des écarts de même ampleur.

**Conclusion de l'expérience du 2026-12-03** : le gain directionnel est un
artefact de la dérive haussière du marché, pas une valeur prédictive.
`compositeScore = 0` est justifié dans le banc ; à cette date, aucune
modification de production n'était appliquée.

**Mise à jour du 2026-12-14** : la couche `secteur` de production a été
neutralisée par ADR-013. Elle utilisait le momentum individuel du titre et
n'est pas réactivée tant qu'un signal sectoriel relatif n'a pas passé une
validation indépendante.

### 7.9 Contraintes de risque des stratégies — trois défauts corrigés

| Défaut | Avant | Après |
|---|---|---|
| A11 — cible de drawdown | 5 % de drawdown max → plafond de position **45,5 %** ; 35 % → 21 % | 5 % → **21 %** ; 35 % → 45,5 % |
| A12 — corrélation de sélection | appariement par indice : +1 sur un couple dont la corrélation réelle est −1 | dates communes : −1, aucune pénalité |
| A13 — plafond publié | plafond demandé publié (21 %) alors que 25 % appliqués | plafond effectif publié + limitation explicite |

Tests : `tests/34-strategy-constraints.test.js` (3 tests ; ils échouent contre
le comportement antérieur).

### 7.10 Ce qui reste non démontré

- Tout avantage **prédictif directionnel** : le score composite n'est jamais
  mesuré (§A7) et le P50 est biaisé à la baisse sur données réelles.
- Toute robustesse en marché baissier : la fenêtre réelle 2013-2018 est un
  bull market ; les DGP synthétiques ne sont pas des marchés.
- Les écarts réels non significatifs à 90/180 j **ne démontrent pas** l'absence
  d'écart (11 et 5 blocs indépendants).
- Aucun résultat ne constitue un conseil en investissement.

### 7.11 Banc synthétique du simulateur événementiel — `scripts/benchmark-simulation.js`

Objet : vérifier de bout en bout le nouveau simulateur (causalité, coûts,
walk-forward, baselines, régimes, bootstrap). **Ce n'est pas un résultat de
marché** : le DGP est synthétique, les OHLC sont dérivés des clôtures et le
volume est constant. Rapport complet : `docs/benchmarks/event-simulation-synthetic.json`.

- Données : 6 actifs, 572 séances (2020-01-02 → 2022-03-11), graine 20261202,
  empreinte `38d825f62e31593f…` (SHA-256 complet dans le JSON).
- Coûts de base : 5 bps de frais + 5 bps de slippage, participation ≤ 10 %,
  poids ≤ 50 %, taux sans risque 0 (choix explicite du banc).
- Walk-forward : 4 plis, 200 séances d'apprentissage, 80 de test, embargo 5,
  fenêtre expansive.

| Stratégie | Rendement plein échantillon | Sharpe | Max DD | Rendement OOS chaîné | Sharpe OOS | Max DD OOS |
|---|---:|---:|---:|---:|---:|
| Achat-conservation équipondéré | 13,95 % | 0,253 | −37,04 % | −2,32 % | −0,067 | −36,73 % |
| Équipondération mensuelle | 14,23 % | 0,259 | −36,64 % | −2,41 % | −0,070 | −36,79 % |
| Momentum 63 j top 2 absolu | 42,60 % | 0,796 | −15,73 % | 17,47 % | 0,558 | −17,20 % |
| Inverse-volatilité 63 j | 9,86 % | 0,199 | −34,69 % | −1,40 % | −0,044 | −34,82 % |

Sensibilité aux coûts de l'équipondération mensuelle :

| Scénario | Rendement | Frais | Turnover |
|---|---:|---:|---:|
| Zéro | 14,45 % | 0 | 169,93 % |
| Base | 14,23 % | 83,10 | 170,52 % |
| Élevé (25 bps + 25 bps + 1 fixe, volume 2 %) | 13,27 % | 562,78 | 170,98 % |

Le bootstrap par blocs (20 séances, 500 tirages) de l'équipondération donne un
rendement médian de 12,63 %, IC 95 % **[−32,44 % ; +121,33 %]** : l'incertitude
d'échantillonnage est très large et interdit de conclure à une supériorité.

**Lecture** : sur ce DGP particulier, le momentum top 2 fait mieux que les
baselines, y compris hors échantillon. Cela **ne démontre pas** une prime de
momentum exploitable : un seul DGP, pas de test de significativité entre
stratégies, OHLC/volume simplifiés, pas de marché réel. Le résultat sert de
contrôle de bon fonctionnement et de point de comparaison pour de futures
expériences multi-DGP.

## 8. Moteur de découverte (2026-12-03)

Banc : `npm run benchmark:discovery` (`scripts/benchmark-discovery.js`),
résultats bruts dans `docs/benchmarks/discovery-benchmark-2026-12-03.json`.

### 8.1 Conditions de mesure

| Élément | Valeur |
| --- | --- |
| Node.js | v22.22.3 |
| Processeur | Intel Xeon @ 2.60 GHz, **2 cœurs** |
| RAM totale | 3 940 Mo |
| Plateforme | linux 6.1.158+ |
| Panels | synthétiques déterministes (`src/engine/discovery/synthetic.js`), aucune donnée de marché |
| Mesures | meilleur temps sur 1 à 3 répétitions, graines fixées, RSS relevé en fin de section |
| Empreinte du run | `42a61e1795daa903` (hash des résultats hors RSS) |

Ce banc mesure des **coûts de calcul** et un **taux de calibration
statistique**. Il ne mesure aucune performance de marché.

### 8.2 Variables : avant / après optimisation

Le calcul des variables était en O(n × fenêtre) avec allocation par fenêtre.
Réécriture en O(n) (sommes préfixes pour les moments, files monotones pour les
extrêmes, entropie de permutation incrémentale, séries dérivées mémoïsées) et
équivalence numérique vérifiée contre les implémentations naïves (écart max
< 1e-9, aucun décalage de `null`).

| Mesure (20 symboles × 400 barres = 8 000 barres, 93 variables) | Avant | Après | Facteur |
| --- | ---: | ---: | ---: |
| Durée totale des variables | 15 414,7 ms | **136,0 ms** | **×113,3** |
| Barres/s | 519 | 58 815 | ×113,3 |
| Valeurs de variable/s | 48 266 | 5 469 834 | ×113,3 |
| Variable la plus coûteuse | `parkinson_126` : 2 289,9 ms | `spectral_entropy_64` : 52,2 ms | ×43,9 |

Les deux mesures proviennent du même banc, avant puis après la réécriture
(l'« avant » est le premier passage enregistré de `scripts/benchmark-discovery.js`,
conservé dans l'historique du dépôt).

### 8.3 Modèles d'arbres : avant / après

Profilage isolé (6 000 lignes × 10 variables, `RandomForestModel` 20 arbres
profondeur 6, `GradientBoostingModel` 20 arbres profondeur 3) :

| Modèle | Avant | Après | Facteur |
| --- | ---: | ---: | ---: |
| Forêt aléatoire | 12 607 ms | **157 ms** | **×80** |
| Gradient boosting | 5 286 ms | **113 ms** | **×47** |

Causes : splits par tri complet à chaque nœud et `splice` O(n²) pour
l'échantillonnage du boosting. Remplacés par des histogrammes de quantiles
précalculés (une passe par nœud) et un Fisher-Yates partiel O(n).

Contrôle de qualité (2 000 lignes non linéaires, `sin(2a) + b²`) :

| Modèle | R² test |
| --- | ---: |
| Ridge (α = 0,01) | 0,022 |
| Forêt aléatoire (40 arbres) | 0,687 |
| Gradient boosting (60 arbres) | 0,709 |

La vitesse n'a donc pas dégradé la qualité : les arbres restent nettement
meilleurs que la régression linéaire sur une relation non linéaire, et la
reproductibilité à graine fixe est testée.

### 8.4 Mise à l'échelle du panel et caches

| Panel | À froid | Cache chaud | Lignes/s (froid) | RSS |
| --- | ---: | ---: | ---: | ---: |
| 10 symboles × 500 j (5 000 barres) | 198,3 ms | 80,3 ms | 25 219 | 169,8 Mo |
| 25 symboles × 500 j (12 500 barres) | 453,0 ms | 230,0 ms | 27 594 | 213,0 Mo |
| 50 symboles × 500 j (25 000 barres) | 783,0 ms | 587,1 ms | 31 929 | 483,6 Mo |

Le débit par ligne est quasi linéaire ; le RSS croît avec le nombre de séries
mémoïsées (le cache LRU est borné, mais les matrices de variables du jeu de
données restent en mémoire).

Deux caches distincts sont mesurés :

- **Cache de variables** (LRU par dataset × variable × symbole) : un second
  passage sur le même panel coûte 80,3 ms au lieu de 198,3 ms (×2,5), et sert
  directement la reprise d'une campagne.
- **Cache de criblage** (tests univariés par pli × variable, plafonds séparés
  par type d'entrée) : il évite de retester les mêmes variables d'un candidat à
  l'autre. Avec un plafond commun de 256 entrées, le cache était thrashé
  (279 entrées nécessaires pour 93 variables × 3 plis) ; les plafonds séparés
  ont supprimé ce comportement.

### 8.5 Matrice partagée vs recalcul par candidat

Cinq candidats sur un panel de 8 000 barres et 51 variables :

| Approche | Durée totale | Par candidat |
| --- | ---: | ---: |
| Matrice de variables partagée + cache | **364,3 ms** | 73 ms |
| Recalcul complet de la matrice par candidat | 994,0 ms | 199 ms |

**Gain ×2,73**. C'est le principal levier d'échelle : sans matrice partagée,
chaque essai paye l'extraction complète.

### 8.6 Évaluation et backtest

| Mesure | Valeur |
| --- | --- |
| Évaluation d'un candidat (9 000 lignes, 3 plis, sélection incluse) | moyenne **300,7 ms** |
| Débit correspondant | **199,6 candidats/min** (moyenne) |
| Backtest (25 symboles × 500 séances, rebalancement) | 54,9 ms → **227 803 barres/s** |

La moyenne est tirée par les candidats à large pool (75–93 variables) : le
criblage corrèle chaque variable candidate aux variables déjà retenues. Les
candidats à pool étroit (2–12 variables) descendent à 60–110 ms.

### 8.7 Calibration statistique (détection vs faux positifs)

Protocole identique dans les deux blocs : cible alignée sur l'exécution
(`executionLag = 1`), fenêtre de validation disjointe (30 % du développement),
walk-forward purgé/embargoé, FDR BY, PSR/DSR avec tous les essais, PBO, White
reality check, holdout **non consommé**. 16 symboles × 420 séances, budget 8
candidats, 3 plis de recherche, 3 plis de validation.

Bloc A — configuration par défaut (horizon 5, portefeuille long-only) :

| Monde | Graines | Expériences | Détections statistiques | Validations | Faux positifs / détection |
| --- | --- | ---: | ---: | ---: | ---: |
| Sans signal | 1–5 | 75 | 0 | 0 | **0 %** |
| Signal lag-2 injecté | 31, 32 | 30 | 4 | 1 | **50 %** (1/2 runs) |

Bloc B — configuration alignée sur le signal (horizon 1, portefeuille
long-short, coûts 3 + 1 bp) :

| Monde | Graines | Expériences | Détections statistiques | Validations | Faux positifs / détection |
| --- | --- | ---: | ---: | ---: | ---: |
| Sans signal | 1–3 | 45 | 0 | 0 | **0 %** |
| Signal lag-2 injecté | 31, 32 | 30 | 4 | 2 | **100 %** (2/2 runs) |

Lecture honnête :

- Le filtre ne valide **aucun** candidat sur 8 runs sans signal (0/8 runs,
  0/120 expériences) : pas de faux positif observé sur cet échantillon.
- Le générateur injecte une autocorrélation de **lag 2**, et non de lag 1 :
  avec une exécution au close suivant, un signal de lag 1 porte sur un
  mouvement déjà réalisé avant l'entrée. Les cibles sont désormais calculées
  sur la fenêtre réellement captable.
- Le signal est détecté statistiquement dans les deux blocs, mais la
  **validation économique** (`portfolio_positive_after_costs`) n'aboutit
  qu'une fois sur deux en horizon 5 / long-only : un IC positif ne suffit pas
  à produire un Sharpe positif après coûts.
- En configuration alignée (horizon 1, long-short), les deux runs de signal
  produisent un candidat validé, toujours sans faux positif sur les runs nuls.
- Ces taux portent sur 2 graines de signal : ils vérifient le mécanisme de
  calibration, pas une puissance statistique générale.

### 8.8 Ce que ces mesures ne montrent pas

- Aucune exécution sur données de marché réelles n'est incluse ici ; le banc
  « données réelles » (§7.2) concerne le moteur prévisionnel, pas la découverte.
- Les débits sont ceux d'une machine à **2 cœurs** ; aucune parallélisation
  multi-processus n'est implémentée, donc aucun gain de cœur n'est revendiqué.
- Le « million d'expériences » n'est pas atteint : à 199,6 candidats/min en
  moyenne, une campagne de 10 000 évaluations prend ≈ 50 minutes de calcul pur,
  avant validation indépendante. Toute extrapolation au-delà est une
  projection, pas une mesure.
- La calibration porte sur 12 runs synthétiques (8 nuls, 4 avec signal) :
  0/8 faux positifs ne prouve pas un taux de faux positifs nul, seulement
  l'absence d'observation sur cet échantillon. Les taux de détection reposent
  sur 2 graines de signal par bloc.
