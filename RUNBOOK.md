# RUNBOOK.md — Operations and incident recovery

## 1. Safe commissioning

1. Use **Node.js ≥ 22.16** and a database/vault reserved for the environment. Before any migration on an existing database, take and verify backups. Migrations 003 and 004 change provenance; `004.down` intentionally keeps its corrections and does not restore the old Discord Brier scores.
2. Configure `NODE_ENV=production`, `REQUIRE_AUTH_FOR_WRITES=true`, `COOKIE_SECURE=true`, `SESSION_SECRET` and `DEFAULT_ADMIN_API_KEY`: two distinct random secrets of at least 32 characters. Also declare `SITE_URL` (public HTTPS URL of the instance, e.g. `https://exemple.org`): it feeds the sitemap, the canonical URLs and the structured data, and production refuses to start without it. Do not put real secrets in the repository. Plan for an HTTPS reverse proxy, a firewall, access control, a synchronized clock, monitoring and off-site backups; length alone does not prove entropy.
3. The initial key is created only if the key table is empty; without `DEFAULT_ADMIN_API_KEY` (development only), it is random and given once, on the terminal or in `admin-key.txt` next to the database. Lost key: `npm run admin:key`. Installation opened by another name than `SITE_URL`: `ALLOWED_HOSTS`; answer 421 means that a name is missing. Changing `DEFAULT_ADMIN_API_KEY` does not replace an existing key: create and distribute a new admin key before revoking the old one. A revoked key is not reactivated on restart.
4. `npm run migrate`, then import authorized data as described below. **Never use `npm run seed` in production.** The server refuses `seed:*` and `unverified:legacy*` sources and the active development key; examine and correct the data with its provenance rather than artificially relabelling it. The absence of these markers does not prove that all historical archives are reliable: audit in particular old reports and strategies whose provenance was not kept.
5. `npm run ops:check` examines the configuration, the database, recent prices and the backups, without probing the network; `npm run ops:check -- --online` probes the configured sources from the environment that will run the application. This diagnostic does not certify the data, the licences, external TLS or a restore. Check these points manually.
6. Run **only one active scheduler** per database, notably at startup/resume. For the REST vault, a single writer process is imperative. The engine can start with no companies in production, but it then has no real data to analyze.
7. **Container**: a minimal `Dockerfile` (Node 22, zero runtime dependency) is provided; `scripts/check-container.sh` builds it, starts it and checks its access, its restart and its stop. The image listens on `0.0.0.0` inside the container and persists `/app/data` (SQLite, vault, backups) in a volume. Mount the volume outside the repository, inject secrets through environment variables (`-e`/orchestration secrets) and never bake a `.env` into the image. The native healthcheck queries `/health`. The scheduler stays unique per database: do not run two replicas sharing the same volume.
8. **Without a window, all the time**: `npm run service -- install` registers AEGIS with systemd, launchd or Task Scheduler ([deployment](docs/local-ai-infrastructure/DEPLOYMENT.md)).

## 1 bis. Simulation and risk

- **Stop**: Risk page, "Suspend buying" (sales remain possible) or "Emergency shutdown" (everything stops, orders cancelled).
- **Resume**: administrator only, with a reason. Resumption is never automatic.
- **Reconciliation gap**: the simulation suspends itself. Read the Risk page log before resuming. Common cause:
  a historical price corrected by the source after an execution.
- **"Buys requested today" refused**: the daily limit is reached (Risk page, 20 by default). Look for a loop before raising it.
- **Study**: `npm run research:validate` (about 40 s on 528 stocks) or the Sunday 20:40 task.

**Stock split.** When the provider announces a split and the prices confirm it, the evening collection reads the whole history again, multiplies the shares held, pays the fraction
of a share in cash and cancels the waiting orders of that stock ([ADR-041](docs/adr/041-stock-splits.md)). The portfolio page says so. If the past prices change without an announced
split, the simulation is suspended with the reason `reconciliation failed`: compare the position with the operation published by the company.

## 1 ter. Desktop application

- Installation, data folder and measurements: `docs/DESKTOP.md`.
- Log: Settings > Desktop application > Open the log.
- With the window closed, collection continues; quit through Settings > Desktop application, the notification area or Ctrl+Q.
- Quitting during a collection: shutdown waits 4 s at most, then the task is interrupted cleanly and resumes at the next launch (24 s for `npm start`).
- An instance already started by `npm start` is reused: there are never two schedulers on the same database.

## 2. Failed or stuck job

