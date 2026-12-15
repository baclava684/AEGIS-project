# SEC — travail durable avant récupération XML et reprise après crash

14 décembre 2026. Migration additive **013_sec_filing_queue**.

## Garantie livrée et frontière exacte

Une fois les métadonnées submissions reçues, le collecteur inscrit les dépôts à
traiter dans SQLite et **committe avant toute requête d’archive/index/XML de ces
dépôts**. Une intention de tentative est également écrite avant la récupération.
Une nouvelle exécution peut reprendre ce travail sans redemander catalogue ou
submissions pour le titre concerné.

Cela ne journalise pas les requêtes de catalogue/submissions avant connaissance
d’une accession. Un crash avant le commit initial peut encore nécessiter une
redécouverte. Une panne de machine/disque n’est pas équivalente au test SIGKILL
réalisé ici : aucune garantie absolue de durabilité matérielle n’est revendiquée.

## Modèle et flux

`sec_filing_queue` conserve CIK canonique sur dix chiffres + accession comme clé,
ticker, date/type de dépôt, acceptation connue, document préféré, date de mise en
file, compteurs de tentatives/échecs, dernière intention et code d’erreur contrôlé.
Aucun XML, contact SEC, clé ou montant financier n’est stocké dans cette file.

1. Pour chaque titre de la watchlist, lire au plus cinq entrées `pending`.
2. S’il n’y en a pas, découvrir les cinq dépôts récents existants, les mettre en
   file sans écraser les entrées déjà présentes, puis relire le travail `pending`.
3. Avant récupération, enregistrer l’identifiant du passage et incrémenter la tentative.
4. Extraire le document et renvoyer transactions/observations au service existant.
5. Sous le même SAVEPOINT : écrire les transactions, observations, puis acquitter
   la file pour les états `parsed` et `no_usable_rows` seulement.

Pour `parsed`, l’acquittement vérifie que toutes les lignes annoncées du résultat
sont effectivement présentes avec leur identité financière. Si une ligne a été
rejetée et n’est pas déjà stockée, le lot est annulé au lieu de perdre le travail.
Un XML portant un autre CIK émetteur que celui demandé est refusé par le collecteur.

L’acquittement exige aussi le même `last_attempt_id` : une réponse ancienne ne peut
pas effacer le travail d’une tentative plus récente. Le même lot peut être persisté
plusieurs fois sans dupliquer les transactions ou observations.

Le collecteur refuse d’opérer dans une transaction appelante : un RELEASE imbriqué
ne garantirait pas le commit avant réseau. Il ne garde jamais une transaction SQL
ouverte pendant un await réseau. Une panne de journal remonte comme
`SEC_JOURNAL_FAILED`, y compris à travers `fetchInsider`, plutôt que devenir un
succès vide ou une simple panne distante masquant le problème local.

## Reprises, échecs et annulation

- Après crash ou résultat non persisté : le dépôt reste `pending`, et pourra être
  téléchargé à nouveau. Une récupération répétée est assumée ; pas d’exactly-once réseau.
- Après échec de récupération ou extraction : compteur d’échecs incrémenté.
- Après **trois échecs** : état `needs_review`, conservé mais plus retenté automatiquement.
  Ce seuil est un défaut technique explicite, pas une conclusion financière.
- Les nouvelles découvertes peuvent alors progresser ; un titre avec dépôt en revue
  reste signalé dégradé, même si de nouvelles transactions sont récupérées.
- Une annulation externe laisse le travail durable disponible et son intention,
  mais ne publie ni transactions ni observations accumulées ; elle n’incrémente pas
  le compteur d’échecs du dépôt.
- Un titre retiré de la watchlist n’est plus récupéré. Son travail reste conservé,
  sans purge implicite ni contournement du périmètre utilisateur.

`no_usable_rows` acquitte le travail de parsing du passage, pas une complétude
financière. Son observation dégradée reste dans le registre 012. Il ne certifie
jamais l’absence de transaction.

## Exploitation

