# Scheduler — vérification entre processus et portée des garanties

14 décembre 2026.

## Résumé de livraison

Les contrôles antérieurs utilisaient deux connexions dans un processus. Le nouveau
`tests/54-scheduler-processes.test.js` lance maintenant des processus Node séparés
par `fork`, chacun avec son scheduler, son owner et sa connexion au même fichier
SQLite WAL temporaire. Le worker synthétique est versionné dans
`tests/fixtures/scheduler-worker.mjs`. Aucun serveur, source réseau ou secret requis.

Cette tranche ajoute des preuves reproductibles ; elle ne change pas le code de
production et ne transforme pas un bail à expiration en verrou distribué infaillible.

## Scénarios exécutés

| Scénario | Résultat constaté | Bornes de la preuve |
|---|---|---|
| Quatre workers demandent le même bail via IPC, sans attendre les autres résultats | Un seul succès, quatre owners distincts | Ordonnancement contrôlé par OS, pas de synchronisation nanoseconde ; SQLite local |
| Successeur acquiert après expiration ; ancien propriétaire libère | Bail du successeur conservé | Expiration stockée changée explicitement par le test |
| Un worker exécute un handler ; l’autre tente une reprise au démarrage | Run et bail conservés, exécution concurrente refusée | Handler synthétique sans effets externes |
| Worker actif arrêté par SIGKILL | Processus réellement terminé ; bail futur encore respecté | Ce n’est pas une panne machine ou une coupure électrique |
| Après crash, bail rendu expiré, reprise puis nouveau lancement | Un run classé recovered, seconde récupération sans nouveau classement, nouveau handler terminé avec succès | Expiration simulée ; nom fixture non standard, relance du handler vérifiée séparément après la reprise |
| Timeout du scheduler pendant un handler non terminé | Job failed mais verrou présent ; autre worker refusé ; après fin et drain, nouveau lancement possible | Test ne mesure pas un renouvellement pendant toute une longue durée de bail |

Chaque test nettoie ses workers et sa base temporaire, y compris en cas d’assertion
en échec. Les messages IPC ont un délai de garde. Les tests ne récupèrent aucun
chemin de base ou clé utilisateur depuis la configuration applicative.

## Résultats exécutés

- `node --test tests/54-scheduler-processes.test.js` : **3/3 réussis** ;
- même commande répétée **10 fois**, **30/30 contrôles réussis** ;
- `npm run verify:all` : **409 tests / 23 suites / 0 échec**, syntaxe 190 JS,
  lint, contrats, build et smoke HTTP réussis ;
- `git diff --check` réussi.

Les 30 répétitions sont un contrôle supplémentaire, pas 30 tests ajoutés au total409.
Pas de nouveau test navigateur, de charge prolongée ou de source live dans cette tranche.

## Ce que nous pouvons affirmer

Sur l’environnement Linux/Node/SQLite local testé, l’acquisition du même verrou
par plusieurs processus est exclusive tant que le bail observé est valide. Un
second processus ne force pas la reprise d’un run dont le bail est valide. Un
crash laisse le bail en place jusqu’à expiration ; la reprise et le lancement
suivant sont ensuite possibles. La libération est conditionnée par l’owner.

Ces garanties sont **par nom de job**, pas par dépôt SEC, requête HTTP ou effet
externe. Deux jobs de noms différents ne s’excluent pas automatiquement. Un appel
direct à un collecteur ne passe pas nécessairement par ce verrou de scheduler.

## Pourquoi ce n’est toujours pas exactly-once

Considérer un effet distant accepté, suivi d’un crash avant d’avoir enregistré son
succès local. Après reprise, le système ne peut distinguer « effet jamais accepté »
de « effet accepté mais acquittement perdu » sans protocole propre à ce destinataire.
Ne pas rejouer risque de perdre l’action ; rejouer risque de la dupliquer.

Une garantie effective demande au minimum :

1. identité stable de l’opération, conservée avant tentative ;
2. déduplication atomique côté état cible ou clé d’idempotence supportée par le service ;
3. trace de l’intention et de l’acquittement, avec reprise après chaque frontière de crash ;
4. pour les workers susceptibles de survivre à leur bail, jeton de fencing contrôlé
   à chaque écriture cible, pas uniquement au début du handler ;
5. preuves de crash, concurrence, pauses et reprises propres à chaque effet.

Une transaction SQLite peut protéger ensemble les lignes de **cette base** ; elle
ne rend pas atomiques une requête réseau, un fichier vault et une écriture SQLite.
La file SEC et l’acquittement conditionnel fournissent leurs protections locales,
mais ne constituent pas une promesse universelle d’unicité pour tous les jobs.

## Conditions encore nécessaires avant multi-worker supporté

- associer sans ambiguïté génération de bail, run et autorisation de chaque mutation ;
- renouvellement et arrêt/refus des écritures après perte du bail, y compris backoff ;
- fencing ou idempotence aux frontières SQLite/vault/services ;
- tests de suspension prolongée, expiration réelle, horloge, contention et arrêt
  entre les étapes d’écriture, pas seulement SIGKILL d’un handler en attente ;
- coordination des limites SEC entre tous les processus et points d’entrée ;
- politique explicite pour reprise vault et tâches de noms différents partageant un effet ;
- validation opérationnelle de la plateforme de déploiement.

**Déploiement recommandé : mono-instance.** Les tests multiprocessus de cette tranche
sont une preuve ciblée plus forte, pas une certification de production multi-worker.
Les limites et instructions du rapport `docs/SCHEDULER-RECOVERY-SAFETY.md` restent valides.


## Évolution ultérieure — fencing et quota

Les limites historiques concernant absence de fencing SQLite, absence de tests de pause réelle et quota purement processus sont désormais partiellement levées : handlers SQLite fenced, SIGSTOP/SIGCONT avec expiration réelle testé et adaptateurs SEC avec quota partagé014. Voir `docs/SCHEDULER-FENCING-AND-QUOTA.md` pour le périmètre exact et les limites restantes (effets externes/vault/interbases). Dernier total416tests/0échec.
