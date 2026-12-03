# Politique de sécurité — Méridien

Ce document décrit le modèle de sécurité de Méridien : ce qui est protégé, comment, et ce qui reste de la responsabilité de l'opérateur. Il complète le [README](./README.md) (démarrage et configuration) et le [RUNBOOK](./RUNBOOK.md) (procédures d'exploitation et de reprise).

## 1. Principes

1. **Défense en profondeur** : authentification, autorisation par scopes, rate-limit, validation des entrées, en-têtes HTTP, journal d'audit — aucune couche ne repose sur une autre.
2. **Moindre privilège** : chaque clé API ne reçoit que les scopes strictement nécessaires ; les demandes d'accès approuvées reçoivent `read:data` + `read:vault` par défaut, jamais `admin:jobs`.
3. **Sécurité par défaut** : les écritures sont authentifiées (`REQUIRE_AUTH_FOR_WRITES=true`). Le mode démonstration (`false`) est une option explicite, réservée à une instance locale, jamais un défaut.
4. **Zéro secret en Git** : les secrets vivent dans l'environnement ou un gestionnaire de secrets, jamais dans le dépôt. Tout secret ayant été commité doit être considéré comme compromis et tourné.
5. **Traçabilité** : toute écriture authentifiée est journalisée dans `audit_log` avec acteur, action, ressource et horodatage.
6. **Transparence sur les limites** : les lectures publiques, les attestations déclaratives et l'absence de snapshot atomique SQLite/vault sont documentés comme des limites assumées, pas masqués.

## 2. Surface d'attaque et contrôles

| Surface | Risque principal | Contrôles |
|---|---|---|
| **Lectures HTTP publiques** (`/api/v1/*` en GET, pages du terminal) | Exposition de données sensibles (extraits et notes `HUMAN` du vault via `/api/v1/companies/{ticker}`) | Modèle assumé : ne pas placer de contenu confidentiel sur une instance exposée ; restreindre le réseau ou protéger les lectures au reverse proxy si nécessaire. Le scope `read:vault` protège l'outil MCP, pas cette lecture HTTP. |
| **Écritures API** (analyse, résolution, revue, stratégies, rapports, ingestion Discord, journal) | Actions non autorisées, abus, spam | Authentification obligatoire par défaut : clé API Bearer (hash SHA-256) avec scope `write:analyses`, ou session cookie. `401` sans principal, `403` sans scope. Rate-limit 60 req/min/clé. Journal `audit_log`. |
| **Sessions du terminal web** (`POST /api/v1/auth/login`) | Détournement de session, CSRF | Cookie `mrd_session` signé HMAC-SHA256, `HttpOnly`, `SameSite=Strict`, `Secure` si `COOKIE_SECURE=true`, TTL `SESSION_TTL_MS` (8 h par défaut). Toute écriture par session exige l'en-tête `X-Requested-With: meridien-spa` (non envoyable par un site tiers sans préflight CORS). Les scopes sont relus en base à chaque requête ; révoquer la clé invalide immédiatement ses sessions. Login limité à 10 tentatives / 5 min / IP. |
| **Administration et jobs** (`/api/v1/admin/*`, `/api/v1/jobs/:name/run`) | Prise de contrôle, exécution de jobs | Scope `admin:jobs` exigé, sans exception de démonstration. Rate-limit 120 req/min/clé. |
| **Pont MCP HTTP** (`POST /api/v1/mcp/call`) | Appel d'outils IA sans clé | Clé API + scope propre à l'outil exigés ; une session cookie est refusée (`403`). Rate-limit 120 req/min/clé. |
| **Serveur MCP stdio** (`npm run mcp`) | Exécution locale non authentifiée | Refuse de démarrer sans `MERIDIEN_API_KEY` valide dans l'environnement (code de sortie 2), sans repli sur la clé admin. |
| **Formulaire de demande d'accès** (`POST /api/v1/access-requests`) | Spam, énumération | Honeypot (`_company`), validation côté serveur, rate-limit 5 requêtes / 10 min / IP. |
| **Corps de requête** | Requêtes volumineuses ou mal formées, CSRF simple | JSON attendu ; type accepté : `application/json` (ou en-tête absent pour les clients non navigateur) ; `text/plain` et les autres types « simple request » sont rejetés (`415`) afin de ne pas rouvrir de CSRF par formulaire. Limite 256 Ko (`413` au-delà). JSON invalide rejeté (`400`). |
| **Vault Obsidian** | Traversée de chemin, écrasement de notes humaines, courses TOCTOU | Chemins confinés au vault (`VAULT_PATH_ESCAPE`), blocs `HUMAN` préservés, écritures atomiques en filesystem, index hors vault refusé. Limites : voir §6. |
| **Connecteurs réseau** (cours, RSS, flux JSON, Discord, LLM) | Exfiltration de jetons, SSRF, fuite de données vers des tiers | Aucune redirection suivie (`redirect: 'error'`) pour ne jamais transmettre un jeton à une cible inattendue. En production, URL en HTTPS sans identifiants intégrés. Les fournisseurs LLM reçoivent le contexte d'analyse : désactivez `ENABLE_LLM` si les données ne doivent pas quitter l'instance. |
| **Résolution des prévisions** | Calibration sur données non fiables | Prix fini et positif exigé, idempotence (double résolution refusée sans recomptage). Un prix manuel API/MCP est non attesté, exclu de la calibration et ne crée pas de leçon automatique. |

