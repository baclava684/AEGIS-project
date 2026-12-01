# RUNBOOK.md — Procédures d'exploitation & reprise sur incident

## 1. Un job planifié échoue (`status: "failed"` dans `/health`)

1. Consulter `/health` ou la table `job_runs` + `errors` dans SQLite :
   ```bash
   node -e "import {openDatabase} from './src/db/database.js'; const db=openDatabase('./data/meridien.db'); console.log(db.prepare('SELECT * FROM job_runs ORDER BY started_at DESC LIMIT 10').all());"
   ```
2. Vérifier si `error_class` vaut `transient` (timeout réseau, source temporairement indisponible) ou `permanent` (schéma modifié, validation rejetée).
3. Relancer manuellement le job une fois la cause traitée :
   ```bash
   curl -X POST http://127.0.0.1:3000/api/v1/jobs/vault_sync/run \
     -H "Authorization: Bearer $DEFAULT_ADMIN_API_KEY"
   ```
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

## 4. Restaurer un backup du vault

Les snapshots quotidiens (03:00 CET) sont stockés dans `VAULT_BACKUP_DIR` (`./.vault-backups/vault-snapshot-YYYY-MM-DD`) et chaque cycle de sync crée un commit Git dans `Méridien-Vault/.git`.

```bash
# Option A : revenir au commit précédent dans le vault
cd Méridien-Vault && git log -n 5 --oneline && git checkout <commit> -- .

# Option B : restaurer un snapshot quotidien complet
cp -a ./.vault-backups/vault-snapshot-YYYY-MM-DD/. ./Méridien-Vault/
npm run vault:sync
```
