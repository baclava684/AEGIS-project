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

## Import d'un message Discord collé (§5.8, 15/12/2026)

**Avant** : l'assistant n'acceptait que des idées rédigées ; un message Discord ne pouvait être examiné qu'en
copiant son texte comme une idée, sans conserver d'origine ni signaler ce qu'il affirme sans preuve.

**Après** : `POST /api/v1/assistant/imports/discord` (scope `write:analyses`, page `/assistant`, lien depuis
« Idées Discord ») crée une conversation dédiée.

- **Origine conservée** (migration 021, table `assistant_imports`) : texte original intégral (≤ 4 000
  caractères), lien du message s'il est fourni (seuls les liens `https://discord.com/channels/…/…/…` et
  variantes `ptb.`, `canary.`, `discordapp.com` sont acceptés), serveur, auteur et date de publication s'ils
  sont fournis — jamais devinés, sinon « Donnée manquante » —, date d'import et importateur toujours.
- **Aucun accès à Discord** : rien n'est lu sur un serveur, le lien n'est jamais ouvert, les liens cités dans le
  message sont affichés comme texte non cliquable. Les deux voies d'ingestion automatique restent le bot
  officiel et l'export autorisé (`src/engine/discordSync.js`).
- **Extraction déterministe** (`src/engine/discordImport.js`) : symboles suivis localement et symboles cités
  mais inconnus (jamais ajoutés), sens (achat, vente, vente à découvert, contradictoire, non précisé — « long
  terme » est un horizon, pas une position), niveaux d'entrée/stop/objectif avec le texte d'origine,
  conditions d'entrée et de sortie, liens.
- **Contrôles** : contradictions (achat et vente dans le même message, stop ou objectif du mauvais côté de
  l'entrée, plusieurs entrées), promesses invérifiables (« garanti », « x10 », « to the moon »…), niveaux à
  plus de 50 % du dernier cours éligible local (signalés, jamais corrigés), informations manquantes (stop,
  sortie, horizon, entrée, sens), biais possibles (sélection, absence d'historique vérifié de l'auteur — le
  seuil n ≥ 20 ne concerne que les sources autorisées synchronisées —, écart entre test historique et
  exécution réelle), stratégies existantes proches (secteurs partagés, titre cité dans le nom).
- **Statut** : toujours « Non validé » à l'import. La vérification est dérivée des actions réelles :
  « Aucune expérience exécutée », « Expérience en cours », « Testé par expérience » (identifiants
  d'expérience listés). La décision d'enregistrer reste une action `save_strategy` confirmée par l'utilisateur.
- **Audit** : action `assistant_discord_import` avec l'identifiant d'origine et la présence d'un lien ; ni le
  texte ni l'auteur ne sont copiés dans le journal d'audit.

Vérification : `tests/69-discord-import.test.js` (validation, extraction, cours locaux, HTTP 401/403/400/201,
isolation par clé, corps > 8 Kio, audit sans texte) ; `tests/browser/discord-import.cjs` (Chromium + axe,
1440/390 px, clair/sombre : 4/4, balise HTML du message affichée comme texte, aucun lien cité cliquable).

## Limites

- Compréhension par mots-clés : pas d'interprétation fine, pas de dialogue multi-tours (chaque message est
  analysé seul). Une intégration LLM optionnelle (narration seulement, désactivée par défaut) reste à décider.
- Export de conversation livré (`GET …/conversations/{id}/export?format=md|json`, liens sur la page, propriétaire
  seulement, Markdown échappé) ; pas d'export PDF.
- Import Discord : extraction par motifs (français/anglais courants) ; une formulation inhabituelle peut
  échapper aux niveaux ou au sens — le texte original reste affiché à côté pour relecture. Pas d'import en lot.
- Une action restée `running` après un arrêt brutal n'est pas réexécutée automatiquement (visible, à relancer).
