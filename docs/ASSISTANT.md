# Assistant de stratégie intégré

Date : 15 décembre 2026 · migration `020_strategy_assistant` · cahier des charges §5.7.

## Avant / après

**Avant** : `POST /api/v1/strategies/propose` acceptait des contraintes structurées ; le laboratoire acceptait
des paramètres d'expérience. Aucun parcours conversationnel ne reliait une idée exprimée en langage courant
aux données, aux composants et aux expériences ; aucune conversation n'était conservée.

**Après** :

- `src/engine/assistant.js` (mode **déterministe**, aucun modèle de langage externe : `ENABLE_LLM=false` reste
  le défaut et aucun envoi de données à un tiers n'est ajouté) :
  - compréhension par mots-clés FR/EN : titres et secteurs **présents dans la base** seulement, exclusions,
    risque, horizon, perte maximale, familles d'hypothèses (momentum, retour à la moyenne, volatilité, dividendes) ;
  - données requises **mesurées** : cours et dividendes éligibles (démonstration/non vérifiés exclus et comptés),
    période couverte, seuil de 120 cours pour proposer une expérience ;
  - configuration proposée, hypothèses explicites, informations manquantes (valeurs par défaut signalées) ;
  - actions proposées (`save_strategy`, `run_experiment`) **jamais exécutées sans confirmation** ;
  - toute demande d'ordre réel ou de courtier est refusée (frontière d'exécution du projet).
- Exécution sur confirmation par les composants réels : `proposeStrategy` (stratégie enregistrée) et le moteur de
  recherche (`research.run`, données attestées seulement, quota de 4 lancements/heure, scope `research:run`).
  Réservation atomique (`running`) : une double confirmation n'exécute qu'une fois ; un refus de scope ou de quota
  laisse l'action confirmable.
- Persistance par clé : conversations, messages, actions et résultats (`assistant_*`), isolation stricte (404).
- API `/api/v1/assistant/*` (5 routes, `openapi.yaml`), page `/assistant` (sous-section de Stratégies), FR/EN.
- Correctif transversal : liens de contenu sans classe stylés globalement (le bleu par défaut du navigateur
  échouait au contraste AA en thème sombre).

## Vérification

- `node --test tests/64-assistant.test.js` : analyse (titre inconnu jamais inventé, exclusions, risque, horizon,
  perte max, familles, refus d'ordre), API 401/404 (isolation), cours de démonstration → aucune expérience,
  aucune sauvegarde avant confirmation, confirmation unique (409), stratégie réellement enregistrée,
  expérience refusée sans `research:run` puis toujours confirmable, refus, expérience **réellement exécutée** par
  le moteur (enregistrée dans `research_experiments`), audit.
- `tests/browser/assistant.cjs` : création de conversation, analyse, données insuffisantes signalées,
  confirmation refusée sans écriture puis acceptée, refus d'ordre réel ; axe WCAG 2.2 AA, 1440/390 px,
  thèmes clair et sombre — `docs/verification/assistant-browser.json`.

## Limites

- Compréhension par mots-clés : pas d'interprétation fine, pas de dialogue multi-tours (chaque message est
  analysé seul). Une intégration LLM optionnelle (narration seulement, désactivée par défaut) reste à décider.
- Pas d'import de message Discord dans l'assistant ; pas d'export de rapport de conversation.
- Une action restée `running` après un arrêt brutal n'est pas réexécutée automatiquement (visible, à relancer).
