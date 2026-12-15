# SEC — reprise persistante de la priorité de collecte

Date : 14 décembre 2026.

## But et sémantique

Le budget global SEC peut arrêter une collecte avant la fin de la watchlist. La
rotation évitait déjà de toujours abandonner les derniers titres, mais son curseur
était perdu au redémarrage. La migration additive `010_ingestion_checkpoints`
conserve désormais cette priorité dans SQLite.

Ce n’est **pas** un registre de dépôts collectés ni un certificat de complétude.
Aucun dépôt n’est ignoré parce qu’un curseur existe. Les règles de téléchargement,
d’idempotence financière, de permissions et de quota restent inchangées.

## Implémentation

- `migrations/010_ingestion_checkpoints.up.sql` crée uniquement une table avec
  `source` (clé primaire), `next_ticker` nullable et `updated_at` UTC.
- `src/ingestion/checkpoints.js` valide la source et le ticker puis utilise des
  requêtes liées et un `INSERT … ON CONFLICT DO UPDATE` atomique.
- `createInsiderAdapter` relit le curseur à chaque exécution, pas seulement lors de
  sa construction : nouvel adaptateur, nouvelle connexion et nouveau processus
  partagent donc le même état si la même base est utilisée.
- Après interruption : priorité au titre suivant celui interrompu, comme auparavant.
- Si le titre sauvegardé a quitté la watchlist, priorité au successeur lexical ;
  si aucun successeur n’existe, retour au début. Toute la liste est ensuite parcourue
  circulairement, dans la limite du budget.
- Après un passage sans interruption, `next_ticker` revient à null. Cela signifie
  fin de parcours, **pas** réussite de chaque requête ou exhaustivité du marché.
- Watchlist vide : aucune modification de l’état et aucun appel réseau.
- Une erreur de lecture/écriture du checkpoint est remontée ; pas de repli silencieux
  vers un état volatil prétendument durable.

Le curseur ne contient ni contact SEC, ni clé, ni nom de personne, ni montant.
Il n’a pas de clé étrangère vers companies, volontairement : une suppression de
société ne doit pas effacer la priorité du collecteur ou provoquer une erreur SQL.

## Migration et exploitation

La migration s’applique automatiquement au démarrage selon le mécanisme existant.
Aucune activation, nouvelle permission ou dépendance externe nécessaire. Les
sauvegardes SQLite contiennent l’état. Ne pas appliquer la migration down sur une
base active sans suivre la procédure de sauvegarde habituelle : elle supprime
uniquement les priorités de parcours, pas les transactions ou cours.

Le serveur existant doit être redémarré pour charger le nouveau code et appliquer
010 ; aucune instance active ou base utilisateur n’a été modifiée pour cette vérification.

## Vérifications exécutées

`tests/44-ingestion-checkpoints.test.js` ajoute quatre tests :

1. validation des entrées, idempotence, isolation entre sources, migration down/up,
   conservation d’un cours synthétique et des sociétés existantes ;
2. budget expiré, fermeture de SQLite, lecture du curseur dans un **second processus
   Node**, réouverture et nouvelle instance d’adaptateur poursuivant sur le bon titre ;
3. titre retiré de la watchlist, parcours circulaire, remise à null et liste vide ;
4. erreur d’écriture simulée par trigger SQLite : échec remonté sans succès factice.

Les tests de migrations historiques ont été adaptés à 010 en conservant leurs
cibles de rollback. Suite 43 conservée avec un double de stockage explicite pour
les tests purement réseau. `npm run verify:all` : **356 tests / 0 échec**, syntaxe
172 fichiers JS, lint/contrats/build/smoke réussis. Aucun test live SEC ni nouveau
contrôle navigateur revendiqué : interface et contrats HTTP inchangés.

## Limites restantes

- Arrêt brutal avant l’écriture : ancienne priorité conservée, donc répétitions
  possibles au redémarrage ; les transactions restent dédupliquées par leurs clés.
- Pas de checkpoint par dépôt/XML, d’historique de complétude ou de haute disponibilité.
- Le verrou de job existant reste nécessaire ; des appels directs concurrents à
  plusieurs adaptateurs peuvent écraser la priorité (dernier écrivain), pas leurs
  données financières. Pas de nouvelle orchestration distribuée.
- Quota SEC toujours commun au processus seulement. Réseau live, historique,
  heure exacte d’acceptation et consolidation des amendements restent ouverts.

Référence SQLite consultée avant implémentation :
https://www.sqlite.org/lang_upsert.html (conflit de clé et UPSERT atomique).
