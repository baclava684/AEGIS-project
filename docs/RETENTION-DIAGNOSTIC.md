# Rétention et capacité — diagnostic sans purge

14 décembre 2026.

## Ce qui est livré

`src/db/retentionReport.js` et `scripts/db-retention-report.js` ajoutent une commande
locale de diagnostic **sans opération de suppression**, sans chargement de `.env`
et sans chemin de base implicite :

```sh
npm run db:retention-report -- --db /chemin/vers/une-copie.sqlite \
  --as-of 2026-12-14 --older-than-days 365 --sample-limit 1000
```

Le nombre 365 est un **exemple de simulation**, pas une durée adoptée pour les données.
Sans `--older-than-days`, le seuil et les compteurs dépendant d’un seuil restent null.
La date par défaut provient de l’horloge UTC du processus ; `--as-of` fixe une date
reproductible pour un audit ou un test.

`--db` doit désigner un fichier SQLite existant. La connexion utilise
`DatabaseSync(..., { readOnly:true })`. Une base absente n’est pas créée, une base
ancienne n’est pas migrée. Il n’existe ni `--apply`, ni `--delete`, ni `--force`.
Aucune source live, clé externe ou interface supplémentaire n’est nécessaire.

## Contenu exact du rapport JSON

- `dry_run:true`, `rows_deleted:0`, aucune approbation de suppression ;
- pages SQLite allouées, taille de page, freelist et espace réutilisable ;
- taille des fichiers principal/WAL/SHM quand observable, sans leurs chemins ;
- état d’un échantillon de file SEC : pending/needs_review et présence en watchlist ;
- ancienneté de mise en file et de découverte des observations ;
- dates futures ou non interprétables isolées ;
- nombre d’observations échantillonnées liées à un travail encore en file,
  y compris avec un CIK historique non paddé ;
- troncature et périmètre de l’échantillonnage explicites.

Aucun nom de personne, titre de document, ticker, accession, contact, corps XML,
contenu d’audit, montant financier ou chemin absolu de base n’est exporté. Les
messages d’échec CLI restent génériques et ne reproduisent pas le chemin demandé.

Une table absente est signalée indisponible avec des métriques null, pas comme
une file vide ou un inventaire de zéro lignes. Une table présente mais vide peut,
elle, produire des compteurs zéro connus.

## Bornes et calcul d’âge

L’échantillon est limité à 1000 lignes par table par défaut, configurable de 1 à
5000, avec une ligne supplémentaire pour détecter la troncature. Il est pris dans
l’ordre des identifiants de stockage les plus bas : **pas nécessairement les dates
les plus anciennes**. Aucun COUNT global ou tri intégral par ancienneté, aucune
extrapolation du volume total n’est effectué.

Les observations liées à la file sont repérées par CIK canonique et accession via
la clé existante. Les métriques ne consultent pas les transactions financières ou
les détails d’audit. La lecture SQL se fait dans une courte transaction de lecture,
refermée avant le retour ; une transaction appelante est refusée pour ne pas
prolonger un snapshot qu’un autre appelant contrôlerait.

Pour `as_of=2026-12-14` et dix jours, le seuil est le 4 décembre à 00:00 UTC.
« Ancien » signifie strictement avant ce seuil ; le reste de la journée du 14 est
inclus dans la période observée. Le futur commence le 15 à 00:00 UTC. Un horodatage
sans zone ou au calendrier impossible est inconnu, pas interprété dans le fuseau
local. Aucun seuil n’est reconstitué si l’opérateur n’en fournit pas.

## Ce que les tailles ne prouvent pas

Les pages de freelist sont **réutilisables** par SQLite. Elles ne constituent pas
une promesse de place rendue au système de fichiers. `estimated_deletion_savings_bytes`
reste null. Pas de VACUUM, checkpoint, sauvegarde ou déplacement de fichier déclenché.

Les tailles des fichiers sont relevées séparément du snapshot SQL et peuvent
changer avec une activité concurrente ; le rapport le signale. L’ouverture read-only
n’ajoute aucune écriture applicative ou de schéma. SQLite peut néanmoins utiliser
ses verrous et fichiers auxiliaires selon le mode WAL et l’environnement ; ce
rapport ne certifie pas l’absence de toute activité de bas niveau du moteur.

Ce n’est ni un contrôle d’intégrité, ni une prévision de croissance, ni un test de
charge. Préférer une copie/sauvegarde SQLite cohérente pour l’analyse. Ne pas copier
seulement le fichier principal d’une base WAL active en pensant obtenir un snapshot.
Le mécanisme de sauvegarde vérifiée existant reste distinct.

## Règles conservatrices, sans décision juridique inventée

| Catégorie | Traitement de cet outil |
|---|---|
| File SEC pending ou needs_review | Protégée ; l’âge ou la sortie de watchlist n’autorisent pas sa suppression |
| Observations liées à un travail inachevé | Lien signalé, aucune suppression approuvée |
| Autres observations SEC | Ancienneté simulée uniquement ; besoin de traçabilité à évaluer avant toute politique |
| Transactions, cours, déclarations politiques | Non inspectés pour suppression et jamais modifiés |
| Audit de revue | Aucun détail lu, aucune proposition de purge |
| Sauvegardes et archives | Hors périmètre ; pas de suppression implicite |

Aucune nouvelle durée légale ou contractuelle n’est imposée. La conservation
existante n’est pas déclarée conforme par défaut : finalités, licences et exigences
de protection des données doivent être établies pour choisir une durée appropriée.
Tout futur effacement nécessite une politique explicite, sauvegarde vérifiée,
simulation et validation de ses effets sur reprise, provenance et droits applicables.

## Vérifications exécutées

`tests/51-retention-report.test.js` ajoute **cinq tests** :

1. seuil UTC, frontière exacte, fuseau explicite, dates futures/invalides et travail ancien protégé ;
2. absence de seuil inventé, tables absentes null, paramètres et transaction appelante refusés ;
3. lecture tronquée et absence de contenu nominatif/identifiants dans le JSON ;
4. fichier principal de même hash avant/après, version de schéma et contenu conservés,
   aucune base manquante créée ;
5. vraie exécution CLI : JSON valide, refus des options de suppression/arguments répétés,
   erreurs sans chemin divulgué et aucun changement de fichier principal.

Dernier `npm run verify:all` : **400 tests / 23 suites / 0 échec**, syntaxe 187 JS,
lint, contrats, build et smoke HTTP réussis. Fixtures synthétiques uniquement.
Pas de diagnostic exécuté sur une base utilisateur active, de données supprimées,
de contrôle live ou de nouveau test navigateur revendiqué.

Codes CLI : 0 pour rapport/aide, 2 pour syntaxe d’arguments invalide, 1 pour paramètres
de diagnostic invalides ou base non exploitable. Les avertissements expérimentaux
Node SQLite peuvent apparaître sur stderr indépendamment du JSON de stdout.

## Limites restantes

Pas d’exécuteur de purge, de calendrier de rétention, d’estimation fiable d’espace
restitué, d’historique de croissance ou de vérification juridique. Le rapport ne
remplace pas les limites de collecte et de concurrence des autres modules.

Recherche préalable : revue des sauvegardes existantes, des schémas 012/013 et de
la documentation des PRAGMA SQLite, notamment page_count/page_size/freelist_count :
https://www.sqlite.org/pragma.html.
