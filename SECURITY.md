# SECURITY.md — Modèle de sécurité, scopes & rotation des secrets

## 1. Surface d'attaque

- **Endpoints publics / formulaire `/api/v1/access-requests`** : protégés par honeypot (`_company`), validation stricte côté serveur, limite de taille de payload (256 Ko) et rate-limit par IP (5 requêtes / 10 min). L'IP est l'IP socket réelle ; `X-Forwarded-For` n'est honoré que si `TRUST_PROXY=true` (reverse proxy déclaré), sinon un en-tête forgé créerait un seau par requête et viderait le rate-limit de son sens. Les seaux périmés sont évacués de la mémoire.
- **Écritures API (`analyze`, `resolve`, `review`, `strategies/propose`, `reports/generate`, `discord/ingest`, `discord/forecasts/:id/resolve`, `journal`)** : authentification obligatoire par défaut (`REQUIRE_AUTH_FOR_WRITES=true`) — clé API Bearer hashée en SHA-256 (`api_keys`) avec scope `write:analyses`, ou session cookie. Réponses `401` sans principal, `403` sans le scope requis ; rate-limit par clé (60 req/min) et journal `audit_log` horodaté avec `actor`. `REQUIRE_AUTH_FOR_WRITES=false` n'est qu'un mode de démonstration local explicite.
- **Sessions du terminal web** : `POST /api/v1/auth/login` (10 tentatives / 5 min / IP) échange une clé API valide contre un cookie `mrd_session` signé HMAC-SHA256, `HttpOnly`, `SameSite=Strict`, `Secure` si `COOKIE_SECURE=true`, expirant après `SESSION_TTL_MS`. Toute écriture par session exige l'en-tête `X-Requested-With: meridien-spa` (non envoyable par un site tiers sans préflight CORS) ; les scopes sont relus en base à chaque requête et la révocation de la clé invalide immédiatement les sessions associées.
- **Endpoints IA & administration (`/api/v1/mcp/call`, `/api/v1/jobs/:name/run`, `/api/v1/admin/*`)** : protégés par clé API avec scope `admin:jobs` — jamais ouverts, même en mode démonstration. Le pont MCP HTTP refuse une session cookie. Le serveur MCP stdio refuse de démarrer sans `MERIDIEN_API_KEY` valide (code de sortie 2) : aucun repli sur la clé admin par défaut.
- **Workflow des demandes d'accès** : une demande approuvée reçoit une clé à moindre privilège (`read:data`, `read:vault`) ; l'escalade vers `admin:jobs` est refusée ; la clé en clair n'est renvoyée qu'une seule fois et n'est jamais relisible ; approbation, refus, création et révocation sont journalisés.
- **En-têtes de sécurité** : `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`, `Permissions-Policy`, HSTS derrière TLS. Le terminal est servi avec une CSP `script-src 'self' 'nonce-…'` (aucun script inline) ; la vitrine autonome, entièrement inline, reçoit une CSP interdisant toute origine externe.
- **Rate-limit global** : lectures 600 req/min/IP, écritures 60 req/min/clé, administration 120 req/min/clé. `X-Forwarded-For` n'est honoré que si `TRUST_PROXY=true`.
- **Corps de requête** : `application/json` uniquement (415 sinon), 256 Ko maximum (413 au-delà).
- **Vault Obsidian** : toutes les écritures sont confinées sous `OBSIDIAN_VAULT_PATH` — vérifié par `ObsidianVaultClient` (`VAULT_PATH_ESCAPE` levé avant toute écriture ou mise en file pour un `filename`/`folder` contenant une traversée `..`), verrouillées par `.vault.lock`, et ne modifient jamais les blocs `HUMAN`. Une entrée de `vault_index.json` pointant hors du vault est ignorée en lecture et refusée en écriture.
- **Résolution des prévisions** : `outcome_price` doit être un nombre fini et positif (HTTP 400 sinon) ; une prévision ou un signal Discord déjà résolu n'est jamais recompté (`already_resolved: true`), ce qui protège le seuil de fiabilité Discord (n ≥ 20) et la scorecard de calibration contre toute rejoue.
- **XSS / Injections** : requêtes SQL exclusivement paramétrées (`?`) ; échappement HTML systématique côté UI ; zéro `eval()`.

## 2. Scopes de clés API

| Scope | Autorisation |
|---|---|
| `read:data` | Lecture des sociétés, cours, prévisions, stratégies et rapports |
| `read:vault` | Consultation du contexte Obsidian (`get_company_context`) |
| `write:vault` | Upsert idempotent de notes dans les blocs `AUTO` (`write_vault_note`) |
| `write:analyses` | Lancement du pipeline, résolution, revue, stratégies, rapports, ingestion Discord, journal |
| `admin:jobs` | Déclenchement manuel de jobs, console d'administration (demandes d'accès, clés, audit, opérations vault) et accès complet |

## 3. Gestion & rotation des secrets

- Les secrets (`SESSION_SECRET`, `DEFAULT_ADMIN_API_KEY`, `OBSIDIAN_REST_KEY`, `DISCORD_BOT_TOKEN`) vivent uniquement dans `.env` (exclu de Git via `.gitignore`).
- **Procédure de rotation** :
  1. Créer une nouvelle clé : console `/admin` ou `POST /api/v1/admin/api-keys` avec une clé admin existante.
  2. Mettre à jour les clients autorisés (agents MCP, cron externe) et rouvrir une session si nécessaire.
  3. Révoquer l'ancienne clé : `POST /api/v1/admin/api-keys/{id}/revoke` (`active = 0`, `revoked_at` horodaté) — les sessions cookie liées sont invalidées aussitôt.
  4. Auditer `GET /api/v1/admin/audit` pour confirmer l'absence d'appels résiduels.
- `SESSION_SECRET` : le changer invalide toutes les sessions cookie ouvertes (les clés API restent valides).
