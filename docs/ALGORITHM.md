# Moteur algorithmique v2 — prévision, calibration et allocation

Ce document décrit les méthodes effectivement exécutées par Méridien. Il ne
promet aucune performance de marché : il documente ce qui est calculé, ce qui
n'est **pas** calculé, et comment chaque résultat reste falsifiable.

Les modules concernés sont :

| Module | Rôle |
|---|---|
| `src/engine/statistics.js` | Primitives pures : quantiles, Student-t, EWMA, pertes de prévision, drawdown, ratio d'Omega, bootstrap déterministe. |
| `src/engine/forecasting.js` | Variables de marché, distribution prédictive, scénarios, régime à hystérésis, explicabilité. |
| `src/engine/calibration.js` | Calibration probabiliste (Platt), fiabilité, calibration d'intervalle conditionnée au régime. |
| `src/engine/portfolio.js` | Covariance rétrécie, HRP, règles de référence (inverse-volatilité, contribution égale), taux de diversification, contraintes de position/secteur, contributions au risque. |
| `src/engine/recalibration.js` | Recalibration bornée des sept couches (pondération temporelle et bayésienne). |
| `src/engine/backtest.js` | Reconstitution historique, rééquilibrage, coûts, métriques de risque (dont Omega), bootstrap par blocs. |
| `src/engine/learning.js` | Résolution, leçons, scorecard enrichie, contrat historique `recalibrateWeights`. |

## 1. Invariants non négociables

1. **Provenance avant calcul.** Seules les clôtures attestées (`close_verified_at`,
   `close_verification`) et les résultats attestés (`hasVerifiedOutcome`) alimentent
   les estimateurs. Les lignes de démonstration, legacy incertaines ou non attestées
   sont exclues ou explicitement dégradées.
2. **Aucune fuite temporelle.** Toute prévision à la date `t` n'utilise que des
   observations dont l'horodatage est antérieur ou égal à `t`. La calibration
   n'utilise que des prévisions dont la **date de résolution** est antérieure à
   la date d'émission de la nouvelle prévision.
3. **Aucune imputation silencieuse.** Une valeur manquante reste `null` ; elle
   n'est jamais remplacée par zéro, par la moyenne ou par une performance fictive.
   Elle réduit la couverture ou la qualité, jamais la franchise du résultat.
4. **Bornes explicites.** Toute grandeur calibrée est bornée et son impact est
   consigné (`model.calibration_weight`, `interval_scale_applied`, résidus de
   contraintes, etc.).

## 2. Variables de marché (`buildMarketFeatures`)

- Déduplication par date, tri chronologique, fenêtre glissante de 260 séances.
- Priorité aux clôtures attestées dès qu'il en existe au moins 20 ; sinon repli
  explicitement étiqueté `all_available_degraded`.
- Rendements **logarithmiques**, winsorisés à 2,5 %/97,5 % pour les estimateurs
  robustes, conservés bruts pour l'EWMA et le risque de queue.
- Volatilité annualisée : mélange `0,55 × EWMA(λ=0,965) + 0,30 × long terme
  (winsorisé 1 %/99 %) + 0,15 × MAD robuste`, borné dans `[5 %, 150 %]`.
  L'EWMA capte les changements de régime ; le long terme évite l'effondrement
  sur une fenêtre calme ; le MAD résiste aux valeurs aberrantes.
- Tendance : régression linéaire sur le logarithme des 63 dernières clôtures,
  pente annualisée bornée, `r²` conservé comme mesure de structure.
- Momentum 21/63/126 séances, momentum 63 ajusté du risque, drawdown depuis le
  plus haut, autocorrélation d'ordre 1, excès de kurtosis.
- Qualité `q ∈ [0,1]` : échantillon, taux d'attestation, sources de confiance,
  fraîcheur (décroissance exponentielle sur 10 jours), régularité calendaire ;
  pénalités explicites pour données de démonstration ou legacy incertain.
