# SECURITY.md — Modèle de sécurité, scopes & rotation des secrets

## 1. Surface d'attaque

- **Endpoints publics / formulaire `/api/v1/access-requests`** : protégés par honeypot (`_company`), validation stricte côté serveur, limite de taille de payload (256 Ko) et rate-limit par IP (5 requêtes / 10 min). L'IP est l'IP socket réelle ; `X-Forwarded-For` n'est honoré que si `TRUST_PROXY=true` (reverse proxy déclaré), sinon un en-tête forgé créerait un seau par requête et viderait le rate-limit de son sens. Les seaux périmés sont évacués de la mémoire.
- **Endpoints IA & administration (`/api/v1/mcp/call`, `/api/v1/jobs/:name/run`)** : protégés par clé API Bearer hashée en SHA-256 en base (`api_keys`), scopes explicites, rate-limit par clé (120 req/min) et journal `audit_log` horodaté avec `actor`. Le serveur MCP stdio refuse de démarrer sans `MERIDIEN_API_KEY` valide (code de sortie 2) : aucun repli sur la clé admin par défaut.
- **Vault Obsidian** : toutes les écritures sont confinées sous `OBSIDIAN_VAULT_PATH` — vérifié par `ObsidianVaultClient` (`VAULT_PATH_ESCAPE` levé avant toute écriture ou mise en file pour un `filename`/`folder` contenant une traversée `..`), verrouillées par `.vault.lock`, et ne modifient jamais les blocs `HUMAN`. Une entrée de `vault_index.json` pointant hors du vault est ignorée en lecture et refusée en écriture.
- **Résolution des prévisions** : `outcome_price` doit être un nombre fini et positif (HTTP 400 sinon) ; une prévision ou un signal Discord déjà résolu n'est jamais recompté (`already_resolved: true`), ce qui protège le seuil de fiabilité Discord (n ≥ 20) et la scorecard de calibration contre toute rejoue.
- **XSS / Injections** : requêtes SQL exclusivement paramétrées (`?`) ; échappement HTML systématique côté UI ; zéro `eval()`.

## 2. Scopes de clés API

| Scope | Autorisation |
|---|---|
| `read:data` | Lecture des sociétés, cours, prévisions, stratégies et rapports |
| `read:vault` | Consultation du contexte Obsidian (`get_company_context`) |
| `write:vault` | Upsert idempotent de notes dans les blocs `AUTO` (`write_vault_note`) |
| `write:analyses` | Lancement du pipeline (`run_forecast`), résolution et génération de stratégies |
| `admin:jobs` | Déclenchement manuel de jobs et accès complet |

## 3. Gestion & rotation des secrets

- Les secrets (`SESSION_SECRET`, `DEFAULT_ADMIN_API_KEY`, `OBSIDIAN_REST_KEY`, `DISCORD_BOT_TOKEN`) vivent uniquement dans `.env` (exclu de Git via `.gitignore`).
- **Procédure de rotation** :
  1. Créer une nouvelle clé via `security.createApiKey({ name, scopes })` (hashée en SHA-256).
  2. Mettre à jour les clients autorisés (agents MCP, cron externe).
  3. Révoquer l'ancienne clé via `security.revokeApiKey(id)` (`active = 0`, `revoked_at` horodaté).
  4. Auditer `audit_log` pour confirmer l'absence d'appels résiduels.
