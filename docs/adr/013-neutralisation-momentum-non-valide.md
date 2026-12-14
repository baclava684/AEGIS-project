# ADR-013 — Neutralisation du momentum individuel non validé

- **Date** : 2026-12-14
- **Statut** : accepté
- **Périmètre** : couche 6 du pipeline de prévision

## Contexte

La couche nommée `secteur` calculait `mom30` à partir des cours du titre
analysé, puis affichait le nombre de pairs suivis sans comparer leurs
rendements. Elle n'était donc pas sectorielle. Le rapport de mesure
`docs/BENCHMARKS.md` §7.8 ne démontre pas de valeur prédictive robuste pour ce
tilt : l'IC de rang est proche de zéro aux trois horizons et l'effet
observé dépend de la dérive haussière du marché.

Ce signal entrait néanmoins dans le score composite de production et pouvait
influencer la prévision comme unique couche active lorsque les autres données
manquaient.

## Décision

La couche `secteur` est désormais marquée indisponible (`null`) dans le pipeline.
Elle est exclue du score et signalée dans `missing_layers`; les analyses qui
n'ont pas d'autre couverture suffisante restent donc explicitement dégradées.
Le diagnostic descriptif de momentum reste disponible séparément, mais ne
confirme pas un signal Discord ni une prévision.

La couche ne sera réactivée qu'après :

1. une mesure sectorielle réellement relative, bâtie à partir de séries
   comparables et disponibles à la date d'émission ;
2. une validation hors échantillon indépendante, incluant des périodes
   baissières et une comparaison contre une baseline simple ;
3. des tests de non-anticipation et une mise à jour de la documentation des
   limites et performances.

## Conséquences

- Le score composite et les prévisions peuvent changer par rapport aux versions
  précédentes ; les résultats historiques ne sont pas recalculés.
- La couverture baisse en l'absence d'autres couches valides, ce qui est
  préférable à présenter un momentum individuel comme une preuve sectorielle.
- Le garde-fou Discord ne peut plus être corroboré par cette couche absente ;
  les fondamentaux ou dividendes doivent suffire, sinon l'action est abaissée.
- Aucun ordre réel ou promotion automatique n'est introduit.