## 3. Scopes des clés API

Les clés API sont des jetons aléatoires de 192 bits (`mrd_…`), stockés en base sous forme de hash SHA-256 — la sécurité repose sur l'entropie des clés. La clé en clair n'est renvoyée qu'une seule fois, à la création, et n'est jamais relisible.

| Scope | Autorisation |
|---|---|
| `read:data` | Lecture des sociétés, cours, prévisions, stratégies et rapports (outils MCP) |
| `read:vault` | Consultation du contexte Obsidian (`get_company_context`) |
| `write:vault` | Upsert idempotent de notes dans les blocs `AUTO` (`write_vault_note`) |
| `write:analyses` | Lancement du pipeline, résolution, revue, stratégies, rapports, ingestion Discord, journal |
| `admin:jobs` | Déclenchement manuel de jobs, console d'administration (demandes d'accès, clés, audit, opérations vault) — accès complet |

Le scope `admin:jobs` implique tous les autres scopes. Il ne peut pas être accordé via le workflow de demande d'accès.

## 4. Protection HTTP

- **En-têtes** (toutes les réponses) : `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`, `Permissions-Policy`, `X-DNS-Prefetch-Control: off`. HSTS (`Strict-Transport-Security`) émis uniquement sur connexion sécurisée.
- **CSP** : le terminal est servi avec `script-src 'self' 'nonce-…'` (aucun script inline) ; la vitrine autonome, entièrement inline, reçoit une CSP interdisant toute origine externe (`default-src 'none'`, `connect-src 'self'`).
- **Rate-limit** : lectures 600 req/min/IP, écritures 60 req/min/clé, administration et MCP 120 req/min/clé, génération de rapport 10 req/min, journal 30 req/min. L'IP est l'IP socket réelle ; `X-Forwarded-For` n'est honoré que si `TRUST_PROXY=true` derrière un reverse proxy de confiance. Les seaux périmés sont évacués de la mémoire.
- **Pagination stricte** : `limit` et `offset` doivent être des entiers (`limit ≥ 1`, plafonné à 500 par défaut), sinon `400`.

## 5. Validation des entrées et injections

