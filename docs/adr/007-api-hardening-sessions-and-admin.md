# ADR-007 : Durcissement de l'API, sessions du terminal et workflow d'administration

- **Statut** : Accepté
- **Date** : 2026-12-02

## Contexte
L'API REST exposait plusieurs écritures sans authentification (lancement d'analyse, résolution de prévision, génération de stratégie ou de rapport, ingestion Discord), sans en-têtes de sécurité, sans pagination, et le terminal web retombait sur le tableau de bord pour toute route inconnue. Les demandes d'accès étaient enregistrées mais jamais traitées, et la table `journal_posts` n'était reliée ni à l'API ni au vault.

## Décision
- **Écritures authentifiées par défaut** (`REQUIRE_AUTH_FOR_WRITES=true`) : clé API scoppée (`write:analyses`) ou session cookie. `401` sans principal, `403` sans scope. Le mode démonstration (`REQUIRE_AUTH_FOR_WRITES=false`) est une option explicite, jamais un défaut ; l'administration (`/api/v1/admin/*`, `/api/v1/jobs/:name/run`) et le pont MCP restent toujours protégés.
- **Sessions du terminal** : `POST /api/v1/auth/login` échange une clé API valide contre un cookie `mrd_session` signé HMAC-SHA256, `HttpOnly`, `SameSite=Strict`, à durée limitée. Toute écriture par session exige l'en-tête `X-Requested-With: meridien-spa` (anti-CSRF). Les scopes sont relus en base à chaque requête : révoquer la clé invalide les sessions.
- **Workflow des demandes d'accès** : statuts `pending` / `approved` / `rejected` (migration `002`) ; l'approbation crée une clé à moindre privilège (`read:data`, `read:vault`), refuse l'escalade vers `admin:jobs`, ne renvoie la clé en clair qu'une seule fois et journalise la décision.
- **Durcissement HTTP** : en-têtes de sécurité systématiques, CSP à nonce pour le terminal (code client servi sous `/app.js`, aucun script inline), CSP sans origine externe pour la vitrine, `application/json` obligatoire pour les corps de requête, rate-limit global (lectures 600/min/IP, écritures 60/min/clé), pagination stricte (`limit`/`offset`, `400` si invalides), `404` réel pour les routes SPA inconnues.
- **Journal** : `GET/POST /api/v1/journal` et `GET /api/v1/journal/{slug}` ; chaque article est écrit de façon idempotente en base et dans le vault (`15_Journal/POST--<slug>.md`, bloc `HUMAN` préservé).
- **Revue humaine** : la colonne `forecasts.review_flagged` est posée par le pipeline (prévision dégradée, confiance < 0,45, garde-fou Discord) et levée via `POST /api/v1/forecasts/{id}/review`.
- **Vitrine** : le formulaire d'accès et le téléchargement du rapport appellent l'API réelle quand la page est servie en http(s), et conservent un repli de démonstration explicitement étiqueté hors ligne.

## Conséquences
- Les tests d'intégration doivent envoyer la clé admin sur les écritures qu'ils exercent (tests 06 et 07 mis à jour).
- Une instance de démonstration locale doit déclarer `REQUIRE_AUTH_FOR_WRITES=false` en connaissance de cause.
