# Reprise scheduler — respect des baux au démarrage

14 décembre 2026.

## Défaut constaté et correction

`recoverInterruptedJobs()` considérait tous les runs `running` comme interrompus et
supprimait leur verrou par nom de job, indépendamment de son propriétaire ou de son
expiration. Un second démarrage pouvait donc retirer le verrou d’un worker vivant.

Dans `src/scheduler/scheduler.js`, sélection des runs, lecture des baux et changements
sont désormais réunis dans une transaction `BEGIN IMMEDIATE` :

- bail présent avec expiration future : run et verrou inchangés, reprise différée ;
- expiration illisible : même refus conservateur ;
- bail absent ou expiré : run marqué recovered et verrou expiré supprimé avec
  comparaison de son propriétaire et de son expiration ;
- erreur de stockage : rollback de toutes les modifications de cette phase.

Le résultat ajoute `deferred_count` et conserve `recovered_count`,
`replayed_vault_writes` et `rerun_results`. Plusieurs anciens runs d’un même job
ne déclenchent qu’une relance de ce nom dans cet appel. La relance utilise toujours
`runJob` et son acquisition normale de verrou, après commit de la phase de décision.
Les écritures vault en attente restent rejouées par le mécanisme existant.

## Exploitation

Un démarrage immédiat après un crash peut donc différer un run dont le bail n’a pas
encore expiré. C’est délibéré : l’absence de preuve d’abandon ne vaut pas droit de
retirer un verrou. La récupération n’ajoute pas de boucle de polling ; les prochains
jobs planifiés utilisent leur acquisition habituelle. Un nouvel appel de reprise
après expiration peut classer les anciens runs. Avec scheduler désactivé, un opérateur
doit prévoir une nouvelle reprise contrôlée après expiration plutôt qu’attendre une
relance automatique inexistante.

Ne pas supprimer manuellement les verrous d’une instance dont l’arrêt n’est pas
établi. Un bail au timestamp corrompu exige un diagnostic humain, il ne sera pas
considéré abandonné automatiquement par cette méthode.

Aucun changement de schéma, activation de service ou action sur une base utilisateur.

## Tests exécutés

`tests/52-recovery-lock.test.js`, trois tests :

1. deux connexions SQLite sur le même fichier : un bail futur reste intact depuis
   l’autre connexion ; après expiration contrôlée, reprise puis aucun second classement ;
2. bail illisible conservé ; absence de bail récupérée ; noms de job dédupliqués ;
3. trigger d’échec au deuxième run : rollback du premier changement et de la
   suppression du verrou, transaction bien refermée.

Le test de résilience existant 06 utilisait un worker dit mort mais un bail expirant
en 2099. Il utilise maintenant un bail réellement expiré ; le nouveau test couvre
explicitement le refus de reprendre un bail futur, plutôt que masquer ce cas.

`npm run verify:all` : **403 tests, 23 suites, zéro échec** ; syntaxe 188 JS,
lint, contrats, build et smoke HTTP réussis. Pas de nouveau contrôle navigateur,
charge, panne réseau ou test multi-processus OS effectué dans cette tranche : le
nouveau test utilise deux connexions dans un seul processus.

## Limites maintenues explicitement

Ce correctif n’est **pas** une certification multi-worker ni une garantie exactly-once.
Les baux reposent sur l’horloge du processus ; sauts d’horloge, suspension prolongée,
blocage de boucle et expiration avant fin réelle d’un handler restent des risques.
Le renouvellement existant des handlers continuant après timeout n’est pas une
barrière de fencing à chaque écriture. La file SEC n’acquiert pas de lease par dépôt.
Le rejeu vault et les effets externes conservent leurs limites de concurrence.

Conserver le déploiement local mono-instance recommandé. Une véritable extension
multi-processus demande un protocole de bail/fencing de bout en bout, tests de crash
entre processus et validation des effets externes, pas seulement cette correction.

## Complément : acquisition et échec du registre

La même règle conservatrice s’applique maintenant à `acquireLock` : un bail dont
l’expiration n’est pas interprétable n’est pas repris. Il faut diagnostiquer cet
état plutôt que considérer automatiquement la donnée corrompue comme expirée.

Si l’INSERT initial dans `job_runs` échoue après acquisition, `runJob` libère son
propre verrou avant de propager l’échec ; le handler ne démarre pas. La suppression
reste conditionnée par `owner`, donc un ancien propriétaire ne peut pas supprimer
le bail de son successeur. Si la base elle-même est devenue totalement inaccessible,
la libération peut évidemment échouer aussi ; la récupération par expiration reste
nécessaire. L’acquisition et l’INSERT du registre ne sont pas une transaction unique :
un crash entre les deux peut encore laisser un bail sans run jusqu’à expiration.

Trois tests supplémentaires dans `tests/53-lock-lifecycle.test.js` vérifient :

- refus d’expiration illisible et acquisition après expiration passée ;
- registre refusant l’INSERT par trigger : aucun handler, aucun verrou résiduel,
  puis lancement normal réussi après retrait du trigger ;
- libération par ancien propriétaire sans perte du verrou de son successeur.

Dernier `npm run verify:all` : **406 tests / 23 suites / 0 échec**, syntaxe 189 JS,
lint, contrats, build et smoke HTTP réussis. Aucun test OS multi-processus ou nouveau
navigateur revendiqué ; les limites mono-instance/fencing exposées plus haut restent
applicables. Aucune migration ou dépendance ajoutée.


## Évolution ultérieure — fencing et quota

Les limites historiques concernant absence de fencing SQLite, absence de tests de pause réelle et quota purement processus sont désormais partiellement levées : handlers SQLite fenced, SIGSTOP/SIGCONT avec expiration réelle testé et adaptateurs SEC avec quota partagé014. Voir `docs/SCHEDULER-FENCING-AND-QUOTA.md` pour le périmètre exact et les limites restantes (effets externes/vault/interbases). Dernier total416tests/0échec.
