# ADR-019 — Retrait de l'appel directionnel acheter/vendre (TD-001)

- **Date** : 2026-12-21
- **Statut** : accepté
- **Périmètre** : `src/engine/validator.js` (`applyDirectionalGate`), `src/engine/pipeline.js` (étage 5),
  `src/config.js` (`DIRECTIONAL_SIGNAL_VALIDATED`), rapport `docs/DIRECTION-REPORT-2026-12-21.md`

## Contexte

L'étage de décision transformait la médiane P50 en action : `acheter` si P50 ≥ +4 % et confiance
≥ 0,55, `vendre` si P50 ≤ −4 %. Le rapport du 2026-12-21 (528 titres parisiens, 10 ans, point-in-time,
bootstrap par blocs de dates) montre que le sens de P50 ne bat ni le hasard (exactitude équilibrée
50,3 / 50,2 / 50,0 % à 30 / 90 / 180 jours, IC incluant 50 %) ni la meilleure règle constante. Le
« taux de réussite » de 54-56 % vient de ce que la médiane d'une distribution asymétrique est
mécaniquement sous le cours de référence quand la volatilité domine la dérive.

Un appel d'achat ou de vente affiché à l'utilisateur sur cette base n'est pas défendable.

## Décision

- Par défaut, `acheter` et `vendre` deviennent `surveiller`, avec `directional_gate.reason` et
  `directional_gate.original_action` dans la recommandation (traçabilité).
- La fourchette P10–P90, la confiance et les scénarios restent publiés : leur calibration est mesurée.
- Réactivation : `DIRECTIONAL_SIGNAL_VALIDATED=true` seulement avec un rapport qui satisfait le critère
  de sortie de TD-001 (exactitude équilibrée dont l'IC à 95 % par blocs exclut 50 %, données horodatées
  sans fuite, périodes baissières incluses, comparaison à une règle triviale).

## Conséquences

- Les recommandations existantes ne sont pas recalculées ; les nouvelles n'émettent plus d'appel
  directionnel non validé.
- Le garde-fou Discord reste appliqué avant ce garde-fou ; les deux motifs sont conservés.
- Le registre public des prévisions présente toujours le taux de réussite à côté de la meilleure règle
  constante et de l'exactitude équilibrée.