- Régime descriptif (`haussier`, `baissier`, `stress`, `neutre`, `indetermine`)
  qui n'est **jamais** utilisé comme vérité : il accompagne l'analyse et ne
  déclenche aucune action à lui seul. Il exige une volatilité réellement mesurée.
  **Hystérésis de Schmitt** (adaptée de Vibe-Trading, MIT) : le stress est
  déclaré dès que le chemin lissé de volatilité franchit 38 % dans la fenêtre,
  et n'est levé que sous 30 % — la bande morte [30 %; 38 %[ supprime le
  va-et-vient sur le seuil. Le seuil ponctuel (snapshot ≥ 38 %) et le drawdown
  ≥ 20 % restent des déclencheurs indépendants ; un régime jamais entré dans
  le chemin reste `neutre`. Aucune donnée future n'est lue : le chemin est
  rétrograde (moyenne glissante non centrée).

## 3. Distribution prédictive à queues épaisses

À l'horizon `h` (en séances), avec `σ_h = σ_annuelle × √(h/252)` :

```
mu = [ tanh(1,6 × score) × 0,11 × (h/90)^0,72
     + pente_annualisée × (h/365,25) × 0,25 × r² × (0,35 + 0,65 q)
     − 0,25 × ρ₁ × dernier_rendement ]
     × multiplicateur_de_régime
     × (0,30 + 0,70 q) × (0,45 + 0,55 couverture)
   + log(1 + biais_de_localisation)
   − 0,5 σ_h² × (0,5 + 0,5 q)          # traîne de volatilité
```

- **Student-t plutôt que normale** : les degrés de liberté sont estimés sur
  l'excès de kurtosis des rendements journaliers (`12 − 1,5 × kurt`, borné
  `[4, 24]`), puis **augmentés avec l'horizon** (`6 + 1,6√h`) car l'agrégation
  temporelle rapproche les quantiles centraux de la loi normale. Les queues
  extrêmes restent épaisses ; l'intervalle P10–P90 n'est plus artificiellement
  rétréci par une kurtosis journalière inapplicable à 90 séances.
- **Mise à l'échelle par la variance** : `s = σ_h √((ν−2)/ν)`, de sorte que la
  Student-t ait la même variance que le processus modélisé.
- **Incertitude de paramètre** ajoutée en quadrature :
  `σ_h² × (0,04 + 0,32(1−q) + 0,18(1−couverture) + 0,15·[volatilité non mesurée])`.
- **Correction d'intervalle empirique** (voir §4) : `[p10, p90]` est élargi ou
  prudemment resserré, jamais au-delà de 10 %.
- `p50 = référence × e^mu` ; niveaux arrondis et strictement ordonnés même sur
  les très petits prix.
- **`mean_return_pct` ≠ P50** : `mean_return_pct` est la moyenne **log-normale**
  `e^(mu + σ²/2) − 1` — un moment apparié, pas l'espérance exacte de la
  Student-t prédictive (dont la fonction génératrice n'existe pas, les queues
  étant plus lourdes que la log-normale). `p50` est la médiane du modèle
  (`référence × e^mu`). Les deux chiffres répondent à des questions différentes
  et ne sont jamais interchangés ; la projection en euros (`expected_return_pct`)
  suit la médiane, pas la moyenne log-normale.
- Scénarios : probabilités issues de `P(rendement > 0)` de la Student-t décalée,
  pondérées par la qualité, normalisées à 1 et bornées individuellement.
- **Confiance** : `0,40 × heuristique(qualité, couverture, leçons)
  + 0,60 × P(direction correcte)` issue de la distribution, puis appliquée au
  calibrateur de Platt si l'échantillon est suffisant. La confiance n'est donc
  plus un score arbitraire : elle est reliée à la probabilité que le signe de la
  prévision soit correct.

## 4. Calibration empirique sans fuite

- Pondération temporelle : demi-vie **240 jours** (`exp(−ln2 × âge / 240)`).
- **Calibrateur de Platt régularisé** : `P(direction) = σ(a·logit(p) + b)`,
  ajusté par Newton amorti avec régularisation vers l'identité `(a,b)=(1,0)`,
  rétrécissement final `n/(n+25)` et identité imposée en dessous de 20
  observations. Les probabilités restent dans `(0,001 ; 0,999)`.