1. Check `/health` (summary status, sensitive messages masked), `/api/v1/admin/jobs`, the administrator logs and `job_runs`. `failed` or `degraded` jobs, a non-empty vault queue or an incorrect vault integrity degrade `/health`. A stopped scheduler also degrades health in production.
2. An ordinary failure may be retried according to the job's backoff policy. **A timeout does not stop the handler's Promise**: the client receives `failed`, no concurrent retry is started and the lock is renewed until the handler actually ends. A permanently stuck handler therefore keeps the lock for the life of the process. Do not delete the lock or rerun while that handler can still write.
3. After dealing with the cause and confirming the handler has stopped, an administrator can rerun the job:
   ```bash
   curl -X POST http://127.0.0.1:3000/api/v1/jobs/vault_sync/run \
     -H "Authorization: Bearer $AEGIS_ADMIN_KEY"
   ```
   Here the key must be available in the shell environment; do not paste it into the history. `200` covers `ok`, `degraded` **and** `skipped: true, reason: lock_held`; check the body. A final failure returns `500`.
4. After an abrupt stop, start a single process. `recoverInterruptedJobs()` marks the runs left `running`, replays the vault queue then reruns the affected jobs; it assumes that no other scheduler is still working. A run already marked `failed` by timeout is not considered `running` and is not resumed automatically. Calendar occurrences missed during the outage are not all caught up.

## 3. Divergent or locked vault

1. For a diagnostic with no write at all (no lock, no index), run `npm run vault:audit` (JSON report, code 0; see `docs/OBSIDIAN-ORGANISATION.md`). Then consult `/api/v1/admin/vault/integrity` (authenticated POST): duplicate IDs, broken or ambiguous links, inconsistent index, malformed `HUMAN` blocks, differing hashes. Do not erase human notes; resolve ambiguities and keep a copy. `AUTO` conflicts are recorded under `00_Inbox/conflicts/`; move the relevant content into the `HUMAN` block of the target note after examination.
2. **Filesystem**: `.vault.lock` is acquired atomically. A well-formed lock older than 30 s is reclaimed only if the recorded PID is considered dead, or if the lock predates the machine's boot (its PID may have been reassigned) or, when it carries the PID of this very process, the start of this process: that is the case of a container, where the application always has the same PID. **At startup**, a vault that is locked, unreachable or read-only no longer prevents the application from opening: the state is degraded and synchronization is retried after 35 s, then every minute. A malformed lock is reclaimed after 30 s based on its mtime; a leftover `.vault.lock.reclaim` is reclaimed only after a long expiry. The PID test assumes a reliable process space: do not share the vault between machines/containers with different PID spaces without external coordination.
   **Refused note** (`HUMAN` or `AUTO` markers erased, duplicate identifier, name already taken): it is left as is, the others are synchronized. The list is in Settings > Obsidian and in the detail of the `vault_sync` job (`notes_refused`).
3. **REST**: testing then writing the lock is not atomic between processes. A single writer is allowed. When Obsidian is closed in the middle of a note, the lock stays in the vault. AEGIS takes it again by itself in two cases only: this process wrote it, or it was written on this computer and the rule of point 2 says that its writer is gone. The lock carries a mark of the computer that wrote it; a lock of an older version, without mark, counts as local when Obsidian is at `127.0.0.1` or `localhost`. **Any other leftover lock requires human review.** Stop and verify all writers, keep a copy of the lock file and of the vault, then remove the orphaned lock by the appropriate administration means before restarting. Never purge it simply because 30 s have elapsed.
4. After correction, replay the queue via `POST /api/v1/admin/vault/replay-queue`, or the `vault_sync` job, then rerun the integrity check. Do not assume a replay succeeded while `remaining` or `pending_writes` is not zero. `npm run vault:sync` also synchronizes the database and can trigger job recovery at startup: only use it when the other writers are stopped.
5. The symlink checks detect the links present but do not close every race between check and write. Reserve write permissions on the vault **and its parent directories** for trusted accounts. An Obsidian editor that does not respect the lock can modify a note between its read and its replacement: suspend human editing during synchronization, then check the `HUMAN` blocks and keep backups.

## 3 bis. Obsidian synchronization driven from the application

Everything is set in **Settings → Obsidian** (administrator session, `admin:jobs` scope); no command is needed.

