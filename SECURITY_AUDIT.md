# Security Audit — Méridien

- **Date**: 2026-12-14 (OPERATION OVERDRIVE V8, Phase 1 — Discovery)
- **Source**: `SECURITY.md`, `AGENTS.md` §3, code inspection

---

## 1. Security Model

### 1.1 Authentication

| Mechanism | Implementation | Notes |
|---|---|---|
| API Keys | Scoped, SHA-256 hashed | `read:data`, `read:vault`, `write:vault`, `write:analyses`, `admin:jobs` |
| Sessions | Signed cookie `mrd_session` | HttpOnly, SameSite=Strict, TTL 8h |
| Anti-CSRF | `X-Requested-With: meridien-spa` header | Required for browser writes |
| Key revocation | Session linked to revoked key refused | Immediate effect |

### 1.2 Authorization

| Scope | Permissions |
|---|---|
| `read:data` | Read market data, forecasts, recommendations |
| `read:vault` | Read Obsidian vault |
| `write:vault` | Write to Obsidian vault |
| `write:analyses` | Propose strategies, ingest Discord, generate reports |
| `admin:jobs` | Admin console, API keys, audit, research, vault ops |

### 1.3 Write Protection

- **Default**: `REQUIRE_AUTH_FOR_WRITES=true` (all writes require scoped key or session)
- **Demo mode**: `REQUIRE_AUTH_FOR_WRITES=false` (explicit option, never default)
- **Admin**: Always protected (even in demo mode)
- **MCP bridge**: Always protected

---

## 2. Invariants (AGENTS.md §3)

| # | Invariant | Status |
|---|---|---|
| 1 | Vault `HUMAN` blocks never modified | ✅ Enforced in `vaultClient.js` |
| 2 | Vault idempotence via `upsertNote()` | ✅ Enforced |
| 3 | Vault read mandatory before forecast | ✅ Enforced in pipeline |
| 4 | Discord threshold `n_resolved < 20` | ✅ Enforced in `discord.js` |
| 5 | Weekly report validator (1200 words, 9 sections) | ✅ Enforced in `weeklyReport.js` |
| 6 | Accessibility (WCAG 2.2 AA, reduced-motion, zero CDN, zero banned terms) | ✅ Enforced via contract checks |
| 7 | Secrets never committed | ✅ `.gitignore` + `.env.example` |
| 8 | Writes authenticated; demo mode explicit | ✅ `REQUIRE_AUTH_FOR_WRITES=true` default |
| 9 | `meridien.html` offline-functional | ✅ API calls conditioned on http(s) |
| 10 | Sector signal (ADR-013) | ✅ Neutralized |

---

## 3. Known Risks

### 3.1 LLM Egress (High)

- **Risk**: LLM providers without keys transmit ticker, news titles, analysis facts to unauthenticated third parties.
- **Mitigation**: `ENABLE_LLM=false` by default (2026-12-03). Activation is explicit operator decision after privacy review.
- **Status**: Mitigated.

### 3.2 Demo Mode Writes (Medium)

- **Risk**: `REQUIRE_AUTH_FOR_WRITES=false` opens writes.
- **Mitigation**: Explicit option, never default. Admin and MCP always protected.
- **Status**: Mitigated.

### 3.3 Vault TOCTOU (Low)

- **Risk**: Filesystem writes replaced atomically, local lock acquired atomically. Paths and symlinks controlled, but check-then-operate not immune to TOCTOU races.
- **Mitigation**: Vault and parents must be writable only by trusted actors. Suspend human edits during sync. Keep backups.
- **Status**: Documented.

### 3.4 REST Vault Lock (Low)

- **Risk**: Lock consulted then written without atomic interprocess primitive.
- **Mitigation**: Single writer/scheduler, full stop before intervention.
- **Status**: Documented.

### 3.5 No Distributed Transaction (Low)

- **Risk**: No distributed transaction SQLite/vault. Non-empty queue degrades health.
- **Mitigation**: Targeted replay after commit.
- **Status**: Documented.

### 3.6 Backup Atomicity (Low)

- **Risk**: `vault_backup` does SQLite snapshot, Git commit, filesystem snapshot separately. Not atomic between them.
- **Mitigation**: Stop writes for consistent restore point. Backup remote vault externally.
- **Status**: Documented.

---

## 4. Production Checklist (from README)

