# Croisements — provenance temporelle et limites fiables

14 décembre 2026.

## Corrections réalisées

`src/engine/crossref.js` utilisait encore l’insertion SQLite comme récupération SEC,
malgré la disponibilité des métadonnées 011. Les croisements transmettent désormais :

- `retrieved_at` : récupération XML connue pour SEC, sinon null ;
- `stored_at` : insertion locale, séparée de la récupération ;
- `accepted_at` et `form_type` : métadonnées SEC connues, sinon null ;
- `retrieval_basis` : `xml_retrieved_at`, `disclosure_retrieved_at` ou `unknown`.

Pour les actualités, `news.created` ne prouve pas une récupération externe : il est
exposé comme `stored_at` et `retrieved_at` reste null. Les déclarations politiques
conservent leur horodatage de récupération existant, avec stockage séparé.

Le jour de dépôt reste la base de filtrage SEC. L’acceptation normalisée UTC ne
remplace pas ce jour : une acceptation peut tomber le lendemain UTC. Aucune
relation d’amendement ou disponibilité publique instantanée n’est inférée.

Une autre anomalie a été corrigée : les sources SEC de démonstration/non vérifiées
étaient exclues en JavaScript après le LIMIT SQL. Elles pouvaient donc masquer des
lignes admissibles et fausser la troncature. L’exclusion intervient maintenant dans
la requête, avant LIMIT. Les sources vides sont également écartées pour SEC/news.

La fonction de croisement valide désormais son paramètre interne `limit` : entier
1–100. Une valeur négative ne peut plus transformer LIMIT en lecture non bornée.
Cette limite interne ne devient pas un nouveau paramètre public HTTP.

## Contrats et interface

Les lectures HTTP, MCP et intelligence de fiche société partagent cette fonction.
OpenAPI précise les champs et la sémantique temporelle. L’interface existante affiche
son badge de donnée manquante lorsque la récupération est inconnue ; aucune date
artificielle n’est ajoutée pour remplir le tableau.

Ce changement peut donc remplacer une date auparavant affichée par « Donnée
manquante ». C’est une correction de provenance, pas une perte de donnée : la date
d’insertion reste accessible dans `stored_at` du JSON.

## Vérifications exécutées

- Suite 41 : trois tests ajoutés pour séparation récupération/stockage, 4/A,
  acceptation UTC, anciennes lignes null, exclusion avant LIMIT/troncature,
  limite stricte et récupération news inconnue.
- Suite 38 : assertions HTTP croisées sur métadonnées issues de la persistance.
- `npm run verify:all` : **374 tests / 23 suites / 0 échec**, syntaxe 178 JS,
  lint, contrats, build et smoke HTTP réussis.
- Chromium 158 et axe : quatre combinaisons (1440/390 px × clair/sombre), deux
  transactions synthétiques dont une sans récupération connue, affichage du
  badge et concordance JSON, zéro erreur JS, violation axe détectée ou débordement.
  Preuve : `docs/verification/crossref-dates-browser.json`.
- Contrats documentaires, diff whitespace et OpenAPI validés après rédaction.

Le premier contrôle navigateur a été corrigé pour tenir compte du texte affiché
par CSS en majuscules et de la vraie clé de thème ; aucun code métier ou garde-fou
n’a été assoupli pour obtenir un résultat vert.

## Limites

Ces chronologies restent documentaires, pas point-in-time. `as_of` filtre les dates
des pièces dans les données disponibles aujourd’hui, pas l’état réellement connu
à cette date. Ne pas utiliser en backtest. Pas de score prédictif ou causalité.

Les métadonnées inconnues ne sont pas reconstruites, les actualités n’acquièrent
pas un historique de récupération dans cette tranche. Pas de consolidation 4/A,
de contrôle réseau SEC réel ou de validation des sources indépendantes.
Les tests navigateur ciblés ne remplacent pas un audit humain ou multi-navigateurs.

Recherche préalable : revue des schémas 008–012, du parseur, des lectures HTTP/MCP,
du rendu des dates et des scénarios de troncature. Aucun accès externe nécessaire
pour reproduire ces incohérences, aucun service live activé.
