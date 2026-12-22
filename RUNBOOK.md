# RUNBOOK.md — Exploitation et reprise sur incident

## 1. Mise en service sûre

1. Utiliser **Node.js ≥ 22.16** et une base/vault réservés à l'environnement. Avant toute migration sur une base existante, effectuer et vérifier des sauvegardes. Les migrations 003 et 004 modifient la provenance ; `004.down` conserve intentionnellement ses corrections et ne rétablit pas les anciens Brier Discord.
2. Configurer `NODE_ENV=production`, `REQUIRE_AUTH_FOR_WRITES=true`, `COOKIE_SECURE=true`, `SESSION_SECRET` et `DEFAULT_ADMIN_API_KEY` : deux secrets aléatoires distincts d'au moins 32 caractères. Déclarer aussi `SITE_URL` (URL publique HTTPS de l'instance, ex. `https://exemple.org`) : elle alimente le sitemap, les canonical et les données structurées, et la production refuse de démarrer sans elle. Ne pas placer de secrets réels dans le dépôt. Prévoir un reverse proxy HTTPS, pare-feu, contrôle d'accès, horloge synchronisée, supervision et sauvegardes hors site ; la longueur seule ne prouve pas l'entropie.
3. La clé initiale n'est créée que si la table des clés est vide. Changer `DEFAULT_ADMIN_API_KEY` ne remplace pas une clé existante : créer et distribuer une nouvelle clé admin avant de révoquer l'ancienne. Une clé révoquée ne sera pas réactivée au redémarrage.
4. `npm run migrate`, puis importer des données autorisées comme indiqué plus bas. **Ne jamais utiliser `npm run seed` en production.** Le serveur refuse les sources `seed:*`, `unverified:legacy*` et la clé de développement active ; examiner et corriger les données avec leur provenance plutôt que de les rebaptiser artificiellement. L'absence de ces marqueurs ne prouve pas que toutes les archives historiques sont fiables : auditer en particulier les anciens rapports et stratégies dont la provenance n'a pas été conservée.
5. `npm run ops:check` examine la configuration, la base, des cours récents et les sauvegardes, sans sonder le réseau ; `npm run ops:check -- --online` sonde les sources configurées depuis l'environnement qui exécutera l'application. Ce diagnostic ne certifie ni les données, ni les licences, ni le TLS externe, ni une restauration. Vérifier ces points manuellement.
6. N'exécuter **qu'un scheduler actif** par base, notamment au démarrage/reprise. Pour le vault REST, un seul processus écrivain est impératif. Le moteur peut démarrer sans sociétés en production, mais il n'a alors aucune donnée réelle à analyser.
7. **Conteneur** : un `Dockerfile` minimal (Node 22, zéro dépendance runtime) est fourni. L'image écoute sur `0.0.0.0` à l'intérieur du conteneur et persiste `/app/data` (SQLite, vault, sauvegardes) dans un volume. Monter le volume hors du dépôt, injecter les secrets par variables d'environnement (`-e`/secrets d'orchestration) et ne jamais intégrer de `.env` à l'image. Le healthcheck natif interroge `/health`. Le scheduler reste unique par base : ne pas lancer deux répliques partageant le même volume.

## 1 ter. Application de bureau

- Installation, dossier de données et mesures : `docs/DESKTOP.md`.
- Journal : Paramètres > Application de bureau > Ouvrir le journal.
- La fenêtre fermée, la collecte continue ; quitter par Paramètres > Application de bureau, la zone de notification ou Ctrl+Q.
- Quitter pendant une collecte : l'arrêt attend 4 s au plus, puis la tâche est interrompue proprement et reprend au lancement suivant (24 s pour `npm start`).
- Une instance déjà lancée par `npm start` est réutilisée : il n'y a jamais deux planificateurs sur la même base.

## 1 bis. Simulation et risque

- **Arrêter** : page Risque, « Suspendre » (les ventes restent possibles) ou « Arrêt d'urgence » (tout s'arrête, ordres annulés).
- **Reprendre** : administrateur seulement, avec un motif. La reprise n'est jamais automatique.
- **Écart de rapprochement** : la simulation se suspend. Lire le journal de la page Risque avant de reprendre. Cause fréquente :
  un cours historique corrigé par la source après une exécution.
- **« Achats demandés aujourd'hui » refusé** : la limite quotidienne est atteinte (page Risque, 20 par défaut). Chercher une boucle avant de l'augmenter.
- **Étude** : `npm run research:validate` (environ 40 s sur 528 titres) ou tâche du dimanche 20:40.

## 2. Job échoué ou bloqué

1. Consulter `/health` (statut synthétique, messages sensibles masqués), `/api/v1/admin/jobs`, les journaux administrateur et `job_runs`. Les jobs `failed` ou `degraded`, une file vault non vide ou une intégrité vault incorrecte dégradent `/health`. Le scheduler arrêté dégrade aussi la santé en production.
2. Un échec ordinaire peut être retenté selon la politique de backoff du job. **Un timeout ne stoppe pas la Promise du handler** : le client reçoit `failed`, aucun retry concurrent n'est lancé et le verrou est renouvelé jusqu'à la fin réelle du handler. Un handler définitivement bloqué conserve donc le verrou pendant la vie du processus. Ne pas supprimer le verrou ni relancer tant que ce handler peut encore écrire.
3. Après traitement de la cause et arrêt confirmé du handler, un administrateur peut relancer le job :
   ```bash
   curl -X POST http://127.0.0.1:3000/api/v1/jobs/vault_sync/run \
     -H "Authorization: Bearer $DEFAULT_ADMIN_API_KEY"
   ```
   Ici la clé doit être disponible dans l'environnement du shell ; ne pas la coller dans l'historique. `200` couvre `ok`, `degraded` **et** `skipped: true, reason: lock_held` ; vérifier le corps. Un échec final renvoie `500`.