- **SQL** : requêtes exclusivement paramétrées (`?`) — aucune concaténation de données utilisateur.
- **XSS** : échappement HTML systématique côté interface ; zéro `eval()`.
- **Chemins** : tout chemin de note est confiné au vault ; une traversée (`../`), un symlink sortant ou un index pointant hors vault produit `VAULT_PATH_ESCAPE` et n'écrit rien.
- **Données métier** : prix de résolution finis et strictement positifs, slugs validés par expression régulière, taille des champs bornée, pagination bornée.

## 6. Vault Obsidian : garanties et limites

**Garanties**

- Les blocs `<!-- HUMAN:START --> … <!-- HUMAN:END -->` ne sont jamais modifiés par le moteur ; les écritures passent par `upsertNote()` indexé par `id` (idempotence : double exécution = zéro doublon).
- En mode filesystem, le verrou `.vault.lock` est acquis atomiquement et les remplacements sont atomiques.
- Les conflits sur blocs `AUTO` sont journalisés sous `00_Inbox/conflicts/` pour revue humaine.

**Limites assumées**

- Les contrôles de symlinks détectent les liens présents mais ne ferment pas toutes les courses entre vérification et écriture (TOCTOU) : réservez l'écriture du vault **et de ses répertoires parents** aux comptes de confiance.
- Un éditeur ignorant le verrou peut modifier une note entre sa lecture et son remplacement : suspendez les éditions humaines pendant la synchronisation.
- En mode REST, le verrou n'est pas atomique entre processus : **un seul écrivain/scheduler** est obligatoire, et la sauvegarde du vault distant reste externe.
- SQLite et le vault n'ont pas de snapshot atomique commun ; la base SQLite n'est pas chiffrée au repos — protégez l'accès aux fichiers (permissions, chiffrement disque) et sauvegardez hors machine.

## 7. Secrets et configuration

| Secret | Rôle | Exigences en production |
|---|---|---|
| `SESSION_SECRET` | Signature HMAC des sessions cookie | Aléatoire, ≥ 32 caractères, distinct de la clé admin |
| `DEFAULT_ADMIN_API_KEY` | Clé admin initiale (créée uniquement si la table des clés est vide) | Aléatoire, ≥ 32 caractères, distinct de `SESSION_SECRET` |
| `OBSIDIAN_REST_KEY` | Accès au vault REST | HTTPS + vérification TLS obligatoires |
| `FMP_API_KEY`, clés LLM (`GROQ_API_KEY`, …), jetons de flux | Connecteurs externes | Fournis par l'opérateur, jamais commités |
| `DISCORD_BOT_TOKEN` | Bot officiel Discord | Fourni par l'opérateur, jamais commité |

Règles générales :

- Les secrets sont fournis par l'environnement ou un gestionnaire de secrets ; le fichier `.env` local est exclu de Git (`.gitignore`). Utilisez un générateur cryptographique (`openssl rand -hex 32` ou équivalent) — la longueur seule ne prouve pas l'entropie.
- En production, `NODE_ENV=production` active des contrôles bloquants au démarrage : secrets forts et distincts, `REQUIRE_AUTH_FOR_WRITES=true`, `COOKIE_SECURE=true`, HTTPS sans identifiants dans les URL, vault REST en HTTPS avec TLS vérifié, `VAULT_BACKUP_DIR` extérieur au vault. Le serveur refuse de démarrer avec une configuration non conforme.
- Les URL live et REST doivent utiliser HTTPS sans identifiants intégrés ; le mode REST impose la vérification TLS. Ces contrôles ne prouvent ni l'entropie des secrets ni la configuration du proxy : vérifiez-les dans l'environnement cible.
- `TRUST_PROXY=true` uniquement derrière un reverse proxy de confiance qui définit `X-Forwarded-For` ; sinon, un en-tête forgé permettrait de contourner le rate-limit par IP.

## 8. Rotation et révocation

**Clés API** (procédure recommandée) :

