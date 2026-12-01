# SECURITY.md — Modèle de sécurité, scopes & rotation des secrets

## 1. Surface d'attaque

- **Endpoints publics / formulaire `/api/v1/access-requests`** : protégés par honeypot (`_company`), validation stricte côté serveur, limite de taille de payload (256 Ko) et rate-limit par IP (5 requêtes / 10 min).
- **Endpoints IA & administration (`/api/v1/mcp/call`, `/api/v1/jobs/:name/run`)** : protégés par clé API Bearer hashée en SHA-256 en base (`api_keys`), scopes explicites, rate-limit par clé (120 req/min) et journal `audit_log` horodaté avec `actor`.
- **Vault Obsidian** : toutes les écritures sont confinées sous `OBSIDIAN_VAULT_PATH`, verrouillées par `.vault.lock`, et ne modifient jamais les blocs `HUMAN`.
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