1. **Settings and precedence**: mode (`auto`, local folder, REST API), vault folder, URL and key of the "Local REST API" module, TLS verification, interval (1 to 1440 min), automatic synchronization, change detection, Git history. They are stored in the `vault_settings` table (migration 034) and take precedence, field by field, over `.env` (`OBSIDIAN_*`, `VAULT_SYNC_INTERVAL_MINUTES`, `VAULT_AUTO_SYNC`, `VAULT_WATCH`, `VAULT_GIT_BACKUP`), which itself takes precedence over the defaults of `src/config.js`. A field reset to `null` (API) or "Revert to server configuration" (interface, `DELETE /api/v1/admin/vault/settings`) restores the server configuration. Scripts launched from the application and `npm run vault:sync` use the same effective configuration.
2. **REST key**: encrypted with AES-256-GCM using `PROVIDER_SECRETS_KEY` (without this master key, saving is refused), never returned (`has_rest_key` only), never logged. Changing the master key makes the saved key unreadable: the application then starts on the server configuration and the error appears in the status; re-enter the key.
3. **Validation** (`POST /api/v1/admin/vault/settings/test`, "Test" button, with no write at all): absolute path (or `~/…`), outside system directories and overly broad roots (`/`, `/home`, personal folder…), neither the repository nor its code/data folders, no overlap with `VAULT_BACKUP_DIR` or with the SQLite database, existing non-symbolic folder or one that can be created, writable; REST URL without credentials or path, HTTPS + verified TLS in production; in REST mode, authenticated listing of the root of the remote vault.
4. **Hot apply** (`PUT /api/v1/admin/vault/settings`, "Save" button): under the lock of the `vault_sync` job (409 if a synchronization is running), the vault instance shared by the routes, the scheduler, the pipeline and the MCP bridge is reconfigured, the structure created, the job interval and the watcher updated, then a full synchronization is started. Changing folder neither moves nor deletes the old vault: copy the human notes first if needed (`HUMAN` blocks are never rewritten).
5. **Automation**: (a) `vault_sync` job at the configured interval (can be disabled: manual synchronization only); (b) event-driven writes already in place — forecasts, recommendations, weekly report, lessons, strategies and journal write their note as soon as they are created; (c) Mode 1: recursive `fs.watch` watcher (2 s debounce, 15 s cap, `.obsidian/`, `.git/`, hidden files, lock, index and temporary files ignored) that compares modified notes with the index and rebuilds it read-only if a note was created, modified, renamed or deleted in Obsidian, so that `getCompanyContext()` sees the human notes. Mode 2: no watcher, the interval serves as polling. The watcher starts with the scheduler (`ENABLE_SCHEDULER=true`) and stops when the server stops; if the platform does not allow it, the status says so and the interval stays active.
6. **"Synchronise now"** (`POST /api/v1/admin/vault/sync`): equivalent of `npm run vault:sync` (database → vault, technical memory, Git backup in Mode 1 if allowed, integrity check), executed as a run of the `vault_sync` job (`job_runs`, 60 s timeout, retries) and audited (`vault_sync_now`). The status (`GET /api/v1/admin/vault/status`) gives mode, location, last synchronization, notes written, queued writes, watcher, next run and last error.
7. **Startup with an unreachable setting** (e.g. REST mode while Obsidian is closed): AEGIS starts without the notes and keeps the setting, wherever it comes from. Every page works, the home page says it, no forecast is computed, and the synchronisation is tried again every minute: open Obsidian, and the notes that wait are written there. Nothing is written in another folder in the meantime. The server configuration only takes over (`fallback_to_server_config: true` in the status) when the setting itself cannot be used, for example a REST key that can no longer be read.
8. **Vault Git history** (`git_backup`, migration 035, `VAULT_GIT_BACKUP`, Mode 1): AEGIS never creates a repository in the vault without consent. `ask` (default): an already present `.git` folder receives the new versions; otherwise nothing is created, the Obsidian card offers "Enable Git history" or "Do not version" and runs record `skipped: consent_required` (the job is not degraded for that). `on`: `git init` if needed, then one version at each "Synchronise now" and at the nightly backup (the periodic `vault_sync` synchronization does not commit). `off`: no commit (`skipped: disabled`); an existing history is not deleted. An `on` consent saved in the application is cancelled if the vault folder changes without it being given again. The status gives `git_backup`, `git_backup_source`, `git_repository` and `git_consent_required`.
9. **Moved vault (e.g. taken out of OneDrive into a local folder)** (`auto_relocate`, migration 036, `VAULT_AUTO_RELOCATE`, enabled by default, Mode 1 only): at startup — before any write — then at most every 10 min when the `vault_sync` job runs, AEGIS reads Obsidian's vault registry without writing to it (`obsidian.json`: Windows `%APPDATA%\obsidian\`, macOS `~/Library/Application Support/obsidian/`, Linux `~/.config/obsidian/`, Flatpak `~/.var/app/md.obsidian.Obsidian/config/obsidian/`, Snap `~/snap/obsidian/current/.config/obsidian/`; `OBSIDIAN_CONFIG_PATH` for another file, `off` to turn it off). The configured vault is **stale** if it is in a synchronized folder (segment `OneDrive*`, `Dropbox`, `iCloud Drive`/`Mobile Documents`, `Google Drive`/`My Drive`), absent, without `.obsidian` or unknown to Obsidian (these last two criteria only if the registry is readable). A declared vault is a **candidate** if it exists, contains `.obsidian`, is not in a cloud folder and passes the validation applied to an entered path. AEGIS switches on its own if and only if the vault is stale and **a single** candidate carries the AEGIS mark (`13_Templates/TEMPLATE--note-aegis.md`, or `vault_index.json` + `01_Entreprises/`) — failing that, a single candidate with the same folder name; a tie is broken only by the vault open in Obsidian if it is unique. Exceptions: the repository's default vault (`./AEGIS-Vault`) is judged stale only if Obsidian declares a vault carrying the AEGIS mark; a folder chosen by a person in the application is questioned only if it has disappeared or is in a cloud folder. Switch: `vault_path` setting saved (actor `system:auto-relocate`), audit entry `vault_auto_relocate` (from, to, reason), warning in the log, hot reconfiguration then full synchronization to the new folder; the old folder is never modified, moved or deleted and no file is copied; an `on` Git consent is not carried over (a `.git` already present in the new folder continues to be fed). Otherwise (several candidates, none, disabled), nothing changes and the status exposes `relocation` (`stale`, `reason`, `candidates`, `suggested`, `ambiguous`). The Obsidian card shows the "Vaults detected in Obsidian" (badges open, cloud, AEGIS, in use) with "Use this vault" (`POST /api/v1/admin/vault/relocate`, audited `vault_relocate`), a banner if the vault is stale or has just been relocated (`last_relocation`), and the "Automatic relocation" choice. **Windows OneDrive → local case**: update AEGIS and restart; if the local vault is open in Obsidian and contains the AEGIS files, the switch is automatic, without editing `.env` (the saved setting takes precedence over `OBSIDIAN_VAULT_PATH`).
10. **Missing vault** (unplugged drive, folder removed): AEGIS never makes a new folder in the place of a vault it has already used. The path is remembered next to the database (`aegis.db.vault-folder.json`). It says so on the home page, `/health` becomes `degraded` with `vault.missing`, the notes wait in `vault_queue`, no forecast is computed (an analysis reads the notes first), and the database is still backed up. Everything goes on when the folder is back. If it will not come back, choose the folder again in Settings › Obsidian (save without changing anything, and confirm): it is then made again, empty. Another setting saved in the meantime does not make it.

