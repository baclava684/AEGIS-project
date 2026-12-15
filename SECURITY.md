# Méridien security policy

[Report a vulnerability](#report-a-vulnerability) · [Secure your deployment](#production-checklist) · [Respond to an incident](#incident-response) · [Contribute](#help-improve-security)

Méridien connects a self-hosted stock research terminal to SQLite, an Obsidian vault, and AI tools through the Model Context Protocol (MCP). This guide explains who can read your research, who can change it, and what you need to protect yourself.

> [!WARNING]
> **Requiring a login for writes does not make your notes private.** Public company pages and `GET /api/v1/companies/{ticker}` can expose vault excerpts, including `HUMAN` notes. The `read:vault` scope protects the MCP tool, not public HTTP reads. Keep private deployments on a restricted network or require authentication at the reverse proxy for both pages and API routes.

## Report a vulnerability

**Please report suspected vulnerabilities privately.** Do not post details in a public issue, pull request, or discussion, even if you already have a fix.

1. Open the [repository’s Security tab](https://github.com/baclava684/Meridian-project/security). If **Report a vulnerability** is available, use it to send a private report.
2. If the button is missing, [ask for a private contact](https://github.com/baclava684/Meridian-project/issues/new?title=Private%20contact%20request). Post only this request: *“Could a maintainer provide a private security contact?”* Wait for a private channel before sharing details.
3. In the private report, include the affected version or commit, deployment mode, expected and observed behavior, potential impact, and a minimal example using fictional data. A suggested fix is welcome but optional.

English and French are welcome. Test only systems you own or have explicit permission to assess. Stop if you encounter someone else’s data. Never send live credentials, private notes, database dumps, or unredacted logs. Coordinate disclosure with maintainers before publishing details. There is no announced bug bounty program.

## Production checklist

Use this checklist **before connecting a real vault or exposing the terminal to a network**. For a local demo, follow the [quick start](README.md#run-the-demo) and bind to `127.0.0.1`.

- [ ] Set `NODE_ENV=production`, `REQUIRE_AUTH_FOR_WRITES=true`, and `COOKIE_SECURE=true`. Never expose a demo with unauthenticated writes.
- [ ] Generate separate random values of at least 32 characters for `SESSION_SECRET` and `DEFAULT_ADMIN_API_KEY`. Run `openssl rand -hex 32` separately for each. Keep secrets in a secret manager or environment, never in Git.
- [ ] Serve traffic over HTTPS. Restrict direct access to the application port. Set `TRUST_PROXY=true` only if a trusted reverse proxy controls `X-Forwarded-For`.
- [ ] Use a dedicated database and vault. Remove development keys and exclude `seed:*` and `unverified:legacy*` data from production.
- [ ] Restrict file access, including the vault’s parent directories. Use disk encryption: SQLite is not encrypted at rest by the application.
- [ ] Run one scheduler per database and one writer per REST vault. Set `VAULT_BACKUP_DIR` outside the vault. Test restoring both stores from off-host backups on an isolated copy.
- [ ] Review external data flows. Set `ENABLE_LLM=false` if analysis context must not reach an external model provider. Use HTTPS URLs without embedded credentials and verify TLS for Obsidian REST.
- [ ] Run `npm run ops:check` in the target environment. In an isolated development checkout, run `npm ci` and `npm run verify:all`. Configure monitoring and review audit events.

Startup checks reject unsafe production settings, but cannot verify secret randomness, firewall rules, or proxy isolation. See the [configuration reference](.env.example) and [operations runbook](RUNBOOK.md).

## Access and permissions

Give each integration its own key with only the scopes it needs. Approved access requests default to `read:data` and `read:vault`. They cannot grant `admin:jobs` or `admin:owner`.

| Scope | What it allows |
| --- | --- |
| `read:data` | Read company data, prices, forecasts, strategies, and reports through MCP. |
| `read:vault` | Read Obsidian context through `get_company_context`. |
| `write:vault` | Update generated `AUTO` sections through `write_vault_note`. |
| `write:analyses` | Run analyses, resolve forecasts, review results, and update strategies, reports, Discord imports, and journal entries. |
| `research:run` | Use the quantitative research lab (list experiments and features, run bounded experiments). No production promotion. |
| `read:audit` | Read the audit log. |
| `admin:jobs` | **Administration**: covers every business scope above, plus jobs, vault operations, SEC queue, providers, access requests and non-administrator keys. |
| `admin:owner` | Issue, change or revoke **administrator** keys (`admin:jobs` / `admin:owner`). Not implied by `admin:jobs`. |

**Roles** (migration 016) are named scope sets stored on each key: `viewer` (read), `analyst` (+ `write:analyses`), `researcher` (+ `write:vault`, `research:run`), `admin` (+ `read:audit`, `admin:jobs`), `owner` (+ `admin:owner`). Scopes remain the enforced unit; the full matrix is served by `GET /api/v1/admin/permissions` and shown in `/admin`. Safeguards: a key can only grant scopes it holds; managing an administrator key requires `admin:owner`; the last active owner key cannot be revoked or demoted through the API (local operator revocation stays possible for incidents); refusals are audited. Existing `admin:jobs` keys were upgraded to `owner` by the migration so they keep their previous power. Each key records `last_used_at` (at most one write per minute).

Generated API keys contain 192 random bits. Méridien stores their SHA-256 hashes and displays the plaintext only at creation. Store it securely before closing the dialog.

### Web sessions, REST API, and MCP

- **Web terminal:** The HMAC-SHA256 signed `mrd_session` cookie uses `HttpOnly`, `SameSite=Strict`, and `Secure` when `COOKIE_SECURE=true`. Sessions default to eight hours (`SESSION_TTL_MS`). Session writes require `X-Requested-With: meridien-spa` for CSRF protection. Permissions are checked on each request.
- **API:** Protected writes accept a scoped Bearer key or an authorized session. Missing authentication returns `401`; insufficient scope returns `403`. Administration and manual jobs always require `admin:jobs`, even in demo mode.
- **MCP:** `POST /api/v1/mcp/call` requires a key with the tool’s scope and rejects cookie sessions. The stdio server requires a valid `MERIDIEN_API_KEY` and exits with code `2` rather than falling back to an admin key. See the [MCP tool reference](MCP.md).

<details>
<summary>HTTP limits and request validation</summary>

| Request | Limit |
| --- | --- |
| Reads | 600/minute per IP |
| Writes | 60/minute per key |
| Administration and MCP | 120/minute per key |
| Report generation / journal | 10 / 30 per minute, respectively |
| Login | 10 attempts per 5 minutes per IP |
| Access requests | 5 per 10 minutes per IP, plus server-side validation and a honeypot |

The server uses the socket IP unless `TRUST_PROXY=true`. Send `application/json`; clients without a content type are also accepted. Unsupported types return `415`, bodies over 256 KB return `413`, and malformed JSON or invalid pagination returns `400`. Use integer offsets and positive integer limits (default cap: 500).

The terminal uses a nonce-based Content Security Policy. The standalone page blocks external origins. Response headers restrict framing, MIME sniffing, referrer information, cross-origin access, browser permissions, and DNS prefetching. HSTS is sent only over secure connections.

Other controls include parameterized SQL, HTML escaping, validated slugs, and bounded field lengths. See the [OpenAPI specification](openapi.yaml) for request formats.

</details>

## Protecting research data

| Area | What Méridien does | What you need to do |
| --- | --- | --- |
| Obsidian notes | `upsertNote()` updates by ID, preserves `HUMAN` blocks, and records `AUTO` conflicts in `00_Inbox/conflicts/`. | Review conflicts. Treat `HUMAN` as protection against automated edits, **not** a privacy setting. |
| Local vault | Uses atomic `.vault.lock` acquisition and file replacement. Rejects paths outside the vault with `VAULT_PATH_ESCAPE`. | Allow only trusted writers. Symlink checks cannot eliminate all races. Pause editors that ignore the lock during sync. |
| REST vault | Coordinates writes without an atomic cross-process lock. | Use one writer and arrange separate remote backups. Protect `OBSIDIAN_REST_KEY`. |
| SQLite and vault | Stores numerical records and Markdown separately. There is no shared atomic snapshot. | Pause writers for coordinated backups and verify both stores together after restoration. |
| External services | Network connectors reject redirects. Enabled LLM providers receive analysis context. | Review providers and permissions. Protect market feed keys, LLM credentials, and `DISCORD_BOT_TOKEN`. |
| Forecast integrity | Requires finite positive prices and prevents double resolution. Manual API/MCP prices are unverified, excluded from calibration, and generate no automatic lesson. | Verify source quality independently. An attestation is a claim, not proof of accuracy. |

## Rotate or revoke credentials

**If a secret appears in Git, a log, or a message, assume it is compromised.** Revoke or rotate it immediately. Deleting the exposed text is not enough. For third-party credentials, use the provider’s controls too.

For planned API key rotation:

1. Create a replacement in `/admin` or via `POST /api/v1/admin/api-keys`. Keep a separate working admin credential available.
2. Update authorized clients, including MCP agents and scheduled tasks. Confirm the replacement works.
3. Revoke the old key using `POST /api/v1/admin/api-keys/{id}/revoke`. A key cannot revoke itself. Revocation invalidates its associated sessions.
4. Review `GET /api/v1/admin/audit` for unexpected activity.

Changing `DEFAULT_ADMIN_API_KEY` **does not rotate an existing key**. It only initializes an empty key table. Changing `SESSION_SECRET` and restarting invalidates all cookie sessions but leaves API keys valid.

## Incident response

1. **Contain.** Restrict network access, revoke suspect keys, and rotate the session secret if needed. Stop writers if the vault and database disagree.
2. **Investigate.** Review `/api/v1/admin/audit`, `/api/v1/admin/jobs`, and structured logs. Use `correlation_id` to connect related events. Check vault integrity with `POST /api/v1/admin/vault/integrity`.
3. **Recover.** Follow the [runbook](RUNBOOK.md). Restore SQLite and the vault on an isolated copy first. Resume service with one writer after verifying consistency.
4. **Verify.** Correct the underlying configuration or code, repeat the production checks, and document the incident privately. Share sanitized lessons only after coordinated disclosure.

`audit_log` records authenticated writes, login attempts, access decisions, key changes, jobs, and vault operations. Keep logs private and free of secrets. `/health` exposes a summary (`ok`, `degraded`, or `down`), not private paths or detailed job errors.

## Help improve security

You don’t need to find a vulnerability to make Méridien safer. Try the setup guide with fictional data, clarify a permission description, or improve a backup checklist. Developers can add regression tests for documented behavior, such as preserving handwritten notes during sync.

For **non-sensitive improvements**, [read the contributor guide](CONTRIBUTING.md), [explore the tests](TESTS.md), or [suggest a documentation change](https://github.com/baclava684/Meridian-project/issues/new?template=proposal.md). If an example could expose a weakness, [report it privately](#report-a-vulnerability) instead.

## Ajouts V8 — intelligence financière

- Les lectures financières sont publiques comme le socle ; les déclarations
  nominatives publiées peuvent être sensibles. Déploiement local conseillé,
  pas d’exposition publique sans revue d’accès et de réutilisation des sources.
- L’import politique est exclusivement administrateur (`admin:jobs`), audité,
  anti-CSRF si session, validation avant transaction, corps borné.
- HATVP est opt-in, métadonnées seulement ; retrait du catalogue ⇒ désactivation
  publique sans suppression automatique. Définir une rétention adaptée au contexte.
- Pas de scraping eFD ni d’acceptation automatique de conditions légales. Une
  attestation humaine d’accès ne remplace pas une analyse juridique.
- URL de provenance US limitée à l’hôte officiel HTTPS. Requêtes HATVP sans
  redirection, timeout et taille limités ; EDGAR avec contact et espacement.
- Les liens externes sont échappés, protocoles web uniquement, nouvel onglet avec
  `noopener noreferrer`. Les tableaux, noms, documents et JSON sont échappés au rendu.
- Les outils MCP de lecture supplémentaires requièrent `read:data` et sont audités.
  Aucun de ces outils n’exécute des ordres, n’obtient de secret ou ne lance d’ingestion.

Limites conservées : pas de preuve d’authenticité cryptographique des documents,
pas de pentest externe, pas de test humain lecteur d’écran. Voir
`docs/V8-VERIFICATION.md` et `docs/POLITICAL-DISCLOSURES.md`.

## Clés de fournisseurs de données (coffre chiffré, migration 015)

- Les clés de fournisseurs (FMP, Alpha Vantage, Finnhub, Twelve Data) se saisissent dans
  `/admin › Fournisseurs de données et clés` ou via `POST /api/v1/admin/providers/{id}/credential`
  (scope `admin:jobs`, anti-CSRF si session, corps ≤ 4 Kio, audit).
- Chiffrement côté serveur AES-256-GCM avec `PROVIDER_SECRETS_KEY` (32 octets aléatoires, base64
  ou hex), sous-clés HKDF distinctes pour chiffrement et empreinte, données associées liant chaque
  chiffré à son fournisseur et à sa ligne. Sans clé maîtresse valide, l'enregistrement est refusé
  (503) : jamais de stockage en clair ni de clé par défaut.
- Écriture seule : aucune route ne renvoie un secret ; l'API, l'audit et l'interface n'exposent
  qu'une empreinte HMAC de 12 caractères. Le champ du formulaire est vidé avant la réponse.
- Les tests fournisseurs renvoient des statuts et messages fixes, jamais le corps ni l'URL de la
  réponse (qui peuvent réfléchir la clé). Sans `ENABLE_LIVE_FETCH`, aucun appel réseau.
- Rotation de `PROVIDER_SECRETS_KEY` : les clés stockées deviennent illisibles (état « Clé
  illisible », aucun repli silencieux sur `.env`) et doivent être ressaisies. Sauvegarder la clé
  maîtresse hors de la base : une copie de la base sans la clé ne livre pas les secrets.
- Limite : les clés sont des secrets d'instance administrés par `admin:jobs`, pas des secrets par
  utilisateur ; le modèle de rôles multi-utilisateurs reste à livrer. Voir `docs/PROVIDER-REGISTRY.md`.

## Analyse outillée et incident de clé (2026-12-15)

- **Incident** : une clé Financial Modeling Prep a été commitée dans `.env.example` le 2026-12-02 (commit `388d84b`)
  et retirée le même jour ; elle reste dans l'historique Git publié. **Elle doit être considérée comme compromise et
  révoquée par son propriétaire.** Réécrire l'historique est une décision du propriétaire du dépôt.
- **Prévention** : `npm run check:secrets` (dans `verify:all`, sans dépendance) et job CI `secrets` (gitleaks sur
  l'historique complet, binaire à somme vérifiée). Constats examinés : `.gitleaksignore`.
- **Corrections issues de l'analyse** : étiquette AES-GCM de 16 octets exigée dans le coffre de clés ; analyse Discord
  rendue linéaire (déni de service par blancs répétés) ; repli d'i18n échappé.
- Détail, outils, versions et limites : [`docs/oss/SECURITY-SCAN.md`](docs/oss/SECURITY-SCAN.md).

## Sessions web enregistrées côté serveur (migration 022)

Avant : le cookie de session était seulement signé (HMAC) ; « Se déconnecter » effaçait le cookie du navigateur
courant, mais une copie (autre ordinateur, cookie volé) restait valable jusqu'à son expiration (8 h) sauf
révocation de la clé entière. Désormais chaque connexion crée une ligne `web_sessions` (identifiant aléatoire
128 bits, clé, dates, agent utilisateur tronqué, IP hachée par HMAC) ; un cookie n'est accepté que si sa session
existe, n'est ni expirée ni révoquée. La déconnexion révoque la session côté serveur ; la page Admin/Session liste
les appareils et permet de déconnecter l'un d'eux ou tous les autres (`/api/v1/auth/sessions*`, CSRF exigé,
audité, isolé par clé). La révocation d'une clé marque ses sessions. Les cookies émis avant la migration ne sont plus
acceptés (reconnexion une fois). Patron de référence : sessions serveur de Better Auth (MIT, `listSessions`,
`revokeSession`, `revokeOtherSessions`), réimplémenté sans dépendance. Tests : `tests/73-web-sessions.test.js` ;
scénario navigateur à deux contextes : `tests/browser/multi-pc.cjs`.