Sauvegarder la base avant application de 013 au prochain démarrage du nouveau code.
Aucune instance ou base utilisateur active n’a été migrée pour les tests. Les bases
des aperçus temporaires ne prouvent pas la présence du dernier backend/migration.

Lecture locale de diagnostic sur une copie ou connexion autorisée :

```sql
SELECT ticker, cik, accession_number, state, queued_at, attempt_count,
       failure_count, last_attempt_at, last_error_code
FROM sec_filing_queue
ORDER BY queued_at, cik, accession_number;
```

Le panneau admin actuel présente le registre d’observations 012, **pas** cette file.
Une vue opérationnelle de la file et une commande admin de remise en attente après
revue restent à ajouter. Ne pas modifier/supprimer des entrées en production sans
sauvegarde et revue du document/erreur. Aucun reset ou purge automatique n’a été ajouté.

Une migration down de 013 supprime le travail non acquitté : opération à réserver
à une maintenance autorisée avec sauvegarde. Elle ne supprime pas les transactions
ou les observations ; leur conservation est testée.

## Vérifications exécutées

`tests/49-sec-queue.test.js` ajoute **sept tests** :

1. présence en base avant la première requête d’archive, acquittement après stockage
   seulement, rollback sur erreur financière et refus d’acquitter sans lignes ;
2. processus réellement tué par **SIGKILL** après intention écrite, nouvelle connexion,
   reprise sans catalogue/submissions et absence de doublon ;
3. trois échecs puis revue, nouvelle découverte non bloquée et titre restant dégradé ;
4. panne stockage/transaction englobante refusées avant XML ; annulation sans
   publication et travail conservé ;
5. titre retiré, validation des métadonnées, down/up préservant une transaction ;
6. ancienne tentative ne pouvant acquitter une plus récente ;
7. XML d’un autre émetteur refusé et panne journal propagée au service.

Les tests historiques 01/21/44/45/46 conservent leurs cibles de rollback avec un niveau
supplémentaire. La suite réseau 43 utilise désormais SQLite en mémoire au lieu d’un
double limité à quelques méthodes ; ses connexions sont fermées en fin de suite.
Le registre 46 attend correctement seulement les dépôts encore en échec lors d’une
reprise prioritaire, plutôt qu’une redécouverte de tous les dépôts déjà acquittés.

Dernier `npm run verify:all` : **389 tests / 23 suites / 0 échec**, syntaxe 182 JS,
lint, contrats, build et smoke HTTP réussis. Tests de réseau simulés uniquement.
Aucun nouveau contrôle navigateur, changement graphique ou accès SEC live revendiqué.

## Limites restantes

Pas de lease inter-processus, quota distribué ou ordonnanceur partagé : conserver
le verrou de job existant. Des appels directs concurrents peuvent redemander le
même dépôt ; le contrôle de tentative empêche seulement un acquittement périmé.

Une reprise traite au plus cinq entrées par titre. Elle privilégie le travail connu
avant la découverte récente ; pas de garantie d’exhaustivité historique ou de délai
de fraîcheur. Pas de journal complet des changements de métadonnées ni consolidation
4/A. Une entrée existante garde les métadonnées de sa première mise en file.

La durabilité dépend de SQLite, du système de fichiers et des sauvegardes. Les
observations de tentative précédant un crash ne sont pas reconstruites comme des
échecs avérés : la file indique une intention inachevée, pas la cause du crash.
La rétention/capacité et l’outillage de revue restent à concevoir explicitement.

Recherche préalable : documentation SQLite SAVEPOINT consultée avant implémentation,
notamment la différence entre RELEASE imbriqué et commit extérieur :
https://www.sqlite.org/lang_savepoint.html.


## Mise à jour — revue de la file

La file durable dispose désormais de son propre panneau admin et d’une commande de remise en attente après confirmation, contrôle de version/watchlist et audit strict. Aucun téléchargement immédiat. Voir `docs/SEC-QUEUE-REVIEW.md` ; les limites de rétention et de multi-processus restent ouvertes.
