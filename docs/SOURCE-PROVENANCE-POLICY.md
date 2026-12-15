# Intelligence — politique commune de provenance des sources

14 décembre 2026. Node exécuté : v22.22.3.

## Défaut reproduit

Les movers et croisements rejetaient les préfixes seed/unverified, mais pas tous
les marqueurs de démonstration reconnus ailleurs par `isDemoSource`. Des libellés
comme `vendor/demo/feed` ou `fixture démonstration` pouvaient donc entrer dans ces
lectures. La classification d’une attestation ne rejetait en outre que le sous-type
`unverified:legacy`, pas tous les préfixes unverified.

## Correction

- `src/engine/marketQuotes.js` : marqueurs évalués sans espaces extérieurs,
  reconnaissance des libellés français/anglais de démonstration et rejet de tout
  préfixe `unverified:` dans `isUntrustedSource`.
- `src/engine/sourcePolicy.js` : règle commune `isEligibleIntelligenceSource` :
  chaîne non vide et non marquée fictive/non vérifiée. La même fonction est installée
  comme `meridien_source_eligible` sur la connexion SQLite utilisée.
- `src/engine/movers.js` : règle commune pour date sélectionnée, observation courante
  et prédécesseur. Un prédécesseur rejeté n’est pas sauté pour calculer une autre paire.
- `src/engine/crossref.js` : règle commune pour transactions SEC et actualités,
  **avant LIMIT**, pour préserver résultats admissibles et état de troncature.

La règle de démonstration conserve les marqueurs demo délimités déjà reconnus ;
elle ne rejette pas `demographics:research` ou `vendor:democracy` simplement à
cause des premières lettres. Les préfixes et marqueurs sont insensibles à la casse.

Le champ `coverage.source_policy` explicite la politique appliquée dans les deux
réponses. Des avertissements indiquent qu’une source sans marqueur d’exclusion
n’est **pas** automatiquement certifiée ou validée indépendamment.

## SQLite et sécurité

Enregistrement une seule fois par objet connexion, suivi par WeakSet. Aucun
schéma, fichier de données, index, migration, clé ou dépendance supplémentaire.
L’enregistrement fonctionne aussi sur une connexion ouverte en lecture seule.

La fonction SQLite est déterministe et `directOnly` : elle ne peut pas être
invoquée indirectement par une vue ou un trigger. Son nom est constant, les valeurs
sont des arguments SQL, jamais une interpolation de provenance dans une requête.
Aucun appel réseau ou accès fichier dans le callback.

Les fichiers restent lisibles par les outils SQLite sans cette fonction : aucune
vue ou contrainte persistée ne la référence. Un consommateur qui recopie les
nouvelles requêtes SQL hors de ces fonctions devra installer la politique lui-même.

## Effet sur les attestations existantes

`hasVerifiedClose` réutilise `isUntrustedSource` : une provenance `unverified:manual`
ou entourée d’espaces ne peut plus être attestée par simple présence de métadonnées.
Cela peut réduire le nombre de clôtures jugées admissibles lors des prochains calculs.
Aucun résultat, montant, attestation ou rapport stocké n’est réécrit par cette tranche.
Les garde-fous de marché, fuseau et heure de clôture ne sont pas assouplis.

## Tests exécutés

`tests/48-source-policy.test.js` ajoute cinq tests :

1. matrice de valeurs admises/rejetées identique en JS et SQLite ; double
   enregistrement sans erreur et refus d’invocation par une vue ;
2. helpers de démonstration/rejet et garde-fous d’attestation ;
3. sélection de date movers et prédécesseur selon la même politique ;
4. dépôts/news de démonstration plus récents que les lignes admissibles, avec
   limite à une ligne : résultats non masqués et troncature correcte ;
5. nouvelle connexion read-only brute, lectures movers/crossref et version de
   schéma inchangée ; écriture SQL toujours refusée.

`npm run verify:all` : **382 tests / 23 suites / 0 échec**, syntaxe 180 JS,
lint/contrats/build/smoke réussis. Les tests utilisent uniquement des fixtures.
Pas de nouveau contrôle navigateur revendiqué : la structure d’interface est
inchangée ; les preuves UI précédentes restent des vérifications distinctes.

## Limites non masquées

Cette politique détecte des **marqueurs**, pas l’authenticité d’une donnée. Une
source fictive mal étiquetée peut passer ; un fournisseur réel portant un marqueur
exclu peut être rejeté de façon conservatrice. Aucun fournisseur n’est certifié par
cette règle. La politique n’est pas une liste d’autorisation ou un contrôle de licence.

Le registre diagnostique garde les observations reçues et ne devient pas un registre
de données certifiées. Les déclarations politiques sont soumises à leur modèle
fermé de sources et de revue humaine existant, pas à une nouvelle certification.
Aucune prétention de validation live, couverture totale ou validité point-in-time.

## Recherche préalable

Revue des usages de `isDemoSource`, `isUntrustedSource`, du validateur de clôture,
des connexions read-only MCP et des filtres SQL. Documentation Node SQLite consultée :
https://nodejs.org/api/sqlite.html. Les options effectivement utilisées ont été
exécutées et testées sous Node v22.22.3 ; aucune API du module asynchrone plus récent
n’est utilisée.