## 3 ter. Full drive

SQLite and the notes are written whole or not at all: a full drive loses nothing, but AEGIS can no longer save anything, not even the line that says that a task failed. The state is
therefore read from the drive (`drive` in `/health`): `low` when the next backup and its trial restoration would not fit with 100 MB of margin, `full` when a writing has just been
refused. The status bar and a banner say so. A backup that would fill the drive is refused beforehand. Free some space: nothing has to be started again. The oldest files of
`VAULT_BACKUP_DIR` are the first candidates; keep the last backup that passed its trial.

## 3 quater. A database used by a newer version

After an older AEGIS is installed over a newer one, or when two computers share a folder and only one of them is up to date, the older program opens a database whose structure it does not know entirely
(`newer_database: true` in `/health`). It works, and may leave out a part of what the newer one keeps. A banner says so on every page: update AEGIS before changing anything. Nothing has to be repaired
afterwards.

## 4. Backup and restore

**Without a console: Operations page (`/operations`, administrator session).** Verified backup (`db:backup` then trial restore), trial of a backup, retention diagnostic, search and deletion of prices dated on public holidays, data import (JSON file, 5 MB at most), readiness check (`ops:check`), vault audit, rerun of the full collection, bias audit, Alpha158 and discovery studies. Runs are asynchronous, logged (`operation_run` / `operation_finished`), recorded in `operation_runs` and exclusive per operation; those that modify data require confirmation. The `npm run` scripts remain available.

**Restoring from the application** (`admin:owner` key): "Restore a backup" tries the backup then records the request next to the database (`<DB_PATH>.restore-pending.json`). The server applies it at the next startup, before opening the database, keeping `<DB_PATH>.before-restore-*`; the result is shown on the page and in the audit. "Stop AEGIS now" stops the process (code 0): restart it with its shortcut; a supervisor configured to restart only on failure will not restart it. The request is consumed only once: if `-wal`/`-shm` files remain (abrupt stop, another process open on the database), it fails without replacing anything and must be prepared again after a clean stop. Restoring reactivates keys revoked since the backup and removes those created since.

The `vault_backup` job runs at **03:00 in `TIMEZONE`**: it produces a verified SQLite snapshot (`integrity_check` and `foreign_key_check`), then a Git commit (only if Git history is allowed or already present, see § 3 bis) and a filesystem snapshot of the vault. Each SQLite snapshot then undergoes a **real trial restore** (`verifyRestore`: same path as `db:restore`, into a temporary directory, then a count of each table and a check of the expected migrations). A snapshot that fails is renamed `*.sqlite.restore-failed` (quarantine, never reused) and the job fails; a `job_health` alert rule (Alerts page, `admin:jobs` scope) then warns the operator, by webhook if `ENABLE_ALERT_WEBHOOKS=true`. Retention: the `SQLITE_BACKUP_RETENTION` most recent snapshots (14 by default); files with other names are never touched. Measurement on the real database (640 MB, 1.28 M rows): backup 4 s, trial restore 5 s. The two snapshots are **not atomic together**. In REST mode, SQLite is backed up but the remote vault is neither committed nor backed up automatically; the job is then degraded. Plan an external backup of the REST vault.

