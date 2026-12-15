# Feuille de route après intégration V8

Date : 2026-12-14. Cette feuille distingue les travaux réalisés des ambitions
restantes ; elle ne remet pas l’Info Trading à une définition encore inconnue.
L’utilisateur a choisi : tous workflows, US + FR/UE, 0 $, local, qualité avant vitesse.

## Réalisé et vérifié sur données contrôlées

Navigation regroupée, insider SEC et pagination, politique (catalogue HATVP/import
US humain), mouvements locaux, chronologie croisée, laboratoire administrateur,
API/MCP, tests et documentation. 356 tests verts ; audit Chromium/axe sur 20
combinaisons. Voir `IMPLEMENTATION_STATUS.md` pour le périmètre exact.

## Priorité 1 — Fiabilité des sources et droits d’usage

- Valider SEC réellement, puis consolider 4/A, heure d’acceptation et historique. Le budget
  d’annulation global est maintenant implémenté, sans coordination multi-processus. Pas de score avant correction de ces limites.
- Décider l’activation du catalogue HATVP et sa rétention ; minimiser les données
  nominatives et vérifier les retraits. Ne pas assimiler les intérêts au trading.
- Obtenir une analyse des conditions House/Senate avant automatisation PDF/OCR.
  L’import humain reste utilisable mais ne remplace pas un flux exhaustif.
- Intégrer les déclarations d’initiés AMF/FR/UE avec identifiants vérifiables.

## Priorité 2 — Mesure de couverture et analytique correcte

- Univers de marché explicitement versionné si un screener global est requis.
- Opérations sur titres, ajustements et séances précises pour les movers.
- Registre bitemporel des documents et provenance brute si usage de recherche
  historique : les champs de date actuels ne suffisent pas à certifier le point-in-time.
- Consolidation d’identité/source indépendante avant toute alerte combinée.
- Les modèles expérimentaux ne sont jamais promus uniquement pour enrichir l’UI.

## Priorité 3 — Expérience réelle et exploitation

- Tester les états remplis légalement obtenus, lecteur d’écran humain, Safari et Firefox.
- Tests de charge sur volumes réalistes, pagination/caches et sauvegarde/restauration.
- Gouvernance de rétention, revue sécurité externe et déploiement local documenté.
- Évaluer un enrichissement de l’assistant de stratégie seulement avec preuves,
  résultats statistiques et limites explicites, jamais des performances inventées.

Aucun abonnement payant ou technologie lourde n’est ajouté sans justification et
accord si le budget ou les données sensibles sont concernés.


## Continuation SEC — 2026-12-14

Transport et budget SEC renforcés et vérifiés, 356 tests verts. Prochaines priorités côté SEC : contrôle live autorisé, checkpoint par dépôt (priorité persistante désormais livrée), heure exacte d’acceptation, historique et consolidation des amendements ; ne pas confondre résilience réseau et exhaustivité financière.


## Reprise persistante SEC — 2026-12-14

Priorité de rotation SEC persistante livrée et testée (010, suite 44). Le prochain registre à concevoir concerne les dépôts/horodatages eux-mêmes, pas une autre version du curseur. Réseau live, AMF/FR-UE, usages politiques et screener global restent ouverts.


## Métadonnées SEC — 2026-12-14

Métadonnées temporelles par transaction livrées (011). Priorité suivante : registre indépendant par accession, statuts de téléchargement/parsing et versionnement des corrections ; ensuite seulement consolidation métier des amendements et protocoles point-in-time. Ni accepted_at ni retrieved_at ne suffisent seuls à valider un backtest.


## Registre SEC — 2026-12-14

Registre d’observations autonome livré (012), avec états par passage et conservation des tentatives. Priorité suivante côté ingestion : journal durable avant requête et protocole de reprise après crash ; définir rétention/capacité. Historique, rapprochement 4/A et validation point-in-time restent distincts, ainsi que validation live et internationalisation FR/UE.


## Diagnostic SEC — 2026-12-14

Diagnostic API admin SEC livré : états, filtres, pagination et résumé explicite par fenêtre. Pour une future UI, conserver la troncature, les curseurs et les avertissements sans présenter ces compteurs comme couverture marché. Journal durable avant requête et rétention/capacité restent les priorités de fiabilité non résolues.


## Provenance des croisements — 2026-12-14

Provenance des croisements corrigée et vérifiée (374 tests, Chromium/axe ciblé 4/4). Priorité future distincte : journal temporel des observations news et données point-in-time ; pas de scoring/alertes causales sur les seules co-occurrences actuelles.


## Fiabilité movers — 2026-12-14

Movers fiabilité locale et contraste de tableau livrés (377/0 et Chromium ciblé 4/4). Ne pas élargir la promesse à tout le marché : définir source autorisée, ajustements, calendrier et fraîcheur avant extension. Performance grand univers et journal durable SEC restent ouverts.


