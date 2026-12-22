# Test de confirmation — hypothèse et critère écrits avant le calcul

Écrit le 2026-12-22, après l'étude 2.0.0 (rangs de liquidité 1 à 40) et **avant** toute lecture des rangs 41 à 120.

- **Origine** : dans l'étude 2.0.0, les six méthodes issues des projets étudiés sont rejetées. `min_volatility` et `min_cdar`
  y montrent une volatilité plus basse. Ce constat a été fait après coup : il ne vaut pas preuve.
- **Hypothèse** : à exposition moyenne égale, elles réduisent la volatilité du panier équipondéré, sans rendement par unité
  de risque inférieur. Aucune hypothèse de rendement supérieur ni de repli plus faible.
- **Données** : deux univers disjoints de l'étude et entre eux, rangs 41–80 et 81–120. Même période, mêmes frais,
  mêmes paramètres, aucun réglage.
- **Critère**, à remplir sur **chacun** des deux univers :
  1. borne haute de l'écart de volatilité annuelle < 0, à 98,75 % (deux méthodes × deux univers), blocs de 20 séances ;
  2. ratio de Sharpe au moins égal à celui de la référence ;
  3. repli maximal plus faible, à exposition égale, dans au moins 60 % des périodes.
- **Limite connue** : même période que l'étude d'origine, donc mêmes crises. Ce n'est pas un test sur le futur.
