# ADR-003 : Modèle 7 couches, shrinkage bayésien Discord et recalibration bornée

- **Statut** : Accepté
- **Date** : 2026-12-01

## Contexte
Les recommandations doivent éviter l'arbitraire, le sur-apprentissage sur petits échantillons et le biais de popularité communautaire.

## Décision
- 7 couches pondérées (25 / 12 / 15 / 15 / 10 / 13 / 10 %) à décroissance exponentielle propre à chaque couche.
- Discord : shrinkage bayésien vers 0,5 (`p̂ = (k + 20×0,5) / (n + 20)`), exclusion totale des contributeurs à `n < 20`, plafond individuel à 0,40 de la couche 7, et garde-fou imposant une rétrogradation en `surveiller` si Discord > 35 % sans corroboration d'une couche dure (1, 2 ou 6).
- Recalibration des poids : strictement bloquée tant que `n < 30` prévisions résolues dans le régime courant ; bornée à ±0,03 par cycle dans `[0,05 ; 0,35]`.