## Interface diagnostic SEC — 2026-12-14

Panneau de diagnostic admin SEC livré. Ne plus le lister comme absent ; prochaines tâches distinctes : journal pré-requête, protocole de reprise après crash, rétention et validation réseau autorisée. Améliorations d’accessibilité humaines/multi-navigateurs et maîtrise de la concurrence de lecture restent à vérifier.


## Politique commune de provenance — 2026-12-14

Politique de marqueurs unifiée livrée et régressions couvertes. La qualité des données ne se résume pas à l’étiquette source : authentification du fournisseur, couverture et point-in-time restent à vérifier. docs/READINESS.md sépare désormais clairement livré/vérifié/encore manquant.


## File SEC durable — 2026-12-14

Journal de dépôts connus avant récupération XML livré par013, avec reprise bornée et acquittement conjoint vérifiés. Prochaine priorité : exploitation de needs_review, rétention et capacité ; pas une autre réimplémentation du même journal. Historique complet, sources live et FR/UE restent ouverts.


## Revue administrative de file SEC — 2026-12-14

Revue contrôlée de needs_review et file UI livrées. Prochaine fiabilité opérationnelle : rétention/capacité avec politique explicite et simulations avant suppression, puis leases si multi-processus requis. Ne pas confondre mise en attente et téléchargement/validation financière.


## Diagnostic de rétention — 2026-12-14

Diagnostic de rétention/capacité livré ; ne pas le lister comme absent. Avant toute purge : décisions de durée/finalité/licence, sauvegarde vérifiée et simulation des effets sur reprise/audit. Pas de suppression automatique par défaut. Leases/historique/live restent des chantiers séparés.


## Respect des baux à la reprise — 2026-12-14

Reprise scheduler sécurisée : recoverInterruptedJobs décide sous BEGIN IMMEDIATE et ne retire plus un bail futur ou illisible ; deferred_count rend les refus visibles. Un bail absent/expiré permet le classement recovered, avec rollback sur erreur. Trois tests52 (dont deux connexions SQLite, pas deux processus OS) et fixture06 corrigée vers expiration réelle. Dernier verify:all403tests/23suites/0échec,syntaxe188/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Pas de garantie multi-worker/exactly-once : fencing, horloge et effets externes restent ouverts ; déploiement mono-instance recommandé. Après crash avec bail futur, prévoir une nouvelle reprise après expiration si scheduler désactivé. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md.


## Cycle de verrou scheduler — 2026-12-14

Acquisition alignée sur reprise : expiration illisible bloquée, pas assimilée à un abandon. Échec INSERT initial job_runs : libération du bail de notre owner et aucun handler démarré. tests53 ajoute trois tests (invalidité/expiration, registre refusé puis relance réussie, ancien owner ne supprime pas successeur). verify:all406tests/23suites/0échec,syntaxe189/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md complété. Crash entre acquisition et registre ou base indisponible peuvent laisser un bail jusqu’à expiration ; fencing/multi-processus non certifiés, mono-instance recommandé.


## Vérification entre processus OS — 2026-12-14

TestsOS ciblés et protocole de preuve exactly-once documentés. Prochaine exigence multi-worker : conception génération/fencing et idempotence par effet avec frontières transactionnelles explicites, non simple multiplication de tests de verrou. Déploiement mono-instance reste défaut.


## Fencing SQLite et quota partagé SEC — 2026-12-14

Livrés : writeFence.js (AsyncLocalStorage+triggersTEMP sur mutations des tables main existantes hors job_locks), contrôle owner/génération/expiration/validité monotone. Scheduler renouvelle dès exécution et backoff, ne ressuscite pas bail expiré, refuse retries/succès après perte ; libération conditionnée génération. Migration014 ajoute quotaSEC partagé par base, autorisations150ms sans crédits/réservations futures ; adaptateur injecte db au client, stockage indisponible ferme les départs. SIGSTOP/SIGCONT avec expirationréelle et successeur refuse ancienwriter ; quota4processus testé à horloge contrôlée. Tests54 cinq scénarios×10répétitions=50/50 ; tests55 cinq contrôlesfence/horloge/quota/backoff. Finalverify416/23/0,syntaxe193/lint/contrats/build/smoke. Migration rollbackfixtures réindexées après premierfull5échecs. Aucun nouveaupaquet/live/baseutilisateurmigrée. Sauvegardeavantmigration014. Limites : seules connexions/schema connus et handlersscopés protégés ; fichiersvault/effetsdistants/clientsSECsansquotaDb/interbases/IP restent hors garantie, donc mono-instanceproductionrecommandé. Voir docs/SCHEDULER-FENCING-AND-QUOTA.md.
