# ADR-003 : Modèle 7 couches, shrinkage bayésien Discord et recalibration bornée

- **Statut** : Accepté
- **Date** : 2026-12-01
- **Évolution** : la couche secteur de production est neutralisée depuis le 2026-12-14 ; voir ADR-013.

## Contexte
Les recommandations doivent éviter l'arbitraire, le sur-apprentissage sur petits échantillons et le biais de popularité communautaire.

## Décision
- 7 couches pondérées (25 / 12 / 15 / 15 / 10 / 13 / 10 %) à décroissance exponentielle propre à chaque couche.
- Discord : shrinkage bayésien vers 0,5 (`p̂ = (k + 20×0,5) / (n + 20)`), exclusion totale des contributeurs à `n < 20`, plafond individuel à 0,40 de la couche 7, et garde-fou imposant une rétrogradation en `surveiller` si Discord > 35 % sans corroboration d'une couche dure (1, 2 ou 6).
- Recalibration des poids : strictement bloquée tant que `n < 30` prévisions résolues dans le régime courant ; bornée à ±0,03 par cycle dans `[0,05 ; 0,35]`.
- **Révision v2 (2026-12-02)** : la recalibration prend en compte la force du
  signal (`|direction| × intensité × sérieux × confiance de source`), une
  demi-vie de 240 jours et un rétrécissement bayésien vers le taux de base ; la
  normalisation est exacte (plus forts restes). Le forecast passe d'une normale
  à bande fixe ±1,28 σ à une Student-t EWMA avec agrégation d'horizon et
  calibration empirique conditionnée au régime. L'allocation passe d'un
  classement glouton équipondéré à un HRP contraint. Voir
  [docs/ALGORITHM.md](../ALGORITHM.md) et `scripts/benchmark-algorithm.js`.
