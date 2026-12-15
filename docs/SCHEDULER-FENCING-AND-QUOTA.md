# Jobs : fencing SQLite, pauses et quota SEC partagé

14 décembre 2026. Complète les rapports de reprise et de tests entre processus.

## Code effectivement livré

### Barrière d’écriture SQLite

`src/scheduler/writeFence.js` installe sur la connexion du scheduler des triggers
TEMP BEFORE INSERT/UPDATE/DELETE, pour les tables main existant après migration,
hors tables internes SQLite et `job_locks`. Les triggers sont locaux à la connexion :
aucune fonction applicative n’est nécessaire pour ouvrir la base avec un outil externe.

Le contexte AsyncLocalStorage du handler transporte job, owner et génération
`acquired_at`. Au moment de chaque mutation de ligne, le trigger exige :

- même job, même owner, même génération ;
- bail non expiré à l’horloge murale ;
- validité locale non perdue et deadline monotone non dépassée.

Sinon SQLite refuse la mutation avec `JOB_LEASE_LOST`. La vérification et l’écriture
partagent le verrou transactionnel SQLite : ce n’est pas uniquement un SELECT de
précontrôle séparé de l’écriture. Les callbacks asynchrones descendants du handler
conservent ce contexte, même après le timeout logique du scheduler.

Les écritures hors contexte scheduler conservent leurs contrôles habituels. Ce
mécanisme n’est pas une sandbox contre du code malveillant capable de supprimer les
triggers, ni une barrière pour une nouvelle connexion ouverte dans un handler,
une table créée après installation, une table attachée ou un outil SQL externe.
Les migrations doivent précéder la construction du scheduler ; ne pas modifier
le schéma à chaud. `job_locks` est réservé au protocole de bail et n’est pas fenced
par ces triggers, pour que le renouvellement puisse fonctionner.

La génération est `acquired_at`, rendue strictement croissante par instance de
scheduler, y compris deux acquisitions dans la même milliseconde. L’owner distingue
les instances. La libération des runs compare désormais aussi cette génération,
pour éviter qu’un ancien run libère une nouvelle acquisition du même scheduler.

### Cycle de vie du bail

`src/scheduler/scheduler.js` renouvelle le bail pendant le handler normal, le backoff
entre retries et, comme auparavant, le handler survivant au timeout. Le renouvellement
compare owner ET génération ET expiration encore future : il ne ressuscite pas
un bail déjà expiré. Un échec de renouvellement marque la validité perdue et interdit
les nouvelles tentatives. La vérification est répétée avant de déclarer un succès.

Le délai local utilise `performance.now()` ; une marche arrière de l’horloge murale
ne rend donc pas un handler indéfiniment valide à elle seule. L’expiration SQLite
reste indispensable : un successeur qui a repris après une avance d’horloge ne peut
pas être ignoré par un ancien worker dont le délai monotone serait encore valide.
Cela n’est pas une certification des horloges de tous systèmes/hibernations.

### Quota partagé EDGAR

Migration **014_sec_shared_quota**, réversible, sans modification financière.
`src/ingestion/secQuota.js` accorde un départ sous BEGIN IMMEDIATE et impose 150 ms
avant le prochain départ accordé sur la même base. Pas de crédits accumulés, ni
réservation de futurs créneaux qui se regrouperaient après une pause.

`createInsiderAdapter` injecte sa base dans `createSecClient`. Ses demandes catalogue,
submissions, index et XML partagent donc la même ligne de quota entre processus.
Le timeout et l’annulation du client bornent aussi cette attente. Base de quota
absente/indisponible : aucun repli silencieux vers un départ réseau non régulé.

Un recul d’horloge augmente l’attente, bornée par timeout ; une avance autorise au
plus un départ avant de réinitialiser l’intervalle, pas un lot de crédits rattrapés.
Le client vérifie aussi le bail du handler juste avant de commencer un fetch SEC.