- [ ] Set `NODE_ENV=production`
- [ ] Replace `DEFAULT_ADMIN_API_KEY`
- [ ] Generate strong `SESSION_SECRET` (≥32 chars)
- [ ] Never commit `.env`
- [ ] Use HTTPS, set `COOKIE_SECURE=true`
- [ ] Keep `REQUIRE_AUTH_FOR_WRITES=true`
- [ ] Enable `TRUST_PROXY` only behind trusted proxy
- [ ] Review `.env.example`
- [ ] Run `npm run migrate` and `npm run ops:check`
- [ ] Start with `npm start`

---

## 5. V7 Extension Security

New features (insider, political, movers) must follow:

- All new endpoints: authenticated writes, scoped keys
- All new data: `null` for missing (never `0`)
- All new UI: French (FR-FR), relative URLs, WCAG AA
- All new connectors: circuit breaker, idempotent persistence
- All new tests: `npm run verify:all` must pass

---

## 6. Conclusion

Méridien security posture is **strong**. No critical vulnerabilities identified. Known risks are documented and mitigated. V7 extensions must preserve this posture.

---

*Security audit completed 2026-12-14.*


## Mise à jour — 2026-12-14, tranche 5.1

Tranche insider : aucune écriture API publique supplémentaire ; MCP exige `read:data` et est audité. Paramètres SQL liés, pagination validée, liens UI limités à HTTPS www.sec.gov, chemins XML de l’index limités à des noms sûrs, DTD/entités rejetées. Tests sur fixtures, pas de pentest ni certification globale. Contact SEC configurable, aucune clé réelle ajoutée.


## Revue V8 de l’intégration finale

- Import politique admin exclusivement ; clé lecteur refusée, session sans CSRF
  refusée, session avec CSRF acceptée, événement d’audit enregistré : tests exécutés.
- Validation de toutes les lignes avant transaction ; rollback d’import invalide,
  bornes/valeurs finies/dates/tickers et hôtes officiels contrôlés.
- Collecte HATVP nominative désactivée par défaut ; métadonnées minimisées, retraits
  désactivés publiquement. Pas de publication de montants patrimoniaux extraits.
- Pas d’accord eFD accepté, pas de clé payante ou réelle ajoutée.
- Liens/rendu échappés, protocole web autorisé uniquement ; hash de provenance
  distinct d’une attestation d’authenticité.
- Audit Chromium/axe effectué avec CSP conservée ; aucune erreur JS dans les parcours.

Risques non clos : droits de réutilisation, rétention historique des données
personnelles, ingestion live non validée, pas de pentest indépendant. Les lectures
restent publiques comme le socle : ne pas exposer des imports nominativement sensibles
sur Internet sans politique d’accès adaptée. L’aperçu utilise seulement le seed et
des pages nouvelles vides, réseau live désactivé.


## Continuation SEC — 2026-12-14

Transport SEC durci : HTTPS et deux hôtes autorisés, redirections interdites, taille bornée pendant lecture, timeouts/annulation, contact isolé par client et non exposé dans les erreurs. Test natif local de fermeture de connexion exécuté ; ce n’est ni un pentest ni une validation réseau SEC.


## Reprise persistante SEC — 2026-12-14

Checkpoint 010 : uniquement source/ticker/horodatage, validation stricte et paramètres SQL liés. Aucun contact, secret ou montant stocké. Pas de nouvelle route/permission. Test d’erreur d’écriture et migration down/up préservant un cours synthétique exécutés ; aucune migration sur base utilisateur active revendiquée.


## Métadonnées SEC — 2026-12-14

011 ajoute uniquement des métadonnées de dépôt sur les lignes déjà stockées. Requêtes SQL liées, validation calendrier/fuseau et contrainte SQL 4/4A ; pas de nouveau service, secret ou droit. Tests fixtures et rollback exécutés ; aucune base utilisateur active ou collecte réelle modifiée.


## Registre SEC — 2026-12-14

012 stocke métadonnées de dépôt et codes d’erreur fermés, jamais corps de réponse ou contact SEC. Validation de l’URL XML par origine/CIK/accession, timestamps et requêtes liées, contraintes d’état SQL. Atomicité testée sur erreur de provenance, SQL et écriture financière. Pas de nouveau droit/endpoint. La croissance des observations nécessite une politique de rétention ; pas d’effacement automatique ni prétention de journal inviolable.


## Diagnostic SEC — 2026-12-14

Diagnostic SEC sous admin:jobs, authentification avant validation et rate limit admin partagé. Tests 401/403/admin/session/no-store, même avec writes demo activés. Filtres inconnus/répétés ou pagination hors bornes refusés ; une seule lecture de 5001 lignes max. Pas de contact, corps XML ou erreur réseau brute ajoutés au diagnostic. Aucune écriture métier ni activation réseau.


