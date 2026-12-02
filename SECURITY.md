# SECURITY.md — Modèle de sécurité, scopes & rotation des secrets

## 1. Surface d'attaque

- **Lectures publiques** : les données API, dont le contexte vault retourné par `/api/v1/companies/{ticker}` (extraits et notes `HUMAN` liées), sont accessibles sans clé. Ne pas y placer de contenu confidentiel sur une instance publiquement exposée ; restreindre le réseau ou protéger les lectures au niveau du reverse proxy si nécessaire. Le scope `read:vault` protège l'outil MCP, pas cette lecture HTTP publique.
- **Formulaire `/api/v1/access-requests`** : honeypot (`_company`), validation côté serveur et rate-limit par IP (5 requêtes / 10 min). L'IP est l'IP socket réelle ; `X-Forwarded-For` n'est honoré que si `TRUST_PROXY=true` derrière un reverse proxy de confiance. Les seaux périmés sont évacués de la mémoire.
- **Écritures API (`analyze`, `resolve`, `review`, `strategies/propose`, `reports/generate`, `discord/ingest`, `discord/forecasts/:id/resolve`, `journal`)** : authentification obligatoire par défaut (`REQUIRE_AUTH_FOR_WRITES=true`) — clé API Bearer hashée en SHA-256 (`api_keys`) avec scope `write:analyses`, ou session cookie. Réponses `401` sans principal, `403` sans le scope requis ; rate-limit par clé (60 req/min) et journal `audit_log` horodaté avec `actor`. `REQUIRE_AUTH_FOR_WRITES=false` n'est qu'un mode de démonstration local explicite.
- **Sessions du terminal web** : `POST /api/v1/auth/login` (10 tentatives / 5 min / IP) échange une clé API valide contre un cookie `mrd_session` signé HMAC-SHA256, `HttpOnly`, `SameSite=Strict`, `Secure` si `COOKIE_SECURE=true`, expirant après `SESSION_TTL_MS`. Toute écriture par session exige l'en-tête `X-Requested-With: meridien-spa` (non envoyable par un site tiers sans préflight CORS) ; les scopes sont relus en base à chaque requête et la révocation de la clé invalide immédiatement les sessions associées.
- **IA et administration** : `/api/v1/jobs/:name/run` et `/api/v1/admin/*` exigent `admin:jobs`. `/api/v1/mcp/call` exige une clé API et le scope propre à l'outil invoqué ; il refuse une session cookie. Ces accès restent protégés même en mode démonstration. Le serveur MCP stdio refuse de démarrer sans `MERIDIEN_API_KEY` valide (code de sortie 2), sans repli sur la clé admin.
- **Workflow des demandes d'accès** : une demande approuvée reçoit une clé à moindre privilège (`read:data`, `read:vault`) ; l'escalade vers `admin:jobs` est refusée ; la clé en clair n'est renvoyée qu'une seule fois et n'est jamais relisible ; approbation, refus, création et révocation sont journalisés.
- **En-têtes de sécurité** : `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`, `Permissions-Policy`, HSTS derrière TLS. Le terminal est servi avec une CSP `script-src 'self' 'nonce-…'` (aucun script inline) ; la vitrine autonome, entièrement inline, reçoit une CSP interdisant toute origine externe.
- **Rate-limit global** : lectures 600 req/min/IP, écritures 60 req/min/clé, administration 120 req/min/clé. `X-Forwarded-For` n'est honoré que si `TRUST_PROXY=true`.
- **Corps de requête** : JSON attendu ; le serveur accepte les types `application/json`, `text/plain` ou un type absent et rejette les autres (415). La lecture est limitée à 256 × 1024 caractères JS ; un corps trop volumineux est interrompu. Le mode sans authentification est strictement réservé à une instance locale de démonstration, pas à un réseau non fiable.
- **Vault Obsidian** : chemins relatifs vérifiés (`VAULT_PATH_ESCAPE` pour traversée ou symlink détecté) et blocs `HUMAN` préservés en l'absence d'édition externe simultanée ; un index pointant hors vault est ignoré/refusé. En filesystem, les écritures sont atomiques mais la séquence vérification/écriture reste vulnérable à une course TOCTOU si un acteur malveillant peut modifier les répertoires : protéger le vault et ses parents. Un éditeur ignorant le verrou peut aussi modifier une note entre sa lecture et son remplacement : suspendre les éditions pendant la synchronisation. En REST, le verrou n'est pas atomique entre processus : un seul écrivain est nécessaire et la sauvegarde du vault distant reste externe.
- **Résolution des prévisions** : prix fini positif et idempotence ; un prix manuel API/MCP est non attesté, exclu de la calibration et ne crée pas de leçon automatique. Les clôtures automatiques nécessitent une attestation déclarative vérifiée, non cryptographique, et le calendrier de marché est incomplet. La sécurité des résultats dépend aussi de la fiabilité des fournisseurs et des permissions de l'import.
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

- Les secrets (`SESSION_SECRET`, `DEFAULT_ADMIN_API_KEY`, `OBSIDIAN_REST_KEY`, tokens de fournisseurs et `DISCORD_BOT_TOKEN`) sont fournis par environnement/gestionnaire de secrets ou par `.env` local exclu de Git. En production, `SESSION_SECRET` et `DEFAULT_ADMIN_API_KEY` doivent être distincts, non par défaut et comporter au moins 32 caractères ; utiliser un générateur cryptographique. `COOKIE_SECURE=true`, les écritures authentifiées et HTTPS externe sont requis. Les URLs live et REST doivent utiliser HTTPS sans identifiants intégrés ; REST impose la vérification TLS. Ces contrôles ne prouvent ni l'entropie ni la configuration du proxy.
- **Procédure de rotation** :
  1. Créer une nouvelle clé : console `/admin` ou `POST /api/v1/admin/api-keys` avec une clé admin existante.
  2. Mettre à jour les clients autorisés (agents MCP, cron externe) et rouvrir une session si nécessaire.
  3. Révoquer l'ancienne clé : `POST /api/v1/admin/api-keys/{id}/revoke` (`active = 0`, `revoked_at` horodaté) — les sessions cookie liées sont invalidées aussitôt.
  4. Auditer `GET /api/v1/admin/audit` pour confirmer l'absence d'appels résiduels.
- `SESSION_SECRET` : le changer invalide toutes les sessions cookie ouvertes (les clés API restent valides).
- `DEFAULT_ADMIN_API_KEY` n'est prise en compte qu'à l'initialisation d'une table de clés vide. La modifier dans l'environnement ne fait pas automatiquement tourner une clé existante ; procéder par création puis révocation, sans se verrouiller hors du service.
- Les fournisseurs live et Discord ne sont contactés que si configurés ; leurs appels réseau ne suivent pas les redirections. La disponibilité réelle, les autorisations, la protection réseau, le chiffrement et la restauration des sauvegardes doivent être vérifiés dans l'environnement cible.