**Périmètre important** : le quota coordonne les adaptateurs utilisant la même base.
Les clients autonomes créés sans `quotaDb` gardent leur limite historique par
processus. Des bases distinctes, applications externes ou autres machines partageant
la même IP ne sont pas automatiquement coordonnées. Les 150 ms séparent les
**autorisations** : une suspension OS entre autorisation et appel réseau reste
possible ; ce n’est pas une garantie temps réel absolue du débit vu par le SEC.
Le contact réel et la validation live restent nécessaires, aucun appel live réalisé.

## Vérifications exécutées

`tests/54-scheduler-processes.test.js` compte désormais cinq tests OS. Aux trois
précédents s’ajoutent :

1. SIGSTOP réel d’un handler, attente de 600 ms avec bail de test de 300 ms,
   acquisition par successeur, SIGCONT puis refus de l’écriture périmée ; seul le
   successeur écrit, et son verrou survit à la fin de l’ancien worker. Aucun timestamp
   de bail n’est forcé dans cette nouvelle preuve : l’expiration est réelle.
2. Quatre processus demandent simultanément une autorisation de quota, avec même
   heure de test contrôlée : un seul accord, autres demandes en attente, pas de
   réservation future. Ce test prouve l’arbitrage partagé, pas la latence réseau.

Dix répétitions des cinq tests : **50/50 contrôles réussis**. Ce n’est pas cinquante
tests supplémentaires dans le total de la suite.

`tests/55-write-fence-quota.test.js`, cinq tests :

- INSERT/UPDATE/DELETE refusés après changement de génération, même owner ;
- expiration, owner perdu, validité monotone perdue, rollback et scope hors handler ;
- quota : frontière, recul et avance d’horloge sans crédits accumulés ;
- attente du quota annulable et stockage manquant sans départ réseau ;
- heartbeat pendant backoff, nouvelle tentative valide puis refus d’un faux succès
  après perte du propriétaire.

Tests migrations et anciens tests de rollback ajustés pour descendre au même schéma
métier qu’avant l’ajout014, sans affaiblir les assertions de conservation financière.
La première exécution complète a signalé cinq fixtures de rollback décalées d’une
version ; elles ont été corrigées et la chaîne complète réexécutée avec succès.

**Dernier `npm run verify:all` : 416 tests / 23 suites / 0 échec**, syntaxe 193 JS,
lint, contrats, build et smoke HTTP réussis. Aucun nouveau test navigateur ou de
source live. Toutes les bases utilisées sont temporaires et synthétiques.

## Installation / exploitation

Sauvegarder la base avant démarrage/migration, comme pour toute évolution de schéma.
014 sera appliquée par le migrateur normal. Aucune migration de base utilisateur
active n’a été exécutée dans cette session. Aucun paquet ou secret supplémentaire.

Ne pas lancer une ancienne version non fenced avec une nouvelle version en pensant
qu’elles partagent toutes deux les mêmes protections. Toutes les connexions workers
supportées doivent construire leur scheduler après migration et partager la base
pour le quota. Le déploiement mono-instance demeure la recommandation de production
jusqu’aux validations des frontières ci-dessous.

## Ce qui reste hors garantie — sans ambiguïté

La barrière implémentée protège les mutations SQLite des handlers, pas un effet
distant déjà accepté ou une écriture vault. Un précontrôle juste avant un fetch
n’annule pas un fetch déjà parti et n’est pas un fencing atomique chez le serveur.
Pas de garantie exactly-once externe : elle exige une clé d’idempotence ou une
coopération transactionnelle à la destination.

Restent avant support multi-worker global : fencing/idempotence des fichiers et
effets distants, concurrence entre jobs différents partageant un effet, coordination
interbases/IP, migrations/démarrage simultanés, charge prolongée, tests sur plateforme
de déploiement et revue indépendante. Une couverture complète de tous ces domaines
ne peut pas être déclarée à partir de seuls tests locaux du scheduler.

Référence technique consultée pour la revue des triggers TEMP et RAISE :
https://www.sqlite.org/lang_createtrigger.html. Voir aussi
`docs/SCHEDULER-PROCESS-VERIFICATION.md` pour la distinction verrou/exactly-once.