## Provenance des croisements — 2026-12-14

Borne interne crossref validée 1–100, bloquant les LIMIT négatifs non bornés ; paramètres liés inchangés. Sources démonstration/non vérifiées exclues avant sélection limitée, sources vides non présentées comme réelles. Pas de nouveau droit ou service, tests fixtures uniquement.


## Fiabilité movers — 2026-12-14

Paramètres internes movers bornés, pays validé avant calcul HTTP ; aucune nouvelle route/permission. Finite check avant sérialisation financière. Tests HTTP/pays et revue des sources vides ; aucun live ou clé ajouté. La limite de sortie ne constitue pas un plafond du coût SQL global.


## Interface diagnostic SEC — 2026-12-14

Panneau SEC consomme uniquement API admin par session existante. Valeurs échappées, aucune URL de réponse transformée en lien actif ; test navigateur de réponse HTML hostile rendu comme texte sans image. Aucun secret ajouté au client ou rapport. Clé de fixture uniquement fichier local /tmp permissions0600. Pas de nouvelle écriture métier.


## Politique commune de provenance — 2026-12-14

UDF source sans effet externe, déterministe et directOnly ; test de vue indirecte rejetée. Identifiant SQL constant, arguments liés. Read-only testé sans modification de schéma ; écritures toujours refusées. Garde-fous d’attestation renforcés, aucun résultat financier stocké réécrit.


## File SEC durable — 2026-12-14

File013 sans XML/contact/clé/montant ; erreurs fermées et stockage lié. Panne journal fail-closed avant XML, détails SQLite masqués ; transaction englobante refusée car non durable. CIK émetteur XML contradictoire refusé. Annulation préserve journal sans publier lignes. Aucun accès live ou migration de base utilisateur active exécuté. Down013 supprime travail en attente : sauvegarde/autorisation nécessaires.


## Revue administrative de file SEC — 2026-12-14

Routes queue sous admin:jobs même en démo, POST session antiCSRF. Motifs fermés, actor serveur, confirmation et CAS obligatoires ; audit échoué annule opération. Limite4KoUTF8 testée,413 transmis puis connexion fermée, détailsSQL masqués. UI exige choix+consentement, recharge après409. Testsaucun effet financier ou collecte. Aucune clé de test versionnée.


## Diagnostic de rétention — 2026-12-14

CLI lecture seule sans .env, cible obligatoire et refus --apply/--delete/--force. Sortie agrégée sans identité/accès/contact/chemin, erreurs génériques. Travail pending/needs_review jamais proposé à suppression ; aucune suppression approuvée. Tests principal inchangé (hash), schéma et contenu conservés, base absente non créée. Pas de garantie juridique ou de résistance aux fichiers SQLite malveillants.


## Respect des baux à la reprise — 2026-12-14

Reprise scheduler sécurisée : recoverInterruptedJobs décide sous BEGIN IMMEDIATE et ne retire plus un bail futur ou illisible ; deferred_count rend les refus visibles. Un bail absent/expiré permet le classement recovered, avec rollback sur erreur. Trois tests52 (dont deux connexions SQLite, pas deux processus OS) et fixture06 corrigée vers expiration réelle. Dernier verify:all403tests/23suites/0échec,syntaxe188/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Pas de garantie multi-worker/exactly-once : fencing, horloge et effets externes restent ouverts ; déploiement mono-instance recommandé. Après crash avec bail futur, prévoir une nouvelle reprise après expiration si scheduler désactivé. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md.


## Cycle de verrou scheduler — 2026-12-14

Acquisition alignée sur reprise : expiration illisible bloquée, pas assimilée à un abandon. Échec INSERT initial job_runs : libération du bail de notre owner et aucun handler démarré. tests53 ajoute trois tests (invalidité/expiration, registre refusé puis relance réussie, ancien owner ne supprime pas successeur). verify:all406tests/23suites/0échec,syntaxe189/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md complété. Crash entre acquisition et registre ou base indisponible peuvent laisser un bail jusqu’à expiration ; fencing/multi-processus non certifiés, mono-instance recommandé.


## Vérification entre processus OS — 2026-12-14

Tests54 isolés : workers utilisent uniquement MERIDIEN_TEST_DB temporaire et IPC, aucuneclé ou source live. NettoyageSIGKILL final. Unicité du bail vérifiée entre4processus ; ne prouve pas unicité des effets distants. Recommandationmono-instanceinchangée.