4. Après un arrêt brutal, démarrer un seul processus. `recoverInterruptedJobs()` marque les exécutions restées `running`, rejoue la file vault puis relance les jobs concernés ; il suppose qu'aucun autre scheduler ne travaille encore. Une exécution déjà marquée `failed` par timeout n'est pas considérée comme `running` à reprendre automatiquement. Les occurrences calendaires manquées pendant l'arrêt ne sont pas toutes rattrapées.

## 3. Vault divergent ou verrouillé

1. Pour un diagnostic sans aucune écriture (ni verrou ni index), lancer `npm run vault:audit` (rapport JSON, code 0 ; voir `docs/OBSIDIAN-ORGANISATION.md`). Consulter ensuite `/api/v1/admin/vault/integrity` (POST authentifié) : doublons d'ID, liens cassés ou ambigus, index incohérent, blocs `HUMAN` mal formés, hashes différents. Ne pas effacer les notes humaines ; résoudre les ambiguïtés et conserver une copie. Les conflits `AUTO` sont enregistrés sous `00_Inbox/conflicts/` ; déplacer le contenu pertinent dans le bloc `HUMAN` de la note cible après examen.
2. **Filesystem** : `.vault.lock` est acquis atomiquement. Un verrou bien formé de plus de 30 s n'est récupéré que si le PID enregistré est considéré mort, ou si le verrou date d'avant le démarrage de la machine (son PID a pu être réattribué). **Au démarrage**, un vault verrouillé, inaccessible ou en lecture seule n'empêche plus d'ouvrir l'application : l'état est dégradé et la synchronisation est retentée après 35 s, puis chaque minute. Un verrou mal formé est récupéré après 30 s d'après son mtime ; un `.vault.lock.reclaim` résiduel n'est récupéré qu'après une péremption longue. Le test PID suppose un espace de processus fiable : ne pas partager le vault entre machines/conteneurs avec espaces PID différents sans coordination externe.
   **Note refusée** (repères `HUMAN` ou `AUTO` effacés, identifiant en double, nom déjà pris) : elle est laissée telle quelle, les autres sont synchronisées. La liste est dans Paramètres > Obsidian et dans le détail du job `vault_sync` (`notes_refused`).
3. **REST** : le test puis l'écriture du verrou ne sont pas atomiques entre processus. Un seul écrivain est autorisé ; tout verrou résiduel, même ancien, exige un examen humain. Arrêter et vérifier tous les écrivains, conserver une copie du fichier de verrou et du vault, puis retirer le verrou orphelin par le moyen d'administration approprié avant redémarrage. Ne jamais le purger simplement parce que 30 s se sont écoulées.
4. Après correction, rejouer la file via `POST /api/v1/admin/vault/replay-queue`, ou le job `vault_sync`, puis relancer le contrôle d'intégrité. Ne pas supposer qu'un rejeu a réussi tant que `remaining` ou `pending_writes` n'est pas nul. `npm run vault:sync` synchronise aussi la base et peut déclencher la reprise de jobs au démarrage : ne l'utiliser que lorsque les autres écrivains sont arrêtés.
5. Les contrôles de symlinks détectent les liens présents mais ne ferment pas toutes les courses entre vérification et écriture. Réserver les permissions d'écriture du vault **et de ses répertoires parents** à des comptes de confiance. Un éditeur Obsidian qui ne respecte pas le verrou peut modifier une note entre sa lecture et son remplacement : suspendre les éditions humaines pendant la synchronisation, puis vérifier les blocs `HUMAN` et conserver des sauvegardes.

## 3 bis. Synchronisation Obsidian pilotée depuis l'application

Tout se règle dans **Paramètres → Obsidian** (session administrateur, scope `admin:jobs`) ; aucune commande n'est nécessaire.

