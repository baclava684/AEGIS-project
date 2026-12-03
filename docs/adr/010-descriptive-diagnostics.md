# ADR-010 : Diagnostics descriptifs strictement non décisionnels

- **Statut** : Accepté
- **Date** : 2026-12-02

## Contexte

Le diagnostic d'audit (Phase 1) a relevé l'absence totale de détection d'anomalies
statistiques, de divergences prix/fondamentaux, de signaux contradictoires et de
tendances fondamentales dans `src/engine/` : les volumes étaient stockés et lus
sans jamais être analysés, la table `earnings` n'était interrogée qu'en
`LIMIT 1` (aucune tendance possible), et aucun seuil de z robuste n'existait.
La mission exige ces détections sans pour autant transformer le score composite
en boîte noire : toute nouvelle source de signal non validée expérimentalement
augmenterait le risque de sur-optimisation (interdiction de modifier le
comportement de production sans validation).

## Décision

Créer un module purement descriptif `src/engine/diagnostics.js` exposant six
diagnostics, avec les garanties suivantes :

1. **Aucun lien vers le calculateur de score.** Le module n'importe ni le
   pipeline, ni le moteur de prévision, ni `addLayer` ; un test
   (`tests/21-diagnostics.test.js`) vérifie statiquement cette rupture. Aucun
   diagnostic n'entre dans `composite_score`, dans les contributions de couches
   ou dans la décision `acheter/vendre/conserver`.
2. **`applicable: false` au lieu d'une conclusion sans donnée.** Chaque
   diagnostic renvoie un booléen `applicable` ; `false` signifie « donnée
   insuffisante pour conclure » et jamais « rien à signaler ». Les valeurs
   manquantes restent `null` (convention AGENTS.md), jamais 0.
3. **Exposition à trois niveaux** (additifs, non intrusifs) :
   - `artifacts.stages.analysis.diagnostics` — objet complet pour l'API et la
     relecture humaine ;
   - `forecast.epistemic.diagnostics` — persisté avec la prévision
     (`epistemic_json`) pour l'audit temporel ;
   - `model_json.diagnostic_flags` — drapeaux ASCII compacts
     (`volume_anormal`, `signes_contradictoires`, …) pour l'interrogation
     machine.
4. **Seuils explicites et documentés** : z robuste ≥ 3,5 (MAD normalisé),
   minorité de contradiction ≥ 25 % du poids total, momentum 63 j ≥ 5 % pour
   la divergence, PER < 15 ou rendement ≥ 4 % pour la sous-valorisation,
   variation ≥ 5 % pour la tendance des résultats (≥ 3 publications exigées).
5. **Pureté** : aucune lecture de base de données, aucune mutation des entrées
   (vérifié par snapshot JSON dans les tests).

## Conséquences

- Les diagnostics sont visibles dans l'artefact d'analyse, la note épistémique
  et `model_json`, donc exploitables par un humain ou un outil de revue sans
  jamais fausser un score.
- Le gain est l'**observabilité** : un analyste voit qu'un volume est anormal,
  que les couches se contredisent ou que les résultats se dégradent, et en
  décide. Ce n'est pas un avantage statistique démontré — il n'est pas présenté
  comme tel.
- Toute évolution future qui ferait entrer un diagnostic dans le score devrait
  d'abord être validée expérimentalement (scorecard, OOS) dans un ADR distinct,
  conformément à l'interdiction de modifier le comportement de production sans
  validation.