**Two more protections of the database:**

- a backup is made at start-up when an update is about to change the structure of an existing database. Without room for it, the update goes on and the log says so;
- when a backup holds at least twice as many forecasts, orders, reports and notes as the database, AEGIS shows "Data may be missing" on the home page, with the date
  of that backup, and never deletes it. This is what an emptied file looks like, after a power cut or a synchronisation conflict. Restore it in Operations. If
  starting again from nothing was intended, move that backup out of the folder.

**Older backups of the database are compressed.** The two most recent stay as they are, ready for any SQLite tool. The others become `*.sqlite.gz`, about nine times smaller: 69 MB instead of 616 MB for the whole Paris market. The original is removed only after the compressed file has been read again in full and found identical. "Restore a backup", `db:restore` and `db:verify-backup` accept both. To open one elsewhere: `gunzip -k <file>`. The number of backups kept does not change.

**Copies of the notes** (`VAULT_BACKUP_DIR/vault-snapshot-*`, one complete folder each night): AEGIS keeps every copy of the last 14 days, the first of each of the last 8 weeks, and the first of each month without limit. Days and weeks are counted among those that have a copy, so a computer left off loses nothing. The other copies are removed, once the new one is complete. A copy being made is called `.part-vault-snapshot-*`: never restore from it. To keep a copy for ever, rename it or move it: only the names given by AEGIS are touched.

For a consistent restore point, stop all writers and the scheduler, check that no work is in progress, then back up SQLite and the vault without resuming in between. `npm run db:backup` creates a private file in `VAULT_BACKUP_DIR/sqlite/`; back up the stopped vault with a reliable, encrypted external process. While running, the SQLite snapshot alone stays consistent in WAL mode, but is not a joint backup with the vault. The job's local snapshots exclude `.git` and the locks. The automatic trial covers restoring the database; keep backups off the machine, check permissions and also test restoring the vault.

SQLite restore, **service stopped**:

```bash
# An existing database is protected by default. --force keeps a prior copy.
# The name alone is enough for a file of VAULT_BACKUP_DIR/sqlite/; give the path of any other.
npm run db:restore -- aegis-2026-12-25T03-00-00-000Z-1a2b3c4d.sqlite --force
```

The script validates the snapshot and refuses to restore if `-wal` or `-shm` files are present. Do not delete them blindly: they may contain transactions; keep a consistent DB/WAL/SHM copy and have the database examined/recovered before continuing. For the vault, restore the matching snapshot into an isolated empty location, check its contents and its `HUMAN` blocks, then put it in place after backing up the old vault. Restart a single writer, examine the queue, synchronize if necessary and check integrity. Non-simultaneous SQLite/vault backups may require manual reconciliation.

## 5. Importing authorized data and enabling live connectors

`npm run import:market -- ./donnees-autorisees.json` accepts a JSON object with `companies` (mandatory array) and `quotes` (optional array). Each company requires `ticker`, `name`, `sector`, `country`, `currency` and `source`. Each price requires `ticker`, `date` (`YYYY-MM-DD`), `close` (strictly positive number) and `source`. The `open`, `high`, `low`, `adj_close`, `volume` fields are optional; no missing value is fabricated. The import is transactional and a price ticker must exist in the database or in the import.

A close must only be attested if an authorized source has explicitly verified it: provide together `close_verified_at` (ISO with time zone) and `close_verification` (actual description of the attestation). For supported exchanges (Euronext Paris and Amsterdam, Xetra, Borsa Italiana, London, and New York for tickers without a suffix), the timestamp must be at least one hour after the normal close and must not be in the future. The proof is a declaration, not a signature; the operator must verify the provider. Changing the price or its source without new proof invalidates the old one. A forecast must have been issued before the start of the session date to enter calibration.

American shares (tickers without a suffix, such as `AAPL` or `BRK-B`) follow the calendar of New York. The 18:45 collection runs while New York is still open, so their close is attested the next evening. The first collection after this update reads ten years again for each of them, because only attested closes feed the model. If the database already holds American history, `npm run db:purge-holiday-bars` lists the bars copied on a holiday; it changes nothing without `-- --apply`.

Configure `ENABLE_LIVE_FETCH=true`, the two price URLs, the desired RSS feeds, and if available `DIVIDENDS_FEED_URL`/`DIVIDENDS_FEED_TOKEN` and `EARNINGS_FEED_URL`/`EARNINGS_FEED_TOKEN`. In production, URLs must be HTTPS without embedded credentials; no redirect is followed. Check the usage rights, availability and quality of each provider. The built-in price connectors do **not** provide close attestation: a live quote alone does not unlock automatic resolution.