- Diagnostics : Brier, log-loss, compétence de Brier face au taux de base,
  ECE/MCE, courbe de fiabilité par tranches.
- **Calibration d'intervalle** : sur les prévisions déjà résolues, on mesure
  l'erreur standardisée `|réalisé − p50| / demi-largeur`. L'échelle est le
  quantile pondéré à 80 % ; elle est bornée dans `[0,9 ; 3]` (jamais plus de 10 %
  de resserrement) et rétrécie vers 1 selon `n_eff/(n_eff+20)`.
  - **Asymétrie de prudence** : élargir est traité comme moins risqué que
    resserrer ; le resserrement est réduit (facteur 0,4) et plafonné à 10 %.
  - **Conditionnement au régime** : chaque échantillon est pondéré par la
    similarité entre sa volatilité implicite (déduite de sa largeur P10–P90) et
    la volatilité courante, avec un noyau exponentiel de largeur 0,45 en log.
    Un échantillon issu d'un régime très différent ne dicte plus l'échelle.
- **Hiérarchie de portée** : `ticker_horizon` si au moins 20 résultats du même
  couple valeur/horizon, sinon `regime` si au moins 30 dans le régime, sinon
  `global`. La portée utilisée est exposée dans `forecast.calibration_scope`.

## 5. Sélection et allocation hiérarchique du risque (HRP)

0. **Sélection diversifiée** : classement multifactoriel robuste (z-scores
   médiane/MAD, couverture explicite des facteurs absents), puis sélection
   gloutonne pénalisée par la concentration sectorielle **et** par la
   corrélation moyenne avec les titres déjà retenus. La corrélation n'est
   calculée que sur la queue commune des rendements attestés ; sans historique,
   aucune pénalité n'est inventée. Les diagnostics de sélection sont conservés.
1. **Alignement strict** des dates : les rendements de covariance ne sont
   calculés que sur les séances communes aux valeurs retenues.
2. **Covariance rétrécie** vers sa diagonale (25 % par défaut) pour stabiliser
   les petits échantillons ; la matrice est rendue définie positive sur la
   diagonale.
3. **HRP** : distance `√((1−ρ)/2)`, clustering agglomératif par lien simple,
   quasi-diagonalisation, bissection récursive par variance inverse.
   Repli `inverse_volatility_fallback` si moins de 5 observations communes.
4. **Inclinaison par score** : `w_i × exp(1,0 × z_i × 0,55)` avec `z` borné,
   atténuée selon le niveau de risque, puis mélange 85/15 avec l'inverse-volatilité.
5. **Contraintes** : plafond par position et par secteur, appliqués par
   **projections alternées** sur l'intersection (simplexe ∩ bornes individuelles
   ∩ plafonds sectoriels). Les résidus finaux sont mesurés et exposés dans
   `constraint_residuals` ; une simple passe séquentielle pouvait auparavant
   laisser un secteur à 57 % pour une cible de 55 %.
6. **Diagnostics** : ordre HRP, poids HRP, nombre effectif de paris, HHI,
   contributions au risque, expositions sectorielles, volatilité estimée du
   portefeuille et comparaison à la cible (sans levier inventé), **taux de
   diversification** (`DR = moyenne(σ_i) / σ_p`, ≥ 1, issu de Vibe-Trading,
   MIT) et **poids inverse-volatilité de référence** sur le même échantillon —
   descriptifs, jamais cotés (ADR-010).
7. **Règles simples de référence** : `equalVolatilityWeights` (poids ∝ 1/σ)
   et `equalRiskContributionWeights` (itération multiplicative
   `w_i ← w_i · (V/n)/RC_i`, graine inverse-volatilité, arrêt à `max|RC_i −
   V/n| < 10⁻⁹` ou 500 itérations, repli inverse-volatilité assumé). Elles
   servent de jauge dans le benchmark : toute allocation avancée est jugée
   face à ces règles gratuites, pas seulement face à l'ancienne règle.

## 6. Recalibration des sept couches

- Blocage strict si `n < 30` résultats attestés dans le régime.
- Pondération temporelle (demi-vie 240 jours) **et** par la force du signal
  (`|direction| × intensité × sérieux × confiance de source`), sans double
  comptage de la direction.
