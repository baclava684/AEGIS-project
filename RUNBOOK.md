# RUNBOOK.md — Procédures d'exploitation & reprise sur incident

## 1. Un job planifié échoue (`status: "failed"` dans `/health`)

> Les cadences sont calendaires (ADR-009) : `GET /api/v1/admin/jobs` renvoie pour chaque job sa `schedule` et sa `next_run_at`. Un job manqué pendant un arrêt ne rattrape pas les occurrences passées.

1. Consulter `/health` ou la table `job_runs` + `errors` dans SQLite :
   ```bash
   node -e "import {openDatabase} from './src/db/database.js'; const db=openDatabase('./data/meridien.db'); console.log(db.prepare('SELECT * FROM job_runs ORDER BY started_at DESC LIMIT 10').all());"
   ```
2. Vérifier si `error_class` vaut `transient` (timeout réseau, source temporairement indisponible) ou `permanent` (schéma modifié, validation rejetée). Un handler qui dépasse `timeoutMs` est coupé et compté comme une tentative en échec (`Timeout job <nom> après N ms`).
3. Relancer manuellement le job une fois la cause traitée :
   ```bash
   curl -X POST http://127.0.0.1:3000/api/v1/jobs/vault_sync/run \
     -H "Authorization: Bearer $DEFAULT_ADMIN_API_KEY"
   ```
   La réponse est `200` si le job a abouti (`ok`/`degraded`) et **`500`** si les retries ont été épuisés (`status: "failed"`). L'historique `job_runs` est borné à 200 lignes par job.
4. Si un processus a été tué brutalement (`SIGKILL`), le redémarrage de `npm start` appelle automatiquement `scheduler.recoverInterruptedJobs()` : les verrous orphelins sont libérés, la file `vault_queue` est rejouée et les jobs interrompus sont relancés sans doublon.

## 2. Une source externe tombe (mode dégradé affiché)

1. L'UI affiche automatiquement la bannière `Données partielles` avec la liste `sourcesDown`.
2. Le circuit breaker s'ouvre après 5 échecs consécutifs pour 10 minutes, puis tente 1 sonde (`HALF_OPEN`).
3. Pendant ce temps, le repli (`quotes_fallback` ou les 2 autres flux RSS) et le cache SWR maintiennent le service disponible sans bloquer les autres couches.
4. Vérifier la connectivité/licence de la source, puis surveiller le retour automatique à `CLOSED` sur `/status`.

## 3. Le vault Obsidian diverge ou est verrouillé

1. **Conflit sur bloc `AUTO`** : aucune note humaine n'est jamais perdue. Ouvrir `Méridien-Vault/00_Inbox/conflicts/CONFLICT--*.md`, recopier ce qui est pertinent dans le bloc `<!-- HUMAN:START -->` de la note cible, puis archiver le fichier de conflit dans `99_Archive/`.
2. **Vault verrouillé** : si `.vault.lock` subsiste après un crash (> 30 s), le moteur le purge automatiquement. Les écritures en attente restent dans `vault_queue` et sont rejouées à la synchronisation suivante (`npm run vault:sync`).
3. **Vérifier l'intégrité** : lancer `integrity_check` via l'API ou `npm run vault:sync` pour lister les fichiers sans frontmatter, les liens cassés et les écarts SHA-256.

## 4. Console d'administration (`/admin`)

1. Se connecter avec une clé API `admin:jobs` (en développement : `DEFAULT_ADMIN_API_KEY`). La session est un cookie `HttpOnly` expirant après `SESSION_TTL_MS`.
2. **Demandes d'accès** : approuver délivre une clé `read:data` + `read:vault` affichée **une seule fois** — la copier avant de quitter la page ; refuser enregistre la décision.
3. **Clés API** : créer (scopes explicites) ou révoquer ; la révocation coupe immédiatement les sessions et les agents qui l'utilisent.
4. **Opérations vault** : contrôle d'intégrité, rejeu de la file `vault_queue`, snapshot.
5. **Jobs** : exécuter un job à la demande et consulter son statut ; le journal d'audit liste les 20 dernières actions.

## 5. Activer les connecteurs live

1. Renseigner `ENABLE_LIVE_FETCH=true` dans `.env`, puis les URL des sources : `QUOTES_PRIMARY_URL`, `QUOTES_FALLBACK_URL`, `NEWS_RSS_1_URL`…`NEWS_RSS_3_URL`.
2. Les flux sous licence (dividendes, résultats) exigent `DIVIDENDS_FEED_URL` / `EARNINGS_FEED_TOKEN` et `EARNINGS_FEED_URL` / `EARNINGS_FEED_TOKEN` ; un flux non configuré produit une erreur explicite, jamais une donnée inventée.
3. Redémarrer, puis vérifier `/status` : chaque source passe de `never_run` à `ok` ; un échec répété ouvre le circuit breaker et bascule en mode dégradé.
4. Pour revenir au mode local déterministe : `ENABLE_LIVE_FETCH=false`.

## 6. Synchronisation Discord

1. Déclarer chaque canal dans `discord_sources` (`access_mode` = `bot_official` ou `authorized_export`).
2. `bot_official` : renseigner `DISCORD_BOT_TOKEN` et `channel_id` ; la synchronisation est incrémentale (`last_message_id`).
3. `authorized_export` : renseigner `DISCORD_EXPORT_PATH` (JSON) ; l'ingestion est idempotente par `source_message_id`, un même export peut être relu sans doublon.
4. Le job `discord_ingest` (30 min) ingère puis résout les signaux arrivés à échéance. Sans configuration, il reste silencieux.

## 7. Restaurer un backup du vault

Le job `vault_backup` (cadence 24 h à compter du démarrage du processus) exécute un commit Git dans `Méridien-Vault/.git` et copie un snapshot dans `VAULT_BACKUP_DIR` (`./.vault-backups/vault-snapshot-YYYY-MM-DD`). Il fait partie des 13 jobs planifiés par `scheduler.start()` ; vérifier son `last_status` dans `/health` après chaque redéploiement.

```bash
# Option A : revenir au commit précédent dans le vault
cd Méridien-Vault && git log -n 5 --oneline && git checkout <commit> -- .

# Option B : restaurer un snapshot quotidien complet
cp -a ./.vault-backups/vault-snapshot-YYYY-MM-DD/. ./Méridien-Vault/
npm run vault:sync
```

## 8. Raccourci de bureau

Pour créer un raccourci « Méridien » sur le bureau (Windows `.lnk`, macOS `.command`, Linux `.desktop`) :

```bash
node scripts/install-shortcut.js
```

Option `--dir <dossier>` pour cibler un autre emplacement. Le raccourci exécute `scripts/launch.js` : il démarre le serveur s'il ne tourne pas déjà (port `PORT`, 3000 par défaut), puis ouvre le terminal dans le navigateur. Fermer la fenêtre du raccourci arrête le serveur. Prérequis : Node.js ≥ 22 et dépôt cloné sur la machine.