**Universe and validation (densification).** The `ingest_universe` job (Saturday 06:30) discovers the Paris-listed issuers that publish regulated information (AMF Info-financière, `group_by` aggregation), validates each symbol on Yahoo (EUR, `EQUITY`, recent quote) and adds them outside the watchlist (`watchlist = 0`, sector "Non classé", `UNIVERSE_MAX`, `ENABLE_UNIVERSE`). Price history and dividends cover the whole universe (batches of 4 parallel requests); global view, forecasts, report and news stay centered on the watchlist. The `model_validation` job (Sunday 19:40, and during the first collection) replays the forecasting model walk-forward on the real history (one origin per month of sessions, resolution at 90 days, no data later than the origin, windows crossing an unadjusted ×2.5 break excluded); its results calibrate the width and bias of the intervals while resolved real forecasts are insufficient (`/api/v1/model/validation`, card on the Forecasts page). `forecast_daily` (19:05, business days) issues the watchlist forecasts after the day's history collection. A strategy can apply to the universe (`universe: true`): only companies with ≥ 500 sessions, no break over 3 years and median traded value ≥ €1M/day are eligible; a reported yield ≥ 8% (probable special payment) does not enter the dividend factor.

**Real mode (default).** An empty database receives the watchlist `config/watchlist.json`, then the first real collection starts on its own with `npm start`, or in the foreground with `npm run bootstrap:real` (add `--force` to rerun). With `npm start`, the followed stocks come first: 10 years of prices and the first forecasts, then rates, regulated information, news and the forecasts again, in about a minute. The rest follows: the list of the Paris market with its prices, the validation of the model, ESEF fundamentals, macro series, world press, the final forecasts and the weekly report; all of it takes 5 to 15 minutes, depending on the network and the machine. The fictitious demo is opt-in: `SEED_DEMO_DATA=true`, on a separate database. Closes are attested automatically at reading time, once the session has been closed for more than an hour. The world press (GDELT, one request every 5.5 s) and the European annual accounts (six downloads a day) go through a long watchlist in several passes: `postponed`, in the details of the job, counts the stocks left for the next one. Either source is reported down after three failures in a row with no answer at all, and is not asked for the other stocks. After a restart, health restores the last real contact of each source from `job_runs` (7 days).