## Fencing SQLite et quota partagé SEC — 2026-12-14

Livrés : writeFence.js (AsyncLocalStorage+triggersTEMP sur mutations des tables main existantes hors job_locks), contrôle owner/génération/expiration/validité monotone. Scheduler renouvelle dès exécution et backoff, ne ressuscite pas bail expiré, refuse retries/succès après perte ; libération conditionnée génération. Migration014 ajoute quotaSEC partagé par base, autorisations150ms sans crédits/réservations futures ; adaptateur injecte db au client, stockage indisponible ferme les départs. SIGSTOP/SIGCONT avec expirationréelle et successeur refuse ancienwriter ; quota4processus testé à horloge contrôlée. Tests54 cinq scénarios×10répétitions=50/50 ; tests55 cinq contrôlesfence/horloge/quota/backoff. Finalverify416/23/0,syntaxe193/lint/contrats/build/smoke. Migration rollbackfixtures réindexées après premierfull5échecs. Aucun nouveaupaquet/live/baseutilisateurmigrée. Sauvegardeavantmigration014. Limites : seules connexions/schema connus et handlersscopés protégés ; fichiersvault/effetsdistants/clientsSECsansquotaDb/interbases/IP restent hors garantie, donc mono-instanceproductionrecommandé. Voir docs/SCHEDULER-FENCING-AND-QUOTA.md.


## Audit OPERATION OVERDRIVE — 2026-12-21

Outils exécutés : `shellcheck` 0.12 (scripts/*.sh : 0 constat), `actionlint` 1.7.12 (0), `zizmor`
1.33.1 (5 constats avant correction, 0 après), `npm audit` (0 vulnérabilité ; aucune dépendance
runtime, deux outils de développement), revue manuelle des appels sortants et de `child_process`
(uniquement dans des scripts, via `execFile*` sans shell).

Corrigé :
1. **SSRF webhooks (élevé)** — garde lexicale contournable par IPv6 mappée hexadécimale
   (`[::ffff:7f00:1]`, `[::ffff:a9fe:a9fe]` = métadonnées cloud), NAT64, multicast, `localhost.` et
   rebinding DNS. Liste de blocage `net.BlockList` + `lookup` filtré à la connexion. ADR-015.
2. **CI** — actions épinglées par empreinte, `persist-credentials: false`, concurrence, job
   actionlint/zizmor/shellcheck épinglés, `npm audit --audit-level=high`, Dependabot (npm,
   github-actions).
3. **Isolation des tests** — le `.env` de l'opérateur (clé admin personnalisée, base réelle)
   fuyait dans la suite et le smoke (3 échecs MCP). `MERIDIEN_IGNORE_DOTENV=1` posé par
   `tests/helpers/test-env.js`.

Non traité : Semgrep, Trivy, OSV-Scanner, Scorecard non exécutés (non installés ; la surface de
dépendances est nulle en runtime). Revue externe, test de charge et pentest restent à faire.

### Complément du 2026-12-21 (deuxième passe)

- **OSV-Scanner 2.8.0** (base hors ligne, `api.osv.dev` non joignable ici) : 0 vulnérabilité sur 77
  paquets ; ajouté en CI (binaire épinglé, somme vérifiée).
- **Trivy 0.77.0** : système de fichiers (vulnérabilités, secrets, Dockerfile) 0 constat ; SBOM
  CycloneDX générée par le build (`dist/sbom.cdx.json`, 78 composants dont la bibliothèque
  vendorisée) : 0 vulnérabilité.
- **Semgrep** (règles officielles `javascript/lang`, `generic/secrets`, clonées depuis
  semgrep/semgrep-rules) : 602 constats, dont 570 stylistiques (gabarits HTML échappés par `esc()`).
  Triés : regex dynamiques construites sur des noms de balises constants ou échappés (faux positifs) ;
  ReDoS signalé sur l'analyse Discord mesuré empiriquement à ≤ 13 ms pour 200 000 caractères
  adverses grâce à la normalisation préalable des blancs ; `SLUG_RE` linéaire ; « pollution de
  prototype » sur une clé de colonne constante. Aucun correctif requis.
- **Bibliothèque vendorisée** : servie seulement si son SHA-256 correspond au manifeste (503 sinon,
  testé), revérifiée au build ; même origine, aucun CDN.
- **Routeur LLM** : erreurs classées sans URL ni clé dans les messages ; quotas rpm appliqués.