1. Créer une nouvelle clé : console `/admin` ou `POST /api/v1/admin/api-keys` avec une clé admin existante.
2. Mettre à jour les clients autorisés (agents MCP, cron externe) et rouvrir une session si nécessaire.
3. Révoquer l'ancienne clé : `POST /api/v1/admin/api-keys/{id}/revoke` (`active = 0`, `revoked_at` horodaté) — les sessions cookie liées sont invalidées aussitôt. Une clé ne peut pas se révoquer elle-même pendant sa propre requête.
4. Auditer `GET /api/v1/admin/audit` pour confirmer l'absence d'appels résiduels.

**Secrets de session** : changer `SESSION_SECRET` invalide toutes les sessions cookie ouvertes (les clés API restent valides).

**Clé admin initiale** : `DEFAULT_ADMIN_API_KEY` n'est prise en compte qu'à l'initialisation d'une table de clés vide. La modifier dans l'environnement ne fait pas tourner une clé existante : procéder par création puis révocation, sans se verrouiller hors du service.

**Secret exposé** : tout secret ayant été commité, journalisé ou partagé doit être tourné immédiatement, même s'il semble être une clé gratuite ou de démonstration.

## 9. Journalisation et audit

- `audit_log` enregistre les écritures authentifiées, les connexions (succès et échecs), les décisions d'accès, les créations/révocations de clés, les exécutions de jobs et les opérations vault, avec acteur, action, ressource et `correlation_id`.
- `/health` masque les messages sensibles (erreurs de jobs, chemins privés du vault) : il expose un statut synthétique (`ok` / `degraded` / `down`), pas de détails exploitables.
- Les journaux applicatifs sont structurés (JSON) ; ne jamais y écrire de clé, token ou secret.

## 10. Réponse à incident

1. **Contenir** : révoquer les clés suspectes (`/admin` ou API), tourner `SESSION_SECRET` si les sessions sont suspectes, arrêter les écrivains en cas de divergence vault.
2. **Investiguer** : consulter `GET /api/v1/admin/audit`, `/api/v1/admin/jobs` et les journaux ; vérifier l'intégrité du vault (`POST /api/v1/admin/vault/integrity`).
3. **Restaurer** : suivre le [RUNBOOK](./RUNBOOK.md) — sauvegardes SQLite et vault, restauration sur copie isolée d'abord, puis remise en service avec un seul écrivain.
4. **Durcir** : corriger la cause (configuration, permissions, secrets), relancer `npm run ops:check` et `npm run verify:all`, et documenter l'incident.

## 11. Signalement d'une vulnérabilité

- Signalez toute vulnérabilité par le **canal privé du dépôt** (pas d'issue publique), avec : version ou commit concerné, étapes de reproduction, impact estimé et, si possible, correctif suggéré.
- Ne publiez pas de détail exploitant avant correction, n'accédez pas aux données d'autrui et limitez vos tests au strict nécessaire, de bonne foi.
- Aucun programme de bug bounty n'est annoncé : la divulgation coordonnée est appréciée, sans garantie de récompense.

## 12. Checklist de production

- [ ] `NODE_ENV=production`, `REQUIRE_AUTH_FOR_WRITES=true`, `COOKIE_SECURE=true`
- [ ] `SESSION_SECRET` et `DEFAULT_ADMIN_API_KEY` aléatoires, distincts, ≥ 32 caractères, hors Git
- [ ] Reverse proxy HTTPS, pare-feu, contrôle d'accès réseau ; `TRUST_PROXY=true` uniquement si le proxy est de confiance
- [ ] Base et vault dédiés, permissions restreintes (y compris répertoires parents du vault)
- [ ] Aucune donnée `seed:*` / `unverified:legacy*` / clé de développement dans la base (le serveur les refuse)
- [ ] Un seul scheduler actif par base ; un seul écrivain pour le vault REST
- [ ] Sauvegardes SQLite + vault testées par une restauration sur copie isolée, conservées hors machine
- [ ] `npm run ops:check` et `npm run verify:all` verts ; audit et supervision en place