Prices are retrieved redundantly, trying first `quotes_primary` (Stooq), then `quotes_fallback` (`QUOTES_FALLBACK_URL`, then `YAHOO_CHART_URL_1` and `YAHOO_CHART_URL_2` on failure) and `quotes_fmp` (Financial Modeling Prep, `FMP_API_KEY` supplied by the operator, respect the provider's quotas: no global quota limiter is implemented). Dividends use the declared feed if configured as well as Yahoo (`dividends_yahoo`); earnings use the declared feed if it exists, otherwise FMP if a key is supplied (no automatic switch after the declared feed fails). Macro signals (EUR/USD, GBP, JPY, CHF, CAD exchange rates; `FX_QUOTE_CURRENCIES` list) come first from `macro_ecb_fx` (EXR series), the public SDMX API of the ECB Data Portal (`ECB_DATA_API_URL`, no key, published around 16:00 CET on TARGET business days, free reuse with the mention « Source : statistiques BCE »), then, if it fails, from `macro_frankfurter` (republication of the same ECB rates). Persisted signals carry `source = live:ecb-exr` or `live:frankfurter-ecb`. Behind an outbound HTTP proxy, Node's `fetch` uses `HTTPS_PROXY` only if `NODE_USE_ENV_PROXY=1` is defined (and `NODE_EXTRA_CA_CERTS` if the proxy presents its own certificate); observed ECB latency varies from 0.6 to more than 8 s, hence a possible raise of `LIVE_FETCH_TIMEOUT_MS`. Regulated information of the followed issuers (`regulatory_amf`, job `ingest_regulatory`, hourly 06:00-22:00) comes from the AMF Info-financière feed distributed by the DILA (`AMF_INFO_FINANCIERE_URL`, no key, Licence Ouverte 2.0): filter on the ISINs of the `companies` table, window `AMF_LOOKBACK_DAYS` (30 d by default), at most 2,000 records per run (feed marked degraded beyond that); only the metadata is stored (`regulatory_publications`), the PDF stays with the DILA (`fr.ftp.opendatasoft.com`) and opens from the company brief; the timestamp is kept raw (`published_at_raw`), as the feed announces `+00:00` while declaring a separate time zone. Outside live mode, no publication is produced. The RSS feeds (AMF, Les Échos, France info) feed the news. These sources are all visible in `getSourcesHealth()` and the `ingest_macro` job refreshes them.

## Multi-provider LLM engine (opt-in)

The pipeline keeps seven configured layers, but the `secteur` layer is neutralised and reported unavailable until a true relative sector signal is validated (ADR-013). The six other available layers are fundamentals, dividends, macro, news, political and Discord. The multi-provider LLM engine (`src/engine/llm.js`, explicitly enabled with `ENABLE_LLM=true`) can produce a narrative and a bounded directional adjustment on the layers present. It is disabled by default; enabling it sends data to the configured providers and can make the analysis non-reproducible. If all providers are unavailable, the layer keeps its deterministic signal (graceful degradation, no invented value).

When the option is enabled, the ordered rotation of providers multiplies the available sources: the **keyless** ones (OVHcloud, Kilo Code, LLM7) respond immediately; the **keys supplied by the operator** (Groq, OpenRouter, Gemini, Cloudflare, NVIDIA, ModelScope, Cohere) activate as soon as they are declared in `.env`. Each provider has its own circuit breaker. The `llm_analyze` job can then analyze several stocks simultaneously during market hours. The health of the LLM providers is exposed in `/health` under `llm`.

The calendar handles weekends and the normal hours of `.PA`, `.AS`, `.DE`, `.MI`, `.L`; it also knows their public holidays and shortened sessions (`src/engine/exchangeCalendar.js`), but not a future exceptional closure, which must be added by hand. Examine stuck maturities and attestations, without replacing a missing day with an earlier price. RSS feeds without a usable publication date are rejected or reported incomplete; the accepted formats are ISO dates and ISO timestamps with time zone, or the usual RFC dates with a four-digit year and explicit time zone. If a source is down, watch the degraded mode and the reopening of the circuit breaker; a cache or a fallback does not attest a close.

## 6. Discord synchronization and administration console

- Declare only the authorized channels in `discord_sources`: `bot_official` with `DISCORD_BOT_TOKEN` and `channel_id`, or `authorized_export` with `DISCORD_EXPORT_PATH`. The job ingests within its configured window then attempts to resolve attested maturities. The integrations depend on the permissions and the real service; a simulated test does not validate them.
- Ingestion requires an author, a text, a valid non-future publication date, a ticker and an explicit entry price. A target alone does not count as an entry price. Without an explicit maturity, the signal requires human review. Extraction confidence is not a probability of success; the Discord Brier score stays `null`.
- In `/admin`, approving a request issues a least-privilege key only once; creating/revoking keys, replaying the queue and checking integrity are audited there. A session tied to a revoked key is invalidated immediately. A request already being sent is checked again once it has arrived in full.

### Coverage, shutdown and retention

The Yahoo dividend fallback queries each followed stock over five years; partial failures appear in the job details. The ex-dividend date distinguishes payments of the same ticker, fiscal year and label; to correct a date rather than create a new event, the provider must send a stable identifier. Down migration 006 refuses any merging of payments and fails if the old key cannot represent them. Events previously overwritten cannot be reconstructed by migration 006: re-ingest the source or restore a backup and check the data.

The server accepts reads during bootstrap; writes receive 503 until recovery ends. `/health` exposes `bootstrap`; a failure prevents the scheduler from starting and requires intervention. On SIGTERM/SIGINT, connections, bootstrap and running jobs are drained before closing SQLite, with a maximum delay of 30 seconds; if this delay is exceeded the process ends in error and recovery may be necessary.

The snapshots of SQLite and of the vault are thinned out by the `vault_backup` job (§ 4), on the same disk as the data. Keep copies elsewhere too, monitor disk space and backup failures, and never delete the only verified copy.

## 7. Quantitative research lab

The page “Quantitative laboratory” runs an experiment and explains its result. The ledger can also be consulted with a key that holds the `research:run` scope. The command is synchronous and bounded; the result remains experimental, even if the response contains `candidate_for_human_review`:

```bash
curl -X POST http://127.0.0.1:3000/api/v1/admin/research/run \
  -H "Authorization: Bearer $AEGIS_ADMIN_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"ticker":"AIR.PA","horizon":5,"candidate_limit":128,"costs_bps":10,"seed":20261203}'
```

List experiments, including failures, via `GET /api/v1/admin/research/experiments`; consult a paginated detail via `GET /api/v1/admin/research/experiments/{id}` and the definitions via `/api/v1/admin/research/features`. The service requires attested closes by default. `allow_unverified=true` is reserved for exploratory mode outside production and seed/demo sources remain excluded. A historical final test reused across several experiments is no longer independent; keep all attempts and reserve new periods for confirmations.

To automate the weekly cycle, deliberately enable `ENABLE_RESEARCH_AUTORUN=true` with `ENABLE_SCHEDULER=true`. An additional `research_discovery` job is then added, on Sunday at 22:00 (`TIMEZONE` time zone); it processes a single followed ticker per pass and requires at least 301 attested closes (60 returns of 5 sessions that do not overlap). Otherwise it is skipped, and it does no data backfill. Research decisions never update production forecasts, weights, strategies or models.

See [`docs/QUANTITATIVE-RESEARCH.md`](./docs/QUANTITATIVE-RESEARCH.md) for the formulas, thresholds, statistical limitations and Ray/Dask/Polars/DuckDB/PyTorch/JAX decisions. The current base has no distributed computing, no GPU and no trained Transformer/TCN/RNN models; the number of generatable configurations says nothing about performance.

## V8 — document signals

1. Run `npm ci`, then `npm run verify:all` before local deployment.
2. Back up the database following the existing procedures before migrating in real use.
   Migrations 008 and 009 applied at startup; no erasure required.
3. For EDGAR, enter a real contact in `SEC_CONTACT_EMAIL` and enable
   `ENABLE_LIVE_FETCH=true`; `ingest_insider` job daily at 06:30.
4. For the HATVP catalog, deliberately enable `ENABLE_POLITICAL_FETCH=true`;
   `ingest_political` job Monday 06:40. Read the terms and the retention policy.
5. For US political disclosures: human review of the document, dates, amount
   bounds and ticker match, then import in `/politique` after administrator
   sign-in. Stable source/line mandatory. No automatic eFD access.
6. The `/movers` rankings reuse local prices: import or collect
   actually authorized series. Seed data does not populate this ranking.
7. Check source health and job details; a failure leaves the
   previous data in place. Always check its freshness date.
8. `/recherche` requires an administrator session; experiments keep the
   statistical protections and stay out of production. LLM/Discord/Obsidian keep
   their existing settings and permissions, no real key added by V8.

### SEC collection budget

`INSIDER_FETCH_BUDGET_MS=120000` by default, capped at 150000 ms under the 180000 ms
scheduler timeout. This budget includes quota waiting, connection and reading.
Check the job's `sources_incomplete`: `reason=budget_exhausted` indicates a
partial collection, not an absence of activity. Completed rows are kept;
the remaining stocks will be prioritised by rotation at the next run, including after
a restart if the same database is used (migration 010). This cursor represents
a traversal priority, not a list of completed filings. Reduce the universe or revise
the schedule rather than removing the bounds and bypassing the SEC quota.


### SEC checkpoint in backups

The `ingestion_checkpoints` table (010) keeps source, next stock and update
date, with no contact or secret. Its migration is automatic at the next
startup; back up the database before a real update as for any migration.
Restoring a backup also restores the traversal priority of that time.
An old priority can cause re-reads, never proof of completeness.
Do not run down migrations on an active service. See `docs/SEC-CHECKPOINTS.md`.

### Reading and repairing the SEC collection

Migrations apply at the next start: back up first, and never run a down migration on an active service.

| Question | Where | To know |
|---|---|---|
| What was tried, filing by filing? | `/admin`, SEC filing diagnostics, or `GET /api/v1/admin/insider/observations` | The counters cover the displayed window only, never the market. If `history_truncated=true`, continue with `before_id=next_before_id` and `offset=0`, even when the page is empty. [Details](docs/SEC-DIAGNOSTICS.md) |
| Which filings failed three times? | `/admin`, Durable SEC queue | They stay in `needs_review` and make the company degraded. Choose a reason and confirm: the filing is retried at a later run, not at once. A company outside the watchlist or an old version answers 409: reload. [Details](docs/SEC-QUEUE-REVIEW.md) |
| Why is a collection date missing? | `stored_at` in the JSON | It is the time of the local insertion, never a proof of retrieval. [Details](docs/CROSSREF-PROVENANCE.md) |
| Why did a row leave a ranking? | `excluded_by_reason` in the JSON | Demo and unverified sources are excluded, not deleted. [Details](docs/SOURCE-PROVENANCE-POLICY.md) |
| How much space does the history take? | `npm run db:retention-report -- --db /path/to/a-copy.sqlite --as-of YYYY-MM-DD --older-than-days N` | It deletes nothing, and the threshold is a simulation. Use a consistent backup, never the main file alone of an active database. [Details](docs/RETENTION-DIAGNOSTIC.md) |

An acceptance time without a time zone is an error for that company, never read as local time. Do not work around it.

### One instance only

Run a single server for a database. Leases and write fences stop two schedulers from writing the same thing in SQLite; they do not cover the vault,
the network or another database. After a crash, a lease that has not expired is respected: the job runs again in the minute after its end, 90 seconds to 45 minutes later according to the job.
See [recovery](docs/SCHEDULER-RECOVERY-SAFETY.md) and [write fences](docs/SCHEDULER-FENCING-AND-QUOTA.md).
