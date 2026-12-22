# ADR-020 — Décision, risque et simulation séparés

- **Date** : 2026-12-22
- **Statut** : accepté
- **Périmètre** : `src/engine/intelligence/`, `src/risk/`, `src/paper/`, `src/engine/validationStudy.js`,
  `src/engine/modelRegistry.js`, `src/routes/command.js`, migration 037

## Contexte

Le projet savait prévoir, calibrer et rejouer le passé. Il ne savait pas conclure « les preuves manquent », tenir un
portefeuille simulé durable, ni appliquer une limite de risque hors du moteur d'analyse. Les études du dépôt montrent
aussi qu'aucun signal directionnel n'est démontré (ADR-013, ADR-019).

## Décision

1. **Monolithe modulaire conservé.** Un seul processus Node et une seule base SQLite. Les calculs lourds tournent dans
   un fil séparé (`node:worker_threads`) : l'interface n'attend jamais une étude.
2. **Douze modules, un contrat** (`contract.js`). Chaque module rend un statut (`ok`, `unavailable`, `stale`,
   `invalid`), un score éventuel, une confiance et des preuves datées et sourcées. Quatre modules votent, huit donnent
   le contexte. Une sortie hors contrat devient `invalid` et n'est pas utilisée.
3. **Six conclusions**, dont cinq négatives. Un signal positif ne suffit pas : fraîcheur, couverture, contradiction,
   capacité prédictive démontrée, incertitude, écart net des frais et limites de risque sont contrôlés un à un.
   Une décision ne crée jamais d'ordre.
4. **Risque indépendant.** `evaluateOrder` ne reçoit ni score ni confiance ; un test vérifie que `src/risk/` n'importe
   aucun modèle. Une donnée manquante bloque un achat. Les bornes absolues sont dans `policy.js` : ni l'API ni un
   administrateur ne peuvent les dépasser. N'importe quel analyste peut arrêter ; seul un administrateur peut reprendre.
5. **Simulation uniquement.** Il n'existe aucun connecteur de courtage. Un ordre du jour J s'exécute au plus tôt à la
   séance suivante, sur une barre close, avec frais, glissement et part maximale du volume. Chaque séance est une
   transaction SQLite, donc une interruption reprend sans double exécution. Le rapprochement recalcule la trésorerie et
   les positions depuis le journal et arrête la simulation en cas d'écart.
6. **Registre de modèles à barrières.** Le statut vient de la mesure. Un modèle rejeté ne peut pas être activé, un modèle
   validé ne s'active que sur décision humaine, un modèle actif qui échoue est rétrogradé.

## Alternatives écartées

- **LEAN ou NautilusTrader comme moteur** : bons moteurs, mais autre langage, second jeu de données et passerelles vers
  des courtiers, donc surface inutile pour une simulation quotidienne. Voir `docs/oss/COMPARATIF-AEGIS-2026-12-22.md`.
- **Microservices** : une seule machine et un seul écrivain. Le coût d'exploitation dépasserait le gain.
- **Optimisation moyenne-variance** : rendements attendus non démontrés ; HRP et volatilité inverse suffisent.

## Conséquences

- Aujourd'hui aucune décision n'atteint « à essayer en simulation » : la prévision échoue à sa barrière
  (gain de Brier 0,0022 pour 0,01 requis). C'est le résultat voulu, pas une panne.
- Passer un jour en réel demanderait un nouvel ADR, un connecteur séparé, une revue de sécurité et de conformité.