1. **Réglages et priorité** : mode (`auto`, dossier local, API REST), dossier du vault, URL et clé du module « Local REST API », vérification TLS, intervalle (1 à 1440 min), synchronisation automatique, détection des modifications, historique Git. Ils sont enregistrés dans la table `vault_settings` (migration 034) et priment, champ par champ, sur `.env` (`OBSIDIAN_*`, `VAULT_SYNC_INTERVAL_MINUTES`, `VAULT_AUTO_SYNC`, `VAULT_WATCH`, `VAULT_GIT_BACKUP`), qui prime lui-même sur les défauts de `src/config.js`. Un champ remis à `null` (API) ou « Revenir à la configuration serveur » (interface, `DELETE /api/v1/admin/vault/settings`) rétablit la configuration serveur. Les scripts lancés depuis l'application et `npm run vault:sync` utilisent la même configuration effective.
2. **Clé REST** : chiffrée AES-256-GCM avec `PROVIDER_SECRETS_KEY` (sans cette clé maîtresse, l'enregistrement est refusé), jamais renvoyée (`has_rest_key` seulement), jamais journalisée. Changer de clé maîtresse rend la clé enregistrée illisible : l'application démarre alors sur la configuration serveur et l'erreur apparaît dans l'état ; ressaisir la clé.
3. **Validation** (`POST /api/v1/admin/vault/settings/test`, bouton « Tester », sans aucune écriture) : chemin absolu (ou `~/…`), hors répertoires système et racines trop larges (`/`, `/home`, dossier personnel…), ni le dépôt ni ses dossiers de code/données, sans chevauchement avec `VAULT_BACKUP_DIR` ni avec la base SQLite, dossier existant non symbolique ou créable, accessible en écriture ; URL REST sans identifiants ni chemin, HTTPS + TLS vérifié en production ; en mode REST, listage authentifié de la racine du vault distant.
4. **Application à chaud** (`PUT /api/v1/admin/vault/settings`, bouton « Enregistrer ») : sous le verrou du job `vault_sync` (409 si une synchronisation tourne), l'instance vault partagée par les routes, le scheduler, le pipeline et le pont MCP est reconfigurée, la structure créée, l'intervalle du job et la surveillance mis à jour, puis une synchronisation complète est lancée. Changer de dossier ne déplace ni ne supprime l'ancien vault : copier d'abord les notes humaines si nécessaire (les blocs `HUMAN` ne sont jamais réécrits).
5. **Automatisme** : (a) job `vault_sync` à l'intervalle réglé (désactivable : synchronisation manuelle seulement) ; (b) écritures événementielles déjà en place — prévisions, recommandations, rapport hebdo, leçons, stratégies et journal écrivent leur note dès leur création ; (c) Mode 1 : surveillance `fs.watch` récursive (anti-rebond 2 s, plafond 15 s, `.obsidian/`, `.git/`, fichiers cachés, verrou, index et fichiers temporaires ignorés) qui compare les notes modifiées à l'index et le reconstruit en lecture seule si une note a été créée, modifiée, renommée ou supprimée dans Obsidian, pour que `getCompanyContext()` voie les notes humaines. Mode 2 : pas de surveillance, l'intervalle sert de sondage. La surveillance démarre avec le scheduler (`ENABLE_SCHEDULER=true`) et s'arrête à l'arrêt du serveur ; si la plateforme ne la permet pas, l'état l'indique et l'intervalle reste actif.
6. **« Synchroniser maintenant »** (`POST /api/v1/admin/vault/sync`) : équivalent de `npm run vault:sync` (base → vault, mémoire technique, sauvegarde Git en Mode 1 si autorisée, contrôle d'intégrité), exécuté comme une exécution du job `vault_sync` (`job_runs`, délai 60 s, reprises) et audité (`vault_sync_now`). L'état (`GET /api/v1/admin/vault/status`) donne mode, emplacement, dernière synchronisation, notes écrites, écritures en file, surveillance, prochaine exécution et dernière erreur.
7. **Démarrage avec un réglage injoignable** (ex. mode REST alors qu'Obsidian est fermé) : l'application démarre sur la configuration serveur (`fallback_to_server_config: true` dans l'état) afin que le réglage reste corrigeable depuis l'interface ; réenregistrer les réglages une fois Obsidian ouvert.
8. **Historique Git du vault** (`git_backup`, migration 035, `VAULT_GIT_BACKUP`, Mode 1) : AEGIS ne crée jamais de dépôt dans le vault sans accord. `ask` (défaut) : un dossier `.git` déjà présent reçoit les nouvelles versions ; sinon rien n'est créé, la carte Obsidian propose « Activer l'historique Git » ou « Ne pas versionner » et les exécutions notent `skipped: consent_required` (le job n'est pas dégradé pour cela). `on` : `git init` si nécessaire, puis une version à chaque « Synchroniser maintenant » et à la sauvegarde de nuit (la synchronisation périodique `vault_sync` ne commite pas). `off` : aucun commit (`skipped: disabled`) ; un historique existant n'est pas supprimé. Un accord `on` enregistré dans l'application est annulé si le dossier du vault change sans être redonné. L'état donne `git_backup`, `git_backup_source`, `git_repository` et `git_consent_required`.
9. **Vault déplacé (ex. sorti de OneDrive vers un dossier local)** (`auto_relocate`, migration 036, `VAULT_AUTO_RELOCATE`, défaut activé, Mode 1 seulement) : au démarrage — avant toute écriture — puis au plus toutes les 10 min au passage du job `vault_sync`, AEGIS lit sans écrire le registre des vaults d'Obsidian (`obsidian.json` : Windows `%APPDATA%\obsidian\`, macOS `~/Library/Application Support/obsidian/`, Linux `~/.config/obsidian/`, Flatpak `~/.var/app/md.obsidian.Obsidian/config/obsidian/`, Snap `~/snap/obsidian/current/.config/obsidian/` ; `OBSIDIAN_CONFIG_PATH` pour un autre fichier, `off` pour couper). Le vault configuré est **périmé** s'il est dans un dossier synchronisé (segment `OneDrive*`, `Dropbox`, `iCloud Drive`/`Mobile Documents`, `Google Drive`/`My Drive`), absent, sans `.obsidian` ou inconnu d'Obsidian (ces deux derniers critères seulement si le registre est lisible). Un vault déclaré est **candidat** s'il existe, contient `.obsidian`, n'est pas dans un dossier cloud et passe la validation d'un chemin saisi. AEGIS bascule seul si et seulement si le vault est périmé et qu'**un seul** candidat porte la marque AEGIS (`13_Templates/TEMPLATE--note-meridien.md`, ou `vault_index.json` + `01_Entreprises/`) — à défaut, un seul candidat de même nom de dossier ; un ex æquo n'est départagé que par le vault ouvert dans Obsidian s'il est unique. Exceptions : le vault par défaut du dépôt (`./Méridien-Vault`) n'est jugé périmé que si Obsidian déclare un vault marqué AEGIS ; un dossier choisi par une personne dans l'application n'est remis en cause que s'il a disparu ou est dans un dossier cloud. Bascule : réglage `vault_path` enregistré (acteur `system:auto-relocate`), entrée d'audit `vault_auto_relocate` (de, vers, raison), avertissement dans le journal, reconfiguration à chaud puis synchronisation complète vers le nouveau dossier ; l'ancien dossier n'est jamais modifié, déplacé ni supprimé et aucun fichier n'est copié ; un accord Git `on` n'est pas reporté (un `.git` déjà présent dans le nouveau dossier continue d'être alimenté). Sinon (plusieurs candidats, aucun, désactivé), rien ne change et l'état expose `relocation` (`stale`, `reason`, `candidates`, `suggested`, `ambiguous`). La carte Obsidian affiche les « Vaults détectés dans Obsidian » (badges ouvert, cloud, AEGIS, utilisé) avec « Utiliser ce vault » (`POST /api/v1/admin/vault/relocate`, audité `vault_relocate`), un bandeau si le vault est périmé ou vient d'être relocalisé (`last_relocation`), et le choix « Relocalisation automatique ». **Cas Windows OneDrive → local** : mettre à jour AEGIS et redémarrer ; si le vault local est ouvert dans Obsidian et contient les fichiers AEGIS, la bascule est automatique, sans modifier `.env` (le réglage enregistré prime sur `OBSIDIAN_VAULT_PATH`).

## 4. Sauvegarde et restauration

**Sans console : page Opérations (`/operations`, session administrateur).** Sauvegarde vérifiée (`db:backup` puis essai de restauration), essai d'une sauvegarde, diagnostic de rétention, recherche et suppression des cours de jours fériés, import de données (fichier JSON, 5 Mo au plus), contrôle de préparation (`ops:check`), audit du vault, relance de la collecte complète, audit de biais, études Alpha158 et de découverte. Les lancements sont asynchrones, journalisés (`operation_run` / `operation_finished`), historisés dans `operation_runs` et exclusifs par opération ; ceux qui modifient des données exigent une confirmation. Les scripts `npm run` restent disponibles.

**Restaurer depuis l'application** (clé `admin:owner`) : « Restaurer une sauvegarde » essaie la sauvegarde puis enregistre la demande à côté de la base (`<DB_PATH>.restore-pending.json`). Le serveur l'applique au démarrage suivant, avant d'ouvrir la base, en conservant `<DB_PATH>.before-restore-*` ; le résultat s'affiche sur la page et dans l'audit. « Arrêter AEGIS maintenant » arrête le processus (code 0) : le relancer par son raccourci ; un superviseur configuré pour ne redémarrer qu'en cas d'échec ne le relancera pas. La demande n'est consommée qu'une fois : si des fichiers `-wal`/`-shm` subsistent (arrêt brutal, autre processus ouvert sur la base), elle échoue sans rien remplacer et doit être préparée à nouveau après un arrêt propre. Restaurer réactive les clés révoquées depuis la sauvegarde et fait disparaître celles créées depuis.

Le job `vault_backup` s'exécute à **03:00 dans `TIMEZONE`** : il produit un snapshot SQLite vérifié (`integrity_check` et `foreign_key_check`), puis un commit Git (seulement si l'historique Git est autorisé ou déjà présent, voir § 3 bis) et un snapshot filesystem du vault. Chaque snapshot SQLite subit ensuite un **essai de restauration réel** (`verifyRestore` : même chemin que `db:restore`, vers un répertoire temporaire, puis comptage de chaque table et contrôle des migrations attendues). Un snapshot qui échoue est renommé `*.sqlite.restore-failed` (quarantaine, jamais réutilisé) et le job échoue ; une règle d'alerte `job_health` (page Alertes, scope `admin:jobs`) prévient alors l'exploitant, par webhook si `ENABLE_ALERT_WEBHOOKS=true`. Rétention : les `SQLITE_BACKUP_RETENTION` snapshots les plus récents (14 par défaut) ; les fichiers d'autres noms ne sont jamais touchés. Mesure sur la base réelle (640 Mo, 1,28 M lignes) : sauvegarde 4 s, essai de restauration 5 s. Les deux snapshots ne sont **pas atomiques ensemble**. En mode REST, SQLite est sauvegardé mais le vault distant n'est ni commité ni sauvegardé automatiquement ; le job est alors dégradé. Prévoir une sauvegarde externe du vault REST.

Pour un point de restauration cohérent, arrêter tous les écrivains et le scheduler, vérifier l'absence de travail en cours, puis sauvegarder SQLite et le vault sans reprise entre les deux. `npm run db:backup` crée un fichier privé dans `VAULT_BACKUP_DIR/sqlite/`; sauvegarder le vault arrêté par un procédé externe fiable et chiffré. En fonctionnement, le snapshot SQLite seul reste cohérent en mode WAL, mais ne constitue pas une sauvegarde commune avec le vault. Les snapshots locaux du job excluent `.git` et les verrous. L'essai automatique couvre la restauration de la base ; conserver les sauvegardes hors machine, vérifier les permissions et tester aussi la restauration du vault.

Restauration SQLite, **service arrêté** :

```bash
# Une base existante est protégée par défaut. --force conserve une copie préalable.
npm run db:restore -- ./chemin/vers/snapshot.sqlite --force
```

Le script valide le snapshot et refuse de restaurer si des fichiers `-wal` ou `-shm` sont présents. Ne pas les supprimer aveuglément : ils peuvent contenir des transactions ; conserver une copie cohérente DB/WAL/SHM et faire examiner/recoverer la base avant de poursuivre. Pour le vault, restaurer le snapshot correspondant dans un emplacement vide isolé, vérifier son contenu et ses blocs `HUMAN`, puis le mettre en place après sauvegarde de l'ancien vault. Redémarrer un seul écrivain, examiner la file, synchroniser si nécessaire et contrôler l'intégrité. Les sauvegardes SQLite/vault non simultanées peuvent nécessiter une réconciliation manuelle.

## 5. Importer des données autorisées et activer les connecteurs live

`npm run import:market -- ./donnees-autorisees.json` accepte un objet JSON avec `companies` (tableau obligatoire) et `quotes` (tableau optionnel). Chaque société exige `ticker`, `name`, `sector`, `country`, `currency` et `source`. Chaque cours exige `ticker`, `date` (`AAAA-MM-JJ`), `close` (nombre strictement positif) et `source`. Les champs `open`, `high`, `low`, `adj_close`, `volume` sont optionnels ; aucune valeur manquante n'est fabriquée. L'import est transactionnel et un ticker de cours doit exister dans la base ou dans l'import.

Une clôture ne doit être attestée que si une source autorisée l'a explicitement vérifiée : fournir ensemble `close_verified_at` (ISO avec fuseau) et `close_verification` (description réelle de l'attestation). Pour les places prises en charge, l'horodatage doit être au moins une heure après la clôture normale et ne pas être futur. La preuve est une déclaration, pas une signature ; l'opérateur doit vérifier le fournisseur. Modifier le cours ou sa source sans nouvelle preuve invalide l'ancienne. Une prévision doit avoir été émise avant le début de la date de séance pour entrer dans la calibration.

Configurer `ENABLE_LIVE_FETCH=true`, les deux URL de cours, les flux RSS souhaités, et si disponibles `DIVIDENDS_FEED_URL`/`DIVIDENDS_FEED_TOKEN` et `EARNINGS_FEED_URL`/`EARNINGS_FEED_TOKEN`. En production, les URL doivent être HTTPS sans identifiants intégrés ; aucune redirection n'est suivie. Vérifier les droits d'utilisation, la disponibilité et la qualité de chaque fournisseur. Les connecteurs de cours intégrés ne fournissent **pas** d'attestation de clôture : une cotation live seule ne débloque pas la résolution automatique.

**Univers et validation (densification).** Le job `ingest_universe` (samedi 06:30) découvre les émetteurs cotés à Paris qui publient de l'information réglementée (AMF Info-financière, agrégation `group_by`), valide chaque symbole sur Yahoo (EUR, `EQUITY`, cotation récente) et les ajoute hors liste de suivi (`watchlist = 0`, secteur « Non classé », `UNIVERSE_MAX`, `ENABLE_UNIVERSE`). Historique de cours et dividendes couvrent tout l'univers (paquets de 4 requêtes parallèles) ; vue globale, prévisions, rapport et actualités restent centrés sur la liste de suivi. Le job `model_validation` (dimanche 19:40, et pendant la première collecte) rejoue le modèle de prévision en walk-forward sur l'historique réel (une origine par mois de séances, résolution à 90 jours, aucune donnée postérieure à l'origine, fenêtres traversant une rupture ×2,5 non ajustée exclues) ; ses résultats calibrent la largeur et le biais des intervalles tant que les prévisions réelles résolues sont insuffisantes (`/api/v1/model/validation`, carte sur la page Prévisions). `forecast_daily` (19:05, jours ouvrés) émet les prévisions de la liste de suivi après la collecte de l'historique du jour. Une stratégie peut porter sur l'univers (`universe: true`) : seules les sociétés à ≥ 500 séances, sans rupture sur 3 ans et à capitaux médians ≥ 1 M€/jour sont éligibles ; un rendement signalé ≥ 8 % (versement exceptionnel probable) n'entre pas dans le facteur dividende.

**Mode réel (défaut).** Une base vide reçoit la liste de suivi `config/watchlist.json`, puis la première collecte réelle démarre seule avec `npm start`, ou au premier plan avec `npm run bootstrap:real` (ajouter `--force` pour relancer). Elle enchaîne référentiel, 10 ans de cours, dividendes, fondamentaux ESEF, change, séries macro, AMF, actualités, cours du jour, prévisions et rapport hebdomadaire ; elle dure de 3 à 5 minutes. La démo fictive est opt-in : `SEED_DEMO_DATA=true`, sur une base séparée. Les clôtures sont attestées automatiquement au relevé, une fois la séance close depuis plus d'une heure. Après un redémarrage, la santé restaure le dernier contact réel de chaque source depuis `job_runs` (7 jours).

Les cours sont récupérés de façon redondante, en essayant d'abord `quotes_primary` (Stooq), puis `quotes_fallback` (`QUOTES_FALLBACK_URL`, puis `YAHOO_CHART_URL_1` et `YAHOO_CHART_URL_2` en cas d’échec) et `quotes_fmp` (Financial Modeling Prep, clé `FMP_API_KEY` fournie par l'opérateur, respecter les quotas du fournisseur : aucun limiteur de quota global n'est implémenté). Les dividendes utilisent le flux déclaré s'il est configuré ainsi que Yahoo (`dividends_yahoo`) ; les résultats utilisent le flux déclaré s'il existe, sinon FMP si une clé est fournie (pas de basculement automatique après échec du flux déclaré). Les signaux macro (taux de change EUR/USD, GBP, JPY, CHF, CAD ; liste `FX_QUOTE_CURRENCIES`) viennent d'abord de `macro_ecb_fx` (série EXR), l'API SDMX publique du BCE Data Portal (`ECB_DATA_API_URL`, sans clé, publication vers 16 h CET les jours ouvrés TARGET, réutilisation libre avec mention « Source : statistiques BCE »), puis, si elle échoue, de `macro_frankfurter` (republication des mêmes taux BCE). Les signaux persistés portent `source = live:ecb-exr` ou `live:frankfurter-ecb`. Derrière un proxy HTTP sortant, `fetch` de Node n'utilise `HTTPS_PROXY` que si `NODE_USE_ENV_PROXY=1` est défini (et `NODE_EXTRA_CA_CERTS` si le proxy présente son propre certificat) ; la latence BCE observée varie de 0,6 à plus de 8 s, d'où un éventuel relèvement de `LIVE_FETCH_TIMEOUT_MS`. L'information réglementée des émetteurs suivis (`regulatory_amf`, job `ingest_regulatory`, horaire 06:00-22:00) vient du flux AMF Info-financière diffusé par la DILA (`AMF_INFO_FINANCIERE_URL`, sans clé, Licence Ouverte 2.0) : filtre sur les ISIN de la table `companies`, fenêtre `AMF_LOOKBACK_DAYS` (30 j par défaut), au plus 2 000 enregistrements par exécution (flux marqué dégradé au-delà) ; seules les métadonnées sont stockées (`regulatory_publications`), le PDF reste chez la DILA (`fr.ftp.opendatasoft.com`) et s'ouvre depuis la fiche société ; l'horodatage est conservé brut (`published_at_raw`), le flux annonçant `+00:00` tout en déclarant un fuseau séparé. Hors mode live, aucune publication n'est produite. Les flux RSS (AMF, Les Échos, France info) alimentent l'actualité. Ces sources sont toutes visibles dans `getSourcesHealth()` et le job `ingest_macro` les rafraîchit.

## Moteur LLM multi-fournisseurs (opt-in)

Le pipeline conserve sept couches configurées, mais la couche `secteur` est neutralisée et signalée indisponible jusqu'à ce qu'un vrai signal sectoriel relatif soit validé (ADR-013). Les six autres couches disponibles sont fondamentaux, dividendes, macro, actualités, politique et Discord. Le moteur LLM multi-fournisseurs (`src/engine/llm.js`, activé explicitement par `ENABLE_LLM=true`) peut produire une narration et un ajustement directionnel borné sur les couches présentes. Il est désactivé par défaut ; son activation transmet des données aux fournisseurs configurés et peut rendre l'analyse non reproductible. Si tous les fournisseurs sont indisponibles, la couche conserve son signal déterministe (dégradation gracieuse, aucune valeur inventée).

Lorsque l'option est activée, la rotation ordonnée des fournisseurs multiplie les sources disponibles : les **clés sans clé** (OVHcloud, Kilo Code, LLM7) répondent immédiatement ; les **clés fournies par l'opérateur** (Groq, OpenRouter, Gemini, Cloudflare, NVIDIA, ModelScope, Cohere) s'activent dès qu'elles sont déclarées dans `.env`. Chaque fournisseur porte son propre disjoncteur. Le job `llm_analyze` peut alors analyser plusieurs actions simultanément pendant les heures de marché. La santé des fournisseurs LLM est exposée dans `/health` sous `llm`.

Le calendrier gère les week-ends et les horaires normaux de `.PA`, `.AS`, `.DE`, `.MI`, `.L` ; il ne couvre pas exhaustivement jours fériés et séances écourtées. Examiner les échéances bloquées et les attestations, sans remplacer un jour manquant par un cours antérieur. Les flux RSS sans date de publication utilisable sont rejetés ou signalés incomplets ; les formats acceptés sont les dates ISO et les timestamps ISO avec fuseau, ou les dates RFC usuelles avec année à quatre chiffres et fuseau explicite. En cas de source HS, surveiller le mode dégradé et la réouverture du circuit breaker ; un cache ou un repli n'atteste pas une clôture.

## 6. Synchronisation Discord et console d'administration

- Déclarer uniquement les canaux autorisés dans `discord_sources` : `bot_official` avec `DISCORD_BOT_TOKEN` et `channel_id`, ou `authorized_export` avec `DISCORD_EXPORT_PATH`. Le job ingère dans sa fenêtre configurée puis tente la résolution des échéances attestées. Les intégrations dépendent des permissions et du service réel ; un test simulé ne les valide pas.
- L'ingestion exige un auteur, un texte, une date de publication valide non future, un ticker et un prix d'entrée explicite. Une cible seule ne vaut pas prix d'entrée. Sans échéance explicite, le signal nécessite une revue humaine. La confiance d'extraction n'est pas une probabilité de succès ; le Brier Discord reste `null`.
- Dans `/admin`, approuver une demande délivre une clé à moindre privilège une seule fois ; créer/révoquer les clés, rejouer la file et contrôler l'intégrité y sont audités. Une session liée à une clé révoquée est invalidée immédiatement.

### Couverture, arrêt et rétention

Le repli Yahoo des dividendes interroge chaque valeur surveillée sur cinq ans ; les échecs partiels apparaissent dans les détails du job. La date ex-dividende distingue les paiements d’un même ticker, exercice et libellé ; pour corriger une date plutôt que créer un nouvel événement, le fournisseur doit transmettre un identifiant stable. La migration descendante 006 refuse toute fusion de versements et échoue si l’ancienne clé ne peut pas les représenter. Les événements précédemment écrasés ne peuvent pas être reconstitués par la migration 006 : réingérer la source ou restaurer une sauvegarde et vérifier les données.

Le serveur accepte les lectures pendant le bootstrap ; les écritures reçoivent 503 jusqu’à la fin de la récupération. `/health` expose `bootstrap` ; un échec empêche le scheduler de démarrer et exige une intervention. À SIGTERM/SIGINT, les connexions, le bootstrap et les jobs en cours sont drainés avant fermeture SQLite, avec un délai maximal de 30 secondes ; si ce délai est dépassé le processus se termine en erreur et la reprise peut être nécessaire.

Les snapshots SQLite et vault ne sont pas purgés automatiquement. Définir une rétention externe adaptée (par exemple conserver des copies quotidiennes, hebdomadaires et hors site), surveiller l’espace disque et les échecs de sauvegarde, tester les restaurations avant toute purge, et ne jamais supprimer l’unique copie vérifiée.

## 7. Laboratoire de recherche quantitative

Le registre est consultable avec une clé d'administration (scope `admin:jobs`). La commande est synchrone et bornée ; le résultat reste expérimental, même si la réponse contient `candidate_for_human_review` :

```bash
curl -X POST http://127.0.0.1:3000/api/v1/admin/research/run \
  -H "Authorization: Bearer $DEFAULT_ADMIN_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"ticker":"AIR.PA","horizon":5,"candidate_limit":128,"costs_bps":10,"seed":20261203}'
```

Lister les expériences, y compris les échecs, via `GET /api/v1/admin/research/experiments`; consulter un détail paginé via `GET /api/v1/admin/research/experiments/{id}` et les définitions via `/api/v1/admin/research/features`. Le service requiert des clôtures attestées par défaut. `allow_unverified=true` est réservé au mode exploratoire hors production et les sources seed/demo restent exclues. Un test final historique réutilisé à travers plusieurs expériences n'est plus indépendant ; conserver l'intégralité des tentatives et réserver de nouvelles périodes pour les confirmations.

Pour automatiser le cycle hebdomadaire, activer volontairement `ENABLE_RESEARCH_AUTORUN=true` avec `ENABLE_SCHEDULER=true`. Un job supplémentaire `research_discovery` est alors ajouté, le dimanche à 22 h (fuseau `TIMEZONE`) ; il traite un seul ticker surveillé par passage et exige au moins 301 clôtures déclarées attestées. Sinon il est omis, et il ne fait aucun backfill de données. Les décisions de recherche ne mettent jamais à jour les prévisions, poids, stratégies ou modèles de production.

Voir [`docs/QUANTITATIVE-RESEARCH.md`](./docs/QUANTITATIVE-RESEARCH.md) pour les formules, seuils, limites statistiques et décisions Ray/Dask/Polars/DuckDB/PyTorch/JAX. Le socle actuel n'a ni calcul distribué, ni GPU, ni modèles Transformer/TCN/RNN entraînés ; le nombre de configurations générables ne préjuge d'aucune performance.

## V8 — signaux documentaires

1. Lancer `npm ci`, puis `npm run verify:all` avant déploiement local.
2. Sauvegarder la base selon les procédures existantes avant migration en usage réel.
   Migrations 008 et 009 appliquées au démarrage ; aucun effacement requis.
3. Pour EDGAR, renseigner un vrai contact dans `SEC_CONTACT_EMAIL` et activer
   `ENABLE_LIVE_FETCH=true` ; job `ingest_insider` quotidien 06:30.
4. Pour le catalogue HATVP, activer volontairement `ENABLE_POLITICAL_FETCH=true` ;
   job `ingest_political` lundi 06:40. Lire les conditions et la politique de rétention.
5. Pour les États-Unis politiques : revue humaine du document, des dates, bornes de
   montants et correspondance ticker, puis import dans `/politique` après connexion
   administrateur. Source/ligne stable obligatoire. Aucun accès eFD automatique.
6. Les classements `/movers` réutilisent les cours locaux : importer ou collecter
   des séries réellement autorisées. Les données seed ne peuplent pas ce classement.
7. Consulter la santé des sources et les détails des jobs ; un échec laisse les
   données précédentes en place. Toujours contrôler leur date de fraîcheur.
8. `/recherche` nécessite une session administrateur ; les expériences gardent les
   protections statistiques et restent hors production. LLM/Discord/Obsidian conservent
   leurs réglages et permissions existants, aucune clé réelle ajoutée par V8.

Sur l’aperçu de cette session, réseau live et scheduler sont désactivés, données
historiques de démonstration explicitement signalées. Ce n’est pas une instance
financière réelle. Les fichiers de l’aperçu sont temporaires et isolés du dépôt.

### Budget de collecte SEC

`INSIDER_FETCH_BUDGET_MS=120000` par défaut, plafonné à 150000 ms sous le timeout
scheduler de 180000 ms. Ce budget comprend attente du quota, connexion et lecture.
Consulter `sources_incomplete` du job : `reason=budget_exhausted` indique une
collecte partielle, pas une absence d’activité. Les lignes terminées sont conservées ;
les titres restants seront priorisés par rotation à l’exécution suivante y compris après
redémarrage si la même base est utilisée (migration 010). Ce curseur représente
une priorité de parcours, pas une liste de dépôts terminés. Réduire l’univers ou revoir
le calendrier plutôt que supprimer les bornes et contourner le quota SEC.


### Checkpoint SEC dans les sauvegardes

La table `ingestion_checkpoints` (010) conserve source, prochain titre et date de
mise à jour, sans contact ou secret. Sa migration est automatique au prochain
démarrage ; sauvegarder la base avant mise à jour réelle comme pour toute migration.
La restauration d’une sauvegarde restaure aussi la priorité de parcours de l’époque.
Une priorité ancienne peut causer des relectures, jamais une preuve d’exhaustivité.
Ne pas lancer de migrations down sur un service actif. Voir `docs/SEC-CHECKPOINTS.md`.


## Métadonnées SEC — 2026-12-14

La migration additive 011 s’applique au démarrage du nouveau code ; sauvegarder la base auparavant. Les anciennes lignes gardent des métadonnées null jusqu’à récupération correspondante. Une heure d’acceptation sans fuseau explicite provoque une erreur de métadonnées du titre, pas une interprétation selon le fuseau local. Ne pas contourner cette validation pour simuler une couverture. Voir docs/SEC-METADATA.md.


## Registre SEC — 2026-12-14

012 ajoute sec_filing_observations au prochain démarrage du nouveau code. Sauvegarder avant migration. Le job ingest_insider expose filing_observations dans ses détails ; un nombre positif ne signifie pas succès ou nouvelle transaction. Un lot dégradé peut produire des observations sans ligne financière. Prévoir croissance disque/sauvegardes ; pas de purge automatique. Lire docs/SEC-OBSERVATIONS.md pour les états et requêtes locales, et ne pas appliquer de down sur un service actif.


## Diagnostic SEC — 2026-12-14

Diagnostic local disponible via GET /api/v1/admin/insider/observations avec clé/session admin:jobs (voir docs/SEC-DIAGNOSTICS.md). Pas de migration supplémentaire. Si history_truncated=true, poursuivre avec before_id=next_before_id et offset=0, même si data est vide après filtres. Compteurs dans la fenêtre uniquement ; complete_market_coverage reste false. Les dates filtrent observed_at UTC. Aucun nouveau panneau dans /admin, ni activation réseau.


## Provenance des croisements — 2026-12-14

Après mise à jour, certaines chronologies affichent Donnée manquante à la place d’une ancienne date de collecte : cette date était une insertion locale. Le JSON conserve stored_at séparément. Pas de migration supplémentaire. Voir docs/CROSSREF-PROVENANCE.md ; aucune récupération ne doit être imputée depuis stored_at.


## Fiabilité movers — 2026-12-14

Les movers peuvent maintenant afficher Donnée manquante pour collecte : updated n’est plus réutilisé comme preuve de récupération. Lire stored_at/updated_at et excluded_by_reason en JSON. Clôture courante attestée ne suffit pas : comparison_attested exige les deux observations. Pas de migration ; voir docs/MOVERS-RELIABILITY.md.


## Interface diagnostic SEC — 2026-12-14

Dans /admin, section Diagnostic des dépôts SEC : filtrer puis paginer, Fenêtre plus ancienne reste disponible même sans résultat si historique tronqué. Réinitialiser repart du début. Les compteurs ne concernent que la fenêtre et aucun bouton ne relance le collecteur ou ne répare les données. Voir docs/SEC-DIAGNOSTICS-UI.md. Clé/session admin:jobs existante requise.


## Politique commune de provenance — 2026-12-14

Après mise à jour, des lignes marquées demo/démonstration ou unverified avec espaces peuvent disparaître des classements et attestations calculées : filtrage conservateur corrigé, pas suppression de données. Aucune migration, nouveau service ou clé. Les anciens rapports stockés ne sont pas réécrits. Voir docs/SOURCE-PROVENANCE-POLICY.md et docs/READINESS.md.


## File SEC durable — 2026-12-14

Migration013 applique la file SEC au prochain démarrage du code ; sauvegarder auparavant. Examiner sec_filing_queue en lecture : state pending/needs_review, failure_count et last_error_code. Needs_review après3échecs n’est pas purgé et rend le titre dégradé ; pas encore de bouton de reprise humaine. Le panneau d’observations012 n’affiche pas cette file. Détails et requête SELECT : docs/SEC-DURABLE-QUEUE.md. Ne pas down013 sur service actif : travail non acquitté supprimé.


## Revue administrative de file SEC — 2026-12-14

Dans /admin, File durable SEC — revue des échecs : consulter document/erreur, choisir un motif réel, confirmer explicitement. Le titre doit être enwatchlist et la version actuelle ; sinon409 et recharge. Le succès annonce un futur essai, pas un téléchargement. Audit sec_queue_retry obligatoire ; panneaudit→rollback. Aucunepurge. Détails docs/SEC-QUEUE-REVIEW.md. LecteurJSON renvoie413 au-delà de4Ko pour revue, sans exposer l’erreur interne.


## Diagnostic de rétention — 2026-12-14

Diagnostic manuel : npm run db:retention-report -- --db /chemin/vers/une-copie.sqlite --as-of AAAA-MM-JJ --older-than-days N. Le seuil est une simulation, pas durée légale/adoptée. Aucun --apply ou purge. Sans seuil, compteurs dépendants null. Lire troncature/disponibilité ; freelist n’est pas espace restitué. Préférer sauvegarde cohérente, jamais copie isolée du principal WAL actif. Voir docs/RETENTION-DIAGNOSTIC.md.


## Respect des baux à la reprise — 2026-12-14

Reprise scheduler sécurisée : recoverInterruptedJobs décide sous BEGIN IMMEDIATE et ne retire plus un bail futur ou illisible ; deferred_count rend les refus visibles. Un bail absent/expiré permet le classement recovered, avec rollback sur erreur. Trois tests52 (dont deux connexions SQLite, pas deux processus OS) et fixture06 corrigée vers expiration réelle. Dernier verify:all403tests/23suites/0échec,syntaxe188/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Pas de garantie multi-worker/exactly-once : fencing, horloge et effets externes restent ouverts ; déploiement mono-instance recommandé. Après crash avec bail futur, prévoir une nouvelle reprise après expiration si scheduler désactivé. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md.


## Cycle de verrou scheduler — 2026-12-14

Acquisition alignée sur reprise : expiration illisible bloquée, pas assimilée à un abandon. Échec INSERT initial job_runs : libération du bail de notre owner et aucun handler démarré. tests53 ajoute trois tests (invalidité/expiration, registre refusé puis relance réussie, ancien owner ne supprime pas successeur). verify:all406tests/23suites/0échec,syntaxe189/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md complété. Crash entre acquisition et registre ou base indisponible peuvent laisser un bail jusqu’à expiration ; fencing/multi-processus non certifiés, mono-instance recommandé.


## Vérification entre processus OS — 2026-12-14

Conserver déploiementmono-instance. TestsOS vérifient concurrence/SIGKILL/timeout local mais ne certifientpas multi-worker. Commandereproduction : node --test tests/54-scheduler-processes.test.js ; workers/bases temporaires automatiques, pasdeclé. Expirationcrashsimulée explicitement. Voir docs/SCHEDULER-PROCESS-VERIFICATION.md avant touteextension.


## Fencing SQLite et quota partagé SEC — 2026-12-14

Livrés : writeFence.js (AsyncLocalStorage+triggersTEMP sur mutations des tables main existantes hors job_locks), contrôle owner/génération/expiration/validité monotone. Scheduler renouvelle dès exécution et backoff, ne ressuscite pas bail expiré, refuse retries/succès après perte ; libération conditionnée génération. Migration014 ajoute quotaSEC partagé par base, autorisations150ms sans crédits/réservations futures ; adaptateur injecte db au client, stockage indisponible ferme les départs. SIGSTOP/SIGCONT avec expirationréelle et successeur refuse ancienwriter ; quota4processus testé à horloge contrôlée. Tests54 cinq scénarios×10répétitions=50/50 ; tests55 cinq contrôlesfence/horloge/quota/backoff. Finalverify416/23/0,syntaxe193/lint/contrats/build/smoke. Migration rollbackfixtures réindexées après premierfull5échecs. Aucun nouveaupaquet/live/baseutilisateurmigrée. Sauvegardeavantmigration014. Limites : seules connexions/schema connus et handlersscopés protégés ; fichiersvault/effetsdistants/clientsSECsansquotaDb/interbases/IP restent hors garantie, donc mono-instanceproductionrecommandé. Voir docs/SCHEDULER-FENCING-AND-QUOTA.md.
