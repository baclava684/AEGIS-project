# SEC — consultation de file et reprise après revue administrative

14 décembre 2026. Complément de la file durable 013, sans nouvelle migration.

## Fonctionnalités livrées

L’administration contient une section **File durable SEC — revue des échecs** :

- lecture des états `pending` et `needs_review`, filtre de symbole et état ;
- pages de 25 lignes, fenêtres anciennes/récentes ;
- tentatives cumulées, échecs du cycle, dernière intention, erreur et présence en watchlist ;
- formulaire de revue avec motif fermé, confirmation obligatoire et possibilité d’annuler ;
- remise en attente auditée, sans téléchargement immédiat ni correction financière.

Le formulaire ne prétend pas qu’une revue humaine a été faite automatiquement.
L’administrateur doit réellement vérifier le document/l’erreur avant de confirmer.
Le compteur d’échecs du cycle revient à zéro ; les tentatives cumulées et la date
de première mise en file sont conservées. La dernière intention active est effacée
pour empêcher un ancien résultat d’acquitter une reprise autorisée entre-temps.
Ses valeurs antérieures et l’erreur sont conservées dans l’audit de revue.

## Contrat serveur

`src/ingestion/secQueueAdmin.js` et routes de `src/server.js` :

- `GET /api/v1/admin/insider/queue` : lecture bornée à 1000 entrées + une de détection,
  puis filtres ; limite de sortie 1–100, offset 0–1000 et curseur `before_id` exclusif.
- `POST /api/v1/admin/insider/queue/retry` : remise en attente d’une seule entrée.

Les deux routes exigent `admin:jobs`, même en démonstration. Les sessions d’écriture
exigent aussi l’en-tête anti-CSRF existant. Limite administrative partagée inchangée.

Le POST exige CIK/accession, `expected_last_attempt_id`, `expected_failure_count`,
`confirm:true` et un motif parmi : `source_recovered`, `parser_updated`,
`manual_review_completed`. Pas de note libre ou d’acteur fourni par le client.
L’acteur provient de l’authentification serveur.

Le dépôt doit toujours être `needs_review`, dans la watchlist et dans la version
observée. Sinon : 409 ; dépôt absent : 404 ; confirmation/format invalides : 400.
La modification et l’audit `sec_queue_retry` partagent un SAVEPOINT. Contrairement
à l’audit best-effort de certaines autres opérations existantes, **un échec d’audit
annule cette remise en attente**. Les détails de stockage ne sont pas exposés en HTTP.

Aucune entrée n’est supprimée ; aucune transaction ou observation financière n’est
modifiée. Répéter une requête déjà acceptée produit un conflit, pas un deuxième audit
ou une deuxième remise en attente. La réponse comporte `download_started:false`.
Le prochain passage normal du collecteur pourra reprendre le travail sous ses quotas.

## Lecture et concurrence

Les compteurs ne portent que sur la fenêtre parcourue. Une fenêtre sans résultat
peut encore avoir un curseur ancien ; l’interface permet de poursuivre. Pas de total
de toute la file ou d’affirmation de couverture du marché.

Les fenêtres ne sont pas des snapshots : le collecteur peut acquitter des entrées
ou changer leur état entre lectures. Le curseur de lecture n’est pas un jeton de
version ; l’action utilise la tentative et le nombre d’échecs reçus. L’interface
recharge après un conflit et n’affiche pas une réussite fictive.

Le panneau d’observations et le panneau de file restent distincts : le premier
explique des passages, le second le travail actuellement conservé.

## Correction HTTP révélée par les tests

Le lecteur JSON partagé coupait la socket dès dépassement, avant que le 413 puisse
être transmis. Il comptait aussi des caractères plutôt que les octets et décodait
séparément les morceaux, ce qui pouvait altérer un caractère UTF-8 coupé.

Le lecteur conserve maintenant des buffers dans la limite, compte les octets,
décode après assemblage, et renvoie le 413 avec fermeture de connexion explicite.
Après dépassement, aucune suite du corps n’est conservée. La limite spécifique de
revue est 4096 octets ; le plafond général existant reste inchangé pour les autres routes.
Pas de promesse de résistance universelle aux dénis de service ou de timeout plus
strict ajoutée ici.

## Vérifications exécutées

`tests/50-sec-queue-admin.test.js` ajoute **six tests** :

1. modification conditionnelle, audit exact, conservation des tentatives et absence
   de modification financière ; répétition en conflit ;
2. audit indisponible et rollback d’une transaction appelante : état initial conservé ;
3. confirmation invalide, version périmée, dépôt absent ou hors watchlist refusés ;
4. 1001 entrées synthétiques, filtre vide mais fenêtre ancienne disponible, pagination stricte ;
5. HTTP réel : 401/403, démo protégée, session/anti-CSRF, 413 en octets dont texte
   multioctet, caractère UTF-8 coupé entre deux envois réseau et conflit après reprise ;
6. échec d’audit HTTP 500 masqué et absence de modification partielle.

Le harnais SPA 12 vérifie aussi le chargement de la file vide. Le contrôle optionnel
`tests/browser/sec-queue-review.cjs` couvre ouverture/annulation clavier, confirmation
requise, reprise réelle de fixture avec audit, absence de téléchargement et conflit
simulé sans fausse réussite. Workflows détaillés exercés en bureau clair ; rendu
rempli/axe aux quatre combinaisons 1440/390 px × clair/sombre : zéro erreur JS,
violation axe détectée ou débordement horizontal.

Preuve : `docs/verification/sec-queue-review-browser.json`. Les comptes et dépôts
utilisés sont exclusivement synthétiques, sur instance isolée sans live/scheduler.
Aucune entrée de file utilisateur active n’a été remise en attente.

Dernier `npm run verify:all` : **395 tests / 23 suites / 0 échec**, syntaxe 184 JS,
lint, contrats, build et smoke HTTP réussis. OpenAPI 3.1 : **53 chemins validés**.
Le premier test du corps trop volumineux a réellement échoué par connexion coupée ;
le lecteur a été corrigé plutôt que d’assouplir l’assertion attendue 413.

## Exploitation et limites

Aucune migration, clé ou dépendance runtime supplémentaire. La migration 013 doit
bien sûr être appliquée sur la base qui sert cette version. Authentification admin
existante ; aucun bouton ne contourne les quotas ou n’active une source désactivée.

La revue n’est pas une preuve de validité financière. Pas d’autocorrection de parseur,
de contrôle externe des pièces ou de certification de la source. L’outil ne crée
pas de lease inter-processus ; conserver le verrou du job existant. Réseau live,
historique complet, politique de rétention/capacité et audits humains restent ouverts.

Recherche préalable : examen de la file 013, de l’audit existant, des contrôles admin,
anti-CSRF, limites JSON et convention de pagination avant implémentation. Choix d’un
SAVEPOINT de revue avec audit strict, sans modifier le comportement d’audit global.