- Précision rétrécie vers le taux de base : `(hits + 12 × taux_base) / (n_eff + 12)`.
- Ajustement borné à ±0,03 par cycle, poids maintenus dans `[0,05 ; 0,35]`,
  puis normalisation à somme **exactement** 1 par la méthode des plus forts
  restes (pas d'erreur d'arrondi résiduelle).
- Chaque couche expose `effective_observations`, `brier`, `brier_skill_score`,
  `calibration_error` ; le contrat historique `recalibrateWeights(db, options)`
  reste inchangé et délègue à cette implémentation.

## 7. Backtest et recalibrage

- Reconstitution sur clôtures attestées uniquement, dates communes.
- Rééquilibrage optionnel (`none`, `daily`, `monthly`, `quarterly`, `annually`)
  avec coût forfaitaire en points de base sur le turnover.
- Métriques : rendement total, CAGR (≥ 365 jours), volatilité annualisée
  (≥ 20 rendements réguliers), Sharpe si taux sans risque fourni, drawdown,
  Sortino, Calmar, VaR/CVaR historique, tail ratio, Ulcer index, meilleurs et
  pires jours, mois positifs, turnover.
- Bootstrap par blocs mobiles déterministe (graine dérivée de l'allocation et
  des dates) pour les intervalles de confiance à 90 %.
- Les limitations sont générées dynamiquement : dividendes non modélisés, coûts
  partiels, biais d'anticipation et de sélection, devises non converties,
  données de démonstration, volatilité de portefeuille au-dessus de la cible.

## 8. Scorecard enrichie

`computeCalibrationScorecard` conserve tous ses champs historiques et ajoute :

- `log_loss_mean`, `brier_skill_score`, `expected_calibration_error`,
  `maximum_calibration_error`, `base_rate`, `mean_probability` ;
- `calibration_curve` (courbe de fiabilité) ;
- `interval_metrics` : Pinball P10/P50/P90 normalisés, interval score de
  Gneiting–Raftery, largeur moyenne, couverture, cible 73–87 % ;
- `coverage_by_horizon` ;
- `layer_performance` : précision pondérée par la force du signal, rétrécie,
  avec statut `échantillon_insuffisant` en dessous de 10 signaux ;
- `windows` enrichis d'un log-loss par fenêtre 3/6/12 mois.

## 9. Benchmark reproductible

`node scripts/benchmark-algorithm.js [--json]` génère un marché synthétique
déterministe (Student-t, trois régimes de volatilité persistants injectés dans
les prix, bêtas hétérogènes) et compare les règles historiques aux règles v2.
Résultats (846 prévisions à 90 séances, 41 fenêtres d'allocation, seed 20261202) :

| Mesure | Ancienne règle | v2 | Lecture |
|---|---|---|---|
| Couverture P10–P90 (cible 80 %) | 51,2 % | 64,7 % | +13,5 pts vers la cible sur un marché à régimes |
| Interval score normalisé | 75,76 | 65,79 | −13 % (plus bas = meilleur) |
| Pinball normalisé | 5,207 | 4,851 | −7 % |
| Largeur moyenne P10–P90 | 31,3 % | 39,4 % | +26 % de largeur — le prix d'une couverture honnête |
| MAE sur P50 | 16,09 | 15,95 | Erreur absolue légèrement réduite |
| RMSE sur P50 | 19,51 | 19,45 | Erreur quadratique stable |
| Taux de direction (P50) | sans objet¹ | 56,2 % | L'ancienne règle n'émet aucun appel (P50 = référence) |
| Stabilité (écart demi-échantillon) | 5,4 pts | 8,8 pts | Couverture 60,3 % → 69,0 % entre moitiés |
| Couverture par régime (v2) | — | calme 47,2 % / modéré 72,4 % / stress 65,3 % | Le régime calme sous-couvre : la volatilité glisse |
| Volatilité réalisée du portefeuille | 25,65 % | 23,23 % | −9 % |
| Drawdown maximal moyen | −15,39 % | −14,00 % | +9 % (moins profond) |
| Rendement annualisé moyen | 6,69 % | 7,63 % | +14 % (séries synthétiques uniquement) |
| Sharpe moyen | 0,352 | 0,427 | +21 % |
| Sortino moyen | 0,768 | 0,901 | +17 % |
| Calmar moyen | 2,252 | 2,531 | +12 % |
| Contribution au risque maximale | 32,29 % | 30,96 % | −4 % |

**Règles simples de référence** (ajoutées à partir de Vibe-Trading, MIT, sur les
mêmes 41 fenêtres) :

| Règle | Sharpe | Dispersion des contributions | Turnover moyen entre fenêtres |
|---|---|---|---|
| Équipondération gloutonne (ancien) | 0,352 | 6,98 | 0,138 |
| HRP contraint (v2) | 0,427 | 9,42 | 0,082 |
| Inverse-volatilité | 0,330 | 0,80 | 0,005 |
| Contribution au risque égale (ERC) | 0,334 | 0,00 | 0,005 |

Lecture honnête : sur ce banc, l'HRP obtient le Sharpe le plus élevé **et** le
turnover le plus faible des règles « intelligentes », mais les règles simples
égalisent presque parfaitement les contributions au risque (dispersion ≤ 0,8 pt
contre 9,4) à turnover quasi nul. Les IC bootstrap 95 % des Sharpe se
recouvrent toutes (v2 [−0,157 ; 0,974], inv-vol [−0,200 ; 0,841],
ERC [−0,215 ; 0,877]) : **aucun écart de Sharpe n'est établi statistiquement**.
Le turnover entre fenêtres (0,5 × Σ|Δw|, convention Vibe-Trading) mesure la
frénésie de rééquilibrage : l'équipondération gloutonne tourne 1,7 fois plus
que l'HRP, et l'HRP tourne 17 fois plus que les règles quasi-statiques
(inverse-volatilité, ERC).

Le walk-forward à 5 fenêtres chronologiques (concept Vibe-Trading) expose la
couverture par fenêtre et un taux de consistance (fraction des fenêtres dont la
couverture tient la cible − 10 pts) : la stabilité temporelle est décrite
fenêtre par fenêtre, pas seulement par un écart de moitiés.

¹ L'ancienne règle fixe P50 au prix de référence : elle ne prédit aucune
direction, le taux de réussite est donc `null` (pas 0).

Ces chiffres proviennent de **données synthétiques** : ils mesurent la qualité
statistique des intervalles, la erreur sur P50 et la dispersion du risque, pas
une rentabilité. La calibration walk-forward reste défavorable sur ce banc
(coverage 69,7 % mais interval score 78,3 > 65,8 sans calibration) : les défauts
`CAL_*` sont donc laissés à leurs valeurs et cette limite est documentée
(`docs/BENCHMARKS.md`, `docs/LIMITATIONS-ROADMAP.md`).

## 10. Limites assumées

- Aucun modèle ne prévoit une rupture de régime non annoncée : la calibration
  peut retarder l'élargissement des bandes, d'où l'asymétrie de prudence.
- Les prévisions restent conditionnelles à la qualité des données disponibles ;
  une couverture de couches incomplète réduit la dérive, pas la franchise.
- HRP optimise la dispersion du risque, pas le rendement espéré ; l'inclinaison
  par score peut dégrader localement la parité de risque, ce qui est mesuré. Le
  benchmark montre d'ailleurs une dispersion des contributions plus élevée avec
  HRP (9,42 pts) qu'avec l'équipondération (6,98 pts), et bien plus élevée
  qu'avec les règles simples de référence (inv-vol 0,80 ; ERC 0,00), alors que
  la contribution maximale, la volatilité et le turnover baissent : aucun
  indicateur unique ne résume la qualité d'une allocation, et l'avantage Sharpe
  de l'HRP face aux règles gratuites n'est pas établi statistiquement (IC qui se
  recouvrent, `BENCHMARKS.md` §3.3).
- Le backtest est rétrospectif et souffre du biais d'anticipation ; il ne
  remplace ni un paper trading ni une validation hors échantillon réelle.
- Toute amélioration doit être jugée sur la scorecard (couverture, Brier,
  log-loss, Pinball) et non sur un unique résultat.
