# Execution Log — OPERATION OVERDRIVE V8

- **Project**: Méridien — Financial Intelligence & Quantitative Research Platform
- **Branch**: `arena/788c7e0e-meridian-project`
- **Started**: 2026-12-14
- **Prompt**: OPERATION OVERDRIVE MASTER PROMPT V8

---

## Session 1 — 2026-12-14

### Phase 1 — Discovery ✅

**Actions**:
- Inspected complete repository structure (src/, docs/, tests/, migrations/, scripts/)
- Read core documentation: README.md, ARCHITECTURE.md, AGENTS.md, TARGET-ARCHITECTURE.md, LIMITATIONS-ROADMAP.md, SESSION-NOTES.md, PLAN-PRIORISE.md
- Verified baseline: `node src/server.js` starts, `/health` returns `ok`, SPA serves 200
- Inventoried features: 30+ implemented, 5 missing (V7), 4 experimental
- Identified technical debt: 18 items (2 critical, 4 high, 6 medium, 3 low, 3 structural)

**Deliverables**:
- `PROJECT_AUDIT.md` — Complete audit with feature inventory, risk assessment, strengths
- `ARCHITECTURE_MAP.md` — System diagram, DB schema, API surface, scheduler jobs, web routes, security model, extension points
- `TECH_DEBT.md` — 18 debt items with severity, impact, exit criteria

**Key findings**:
- Méridien is mature, production-grade, zero-dependency, 330 tests passing
- V7 features missing: insider transactions, political disclosures, market movers, info trading
- Composite score never validated (TD-001) — insider/political data could address this
- No destructive changes needed — work is additive

### Phase 2 — Research ✅

**Actions**:
- Researched SEC EDGAR API (insider transactions): free, no key, 10 req/s limit
- Researched US Congress disclosures: House Clerk PDFs + Senate eFD, no official API, commercial APIs available
- Researched French HATVP: open data, Licence Ouverte, CSV/XML, weekly updates
- Researched market movers: NASDAQ API (free, no key), FMP (free tier, already configured)
- Researched "Info Trading": ambiguous definition, needs user clarification

**Deliverables**:
- `REPOSITORY_INTELLIGENCE.md` — API feasibility, cost analysis, licensing, risk assessment, technology recommendations

**Key findings**:
- All V7 features feasible with free official sources (except US political via paid API)
- SEC EDGAR: free, official, direct integration recommended
- HATVP: free, official, French, immediate
- NASDAQ: free, official, no key
- US political: EODHD (paid) or direct scraping (fragile)
- Info Trading: needs user definition

### Phase 3 — User Discovery ✅

**Status**: Complete — interview finished 2026-12-14

**Agreed product direction**:
- **Workflows**: All (research, monitoring, journaling, quant) — serve all equally
- **Features**: All V7 features (insider, political, movers, info trading), quality over speed
- **Info Trading**: Cross-referencing signals (combine insider + political + news)
- **Geography**: Both US and French/EU markets
- **Data sources**: Free sources only (EDGAR, HATVP, NASDAQ, direct scraping)
- **Budget**: $0 — no paid APIs
- **Density**: Balanced (clean but complete)
- **Design**: Preserve design system, redesign navigation (keep top bar)
- **Deployment**: Local only
- **Constraints**: Professional judgment — choose what's best for best result

---

### Phase 4 — Architecture and Design ✅

**Actions**:
- Defined information architecture (grouped top bar navigation)
- Defined data architecture (migrations 008, 009)
- Defined API architecture (8 new endpoints)
- Defined component system (4 new SPA pages)
- Defined visual identity (preserve system, balanced density)
- Defined security model (no new scopes needed)
- Defined testing strategy (5 new test suites)
- Defined implementation order (insider → political FR → political US → movers → cross-ref)

**Deliverables**:
- `docs/V8-ARCHITECTURE-DESIGN.md` — Complete design document

**Key decisions**:
- Navigation: Grouped top bar with dropdowns (preserves top bar, improves coherence)
- Data: Insider (008) + Political (009) tables; Movers derived (no table)
- APIs: 8 new read endpoints; no new write endpoints (scheduler-only ingestion)
- Implementation order: Insider first (highest value, free, official)

## Phase 5.1 — tranche insider et navigation (2026-12-14)

- Migration 008, parseur Form 4, EDGAR et adaptateur intégré, circuit breaker,
  persistance idempotente, scheduler, trois endpoints publics de lecture.
- Page `/insider`, navigation en quatre panneaux de divulgation ; pas de lien
  vers les fonctionnalités encore absentes. Fermeture Échap, clic extérieur,
  sortie de focus et navigation ; état actif du groupe.
- Revue critique : correction des balises SEC `rptOwnerCik/rptOwnerName`, index
  JSON EDGAR, User-Agent avec contact réel obligatoire, espacement 150 ms,
  lignes identiques et NULL préservés, plans inconnus null, pas d’agrégat trompeur.
- L’interface n’attribue aucune devise non attestée et distingue les dérivés.
- MCP `list_insider_transactions`, scope `read:data`, journal d’audit existant.
- Ajout de tests 38 ; adaptation des attentes explicites migration/jobs/MCP et
  scénarios de rollback. Premier verify : 8 échecs d’attentes, deuxième : 1 liste
  MCP obsolète, troisième : 334 tests réussis, build et smoke réussis.
- Documentation : `docs/INSIDER.md`, OpenAPI, MCP et architecture actualisés.
- Aucun appel SEC réel ni audit visuel navigateur revendiqué. Les phases 5.2–8
  ne sont pas terminées ; reprise dans `NEXT_ACTIONS.md`.

## Intégration restante demandée (« fini tout »), 2026-12-14

### Recherche avant extension
- Reconsultation de HATVP open-data et premières lignes du CSV officiel, House Clerk
  Financial Disclosure et accueil eFD Senate (liens dans le document politique).
- Distinction patrimoine/intérêts vs transactions confirmée ; restrictions eFD
  identifiées. Décision : pas d’acceptation automatique d’accord ni de scraper
  PDF présenté comme fiable ; import US humain explicite, limites documentées.
- Choix movers révisé : séries SQLite non fictives existantes, sans prétendre à un
  screener exhaustif NASDAQ. Révision du plan initial documentée, pas dissimulée.

### Code réellement ajouté
- `009_political_disclosures` up/down, parseur CSV, collecte HATVP opt-in bornée,
  import US avec dates/fourchettes/sources/revue, upsert transactionnel ; références
  retirées désactivées publiquement après snapshot complet valide.
- Circuit breaker et job politique hebdomadaire ; import admin/CSRF/audit et API.
- Moteurs de classement local et de chronologie croisée avec exclusions seed,
  symboles exacts, dates et sources ; aucun score prédictif.
- Pages politique/movers/croisements, liens fiches et dashboard, pagination et routes
  directes insider/titre, politique/personne et croisements/titre.
- Page recherche reliée aux API administrateur existantes sans assouplir les données
  attestées ni autoriser une promotion production.
- Trois outils MCP supplémentaires : total 10 ; scheduler : total 17 jobs.

### Vérifications et raffinements
- Tests 39–42 ajoutés ; tests existants migration/jobs/MCP adaptés.
- `npm run verify:all` final : 168 fichiers JS syntaxiquement vérifiés,
  **342 tests / 0 échec**, contrats, build et smoke HTTP réussis.
- Installation temporaire hors dépôt de Playwright Core, Chromium npm et axe-core.
  Lancement initial bloqué par bibliothèque native absente, résolu avec les libs
  embarquées dans le paquet. Injection axe via CDP evaluate, sans désactiver la CSP.
- Navigateur a trouvé un splash permanent et deux problèmes d’accessibilité
  (contraste bouton, scroll horizontal sans focus). Corrections et nouveau contrôle :
  20 combinaisons page/thème/largeur, aucune violation axe détectée, aucune erreur JS
  ou débordement global ; formulaires et clavier réussis. Capture mobile inspectée.
- Script reproductible `scripts/check-browser.js` et résultat anonymisé dans
  `docs/verification/v8-browser.json`. Pas de lecteur d’écran humain revendiqué.
- Swagger Parser temporaire a révélé des descriptions YAML inline non citées
  (y compris préexistantes). Correction ; OpenAPI 3.1 validé avec **50 chemins**.
- Documents architecture, API, sécurité, exploitation, tests et suivi actualisés.

### Limites non maquillées
Pas de validation réseau live SEC/HATVP, scraping US PDF/OCR, initiés FR/UE,
screener global, validation indépendante des sources ou performance prédictive.
Les fonctionnalités connexes existantes n’ont pas été requalifiées en production
certifiée. Voir la matrice finale `docs/V8-DELIVERY.md`.

## Continuation — résilience SEC (2026-12-14)

Recherche : relecture du transport, de la persistance et des tests, puis consultation
de la page officielle SEC « Accessing EDGAR Data » (fair access, User-Agent, 10 req/s,
index JSON). Pas de collecte live financière prétendue.

Implémentation : nouveau `secClient.js`, contacts/cache isolés, quota de processus,
lecture streaming réellement bornée, timeouts couvrant attente/connexion/corps,
annulation et nettoyage. Validation métadonnées stricte, document primaire
prioritaire et index borné. Budget global 120 s configurable/plafonné 150 s sous le
timeout scheduler de 180 s ; résultats partiels conservés et raisons transmises.
Rotation en mémoire après interruption pour ne pas laisser la fin de liste sans
passage à chaque collecte. Aucun changement UI, migration ou donnée existante.

Exécution : test 38 adapté à des Response natives ; suite 43, dix tests ajoutés,
dont fermeture de connexion native locale et interruption globale partielle.
`npm run verify:all` : 352 tests réussis / 0 échec, 170 fichiers JS syntaxiquement
vérifiés, lint/contrats/build/smoke réussis. Pas de nouveau passage navigateur
revendiqué car l’interface est inchangée. Limites : `docs/SEC-RESILIENCE.md`.

## Continuation — reprise SEC persistante (2026-12-14)

Examen du code de migration, de l’adaptateur et de la suite 43 ; documentation
SQLite UPSERT consultée avant implémentation. Décision : priorité de parcours
persistante, distincte d’un registre de dépôts terminés ou d’une preuve financière.

Ajout de la migration additive 010 et de `src/ingestion/checkpoints.js`. Relecture
SQLite à chaque exécution, UPSERT lié, reprise après interruption, successeur si
le titre a été retiré, remise à null après parcours et échec explicite si stockage
indisponible. Ni permission supplémentaire ni secret dans le checkpoint.

Tests 44 : validation/isolation/idempotence, down/up préservant les cours,
lecture dans un second processus, nouvelle connexion/adaptateur, watchlist changée
et erreur d’écriture par trigger. Scénarios de rollback historiques conservés
avec un niveau supplémentaire ; suite 43 maintenue.
`npm run verify:all` : **356 tests réussis, 0 échec**, syntaxe 172 fichiers JS,
lint/contrats/build/smoke réussis. Aucun test live SEC ou UI revendiqué ici.
Documentation : `docs/SEC-CHECKPOINTS.md`, suivi et exploitation actualisés.


## Métadonnées SEC — 2026-12-14

Recherche SEC officielle puis migration additive 011 et normalisation des métadonnées. form_type, accepted_at et retrieved_at traversent submissions → extraction → persistance → API. Dates inconnues null, fuseaux explicites exigés ; enrichissement des seuls champs null sans écraser montants ou première métadonnée connue. Quatre tests 45 et assertions HTTP/idempotence 38 ; rollbacks 01/21/44 adaptés. `npm run verify:all` : 360 tests, 0 échec, syntaxe 174 fichiers JS, lint/contrats/build/smoke réussis. Pas de live SEC ni contrôle UI nouveau. Le registre autonome par accession reste ouvert, notamment pour les dépôts sans ligne exploitable.


## Registre SEC — 2026-12-14

Revue du chemin adaptateur/circuit breaker/service/job avant implémentation. Migration 012 et secObservations.js : historique indépendant par passage/accession/CIK, états discovered/fetch_failed/parse_failed/no_usable_rows/parsed. Transport même sur échec total ; annulation explicite sans publication. SAVEPOINT conjoint transactions/observations, méthode financière privée, contraintes de cohérence et URL SEC liée au dépôt. Sept tests 46 : parcours mixte et relecture, handler scheduler réel, rollback atomique et imbriqué, budget, annulation, provenance/migration, réouverture SQLite disque. Vérification finale `npm run verify:all` : 367 tests / 23 suites / 0 échec, syntaxe 176 JS, lint/contrats/build/smoke réussis. Rapport docs/SEC-OBSERVATIONS.md. Aucun live, nouvelle route ou contrôle navigateur revendiqué.


## Diagnostic SEC — 2026-12-14

Revue des routes admin, sécurité, pagination et schéma 012 ; décision de diagnostic local borné, sans agrégation de tout l’historique. Ajout de secDiagnostics.js et GET /api/v1/admin/insider/observations (scope admin:jobs, clé/session, aucun contournement démonstration). Une lecture rowid descendante, 5000 + 1 lignes maximum ; filtres et compteurs explicitement locaux à la fenêtre, curseur exclusif pour l’historique. Quatre tests 47 dont 5001 fixtures/plan SQLite, validation, scopes, session et no-store ; smoke étendu. Premier test HTTP corrigé en créant explicitement la clé admin dans la fixture skipSeed, sans assouplissement d’authentification. Dernier verify:all : 371 tests / 23 suites / 0 échec, syntaxe 178 JS/lint/contrats/build/smoke réussis. Swagger Parser valide 51 chemins OpenAPI. Aucun changement UI ni live SEC. Rapport docs/SEC-DIAGNOSTICS.md.


## Provenance des croisements — 2026-12-14

Audit des croisements après 011 : confusion created_at/récupération SEC et exclusion de sources après LIMIT identifiées. Corrigées dans crossref.js ; stockage distinct, récupération inconnue null, form_type/accepted_at transmis, sources vides écartées, limit interne 1–100 validé. Trois tests 41 et assertions HTTP 38 ajoutés. verify:all : 374 tests, 23 suites, zéro échec, syntaxe 178 JS/lint/contrats/build/smoke. Chromium/axe ciblé : quatre combinaisons mobile/bureau clair/sombre sans erreur/violation/débordement (fixtures). Rapport docs/CROSSREF-PROVENANCE.md.


## Fiabilité movers — 2026-12-14

Audit movers/schéma/hasVerifiedClose avant code. Provenance temporelle séparée, sources vides exclues, variations non finies écartées avec motif, attestations des deux clôtures distinctes, limite/pays internes validés. Trois tests 40 ajoutés et HTTP 42 enrichi. Formulaire pays vide préservé. Axe a révélé les liens de tableaux trop peu contrastés en sombre : couleur text-hi et soulignement ajoutés. verify:all final 377/0, 23 suites, syntaxe 178 JS/lint/contrats/build/smoke ; Chromium/axe 4/4 et formulaire sans pays 200. Preuve docs/verification/movers-provenance-browser.json. Rapport docs/MOVERS-RELIABILITY.md.


## Interface diagnostic SEC — 2026-12-14

Revue de renderAdmin/API/auth et du contrat de fenêtre avant implémentation. Panneau SEC lecture seule ajouté dans appClient : filtres, 25 lignes, pages/fenêtres, erreurs sans tableau périmé, réinitialisation, échappement et focus. Responsive cartes/grilles/tableaux et titre long corrigé après débordement navigateur. Harnais DOM 12 étendu à FormData(form), diagnostic vide/filtré vérifié, parcours auth/clés conservés. Premier verify a détecté le défaut du double DOM puis a été corrigé sans assouplir le produit. Dernier verify:all 377/0, 23 suites, syntaxe178/lint/contrats/build/smoke. Navigateur optionnel versionné tests/browser/sec-diagnostics.cjs : 4 combinaisons peuplées/axe sans erreur, parcours pagination/fenêtres/erreur/reprise/échappement et focus. Aucun live ou nouvelle écriture. Rapport docs/SEC-DIAGNOSTICS-UI.md.


## Politique commune de provenance — 2026-12-14

Audit de cohérence des marqueurs source avant code, documentation Node SQLite consultée. Politique commune JS/SQLite ajoutée dans sourcePolicy.js, filtre avant LIMIT/date et prédécesseur movers. Helpers demo/unverified renforcés (espaces, casse, demonstration, tous sous-types unverified). UDF déterministe/directOnly installée par connexion sans schéma, compatible read-only. Cinq tests 48, dont matrice JS/SQL et vue interdite. verify:all 382/0, 23 suites, syntaxe180/lint/contrats/build/smoke. Pas de live ni nouveau contrôle navigateur. État courant consolidé dans docs/READINESS.md pour éviter les anciennes annonces contradictoires.


## File SEC durable — 2026-12-14

Lecture du code et référence SQLite SAVEPOINT avant implémentation. Migration additive013 : file SEC avant archive/XML, intention commitée, reprise limitée5 par titre, revue après3 échecs sans purge. Acquittement sous SAVEPOINT financier/observations et vérification des lignes, protection contre réponse périmée. Annulation conserve intention sans publication, watchlist respectée, panne journal propagée. Sept tests49 dont vrai SIGKILL puis nouvelle connexion/reprise sans redécouverte, erreur financière, CIK contradictoire, revue et stale ack. verify:all final389/0,23suites,syntaxe182/lint/contrats/build/smoke. Pas de live/nouvelleUI. docs/SEC-DURABLE-QUEUE.md et readiness actualisés.


## Revue administrative de file SEC — 2026-12-14

Revue file013/audit/admin avant code. secQueueAdmin.js : GET borné et POST reprise avec confirmation, motifs fermés, watchlist et CAS last_attempt_id/failure_count. Audit STRICT sous SAVEPOINT, rollback si indisponible. UI admin dédiée, pas de téléchargement. Six tests50, harnais12 enrichi et navigateur optionnel versionné (clavier/confirmation/audit/conflit,4combinaisons axe sans défaut). Test413 a révélé socket coupée et lecteur en caractères : buffers bornés/octets/décodage UTF8 assemblé/Connection close corrigés ; multioctet et split réseau testés. Finalverify395/0,23suites,syntaxe184/lint/contrats/build/smoke,OpenAPI53 validé. Aucune action sur file réelle ni live.


## Diagnostic de rétention — 2026-12-14

Audit sauvegardes/schémas012-013 et référence PRAGMA SQLite avant code. Ajout inspectRetention/reportRetentionFile et CLI db:retention-report : chemin explicite, readOnly, pas de .env/migration/purge/VACUUM/checkpoint, tailles pages/fichiers et échantillons bornés âge/file/observations liées. Seuil absent null, table absente inconnue, pas de données nominatives ou chemins exportés. Cinq tests51 incluant vrai CLI et hash fichier principal conservé. verify:all400/0,23suites,syntaxe187/lint/contrats/build/smoke. Aucun diagnostic utilisateur actif ou nouveau navigateur. Rapport docs/RETENTION-DIAGNOSTIC.md.


## Respect des baux à la reprise — 2026-12-14

Reprise scheduler sécurisée : recoverInterruptedJobs décide sous BEGIN IMMEDIATE et ne retire plus un bail futur ou illisible ; deferred_count rend les refus visibles. Un bail absent/expiré permet le classement recovered, avec rollback sur erreur. Trois tests52 (dont deux connexions SQLite, pas deux processus OS) et fixture06 corrigée vers expiration réelle. Dernier verify:all403tests/23suites/0échec,syntaxe188/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Pas de garantie multi-worker/exactly-once : fencing, horloge et effets externes restent ouverts ; déploiement mono-instance recommandé. Après crash avec bail futur, prévoir une nouvelle reprise après expiration si scheduler désactivé. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md.


## Cycle de verrou scheduler — 2026-12-14

Acquisition alignée sur reprise : expiration illisible bloquée, pas assimilée à un abandon. Échec INSERT initial job_runs : libération du bail de notre owner et aucun handler démarré. tests53 ajoute trois tests (invalidité/expiration, registre refusé puis relance réussie, ancien owner ne supprime pas successeur). verify:all406tests/23suites/0échec,syntaxe189/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md complété. Crash entre acquisition et registre ou base indisponible peuvent laisser un bail jusqu’à expiration ; fencing/multi-processus non certifiés, mono-instance recommandé.


## Vérification entre processus OS — 2026-12-14

Passage aux processus OS réels : tests54 et workerIPC synthétique versionné, même fichierSQLiteWAL. 4workers→1acquisition ; ancienowner ne libère pas successeur ; reprise respecte handleractif ; SIGKILLréel laisse bail puis reprise après expirationexplicitementsimulée ; timeout conserveverroujusqu’àhandlerfini/drain. Focus3/3 puis10répétitions30/30. verify:all409/23/0,syntaxe190/lint/contrats/build/smoke. Aucun codeproductionmodifié dans cette tranche. Rapport portée exactly-once/multi-worker et conditionsrestantes.


## Fencing SQLite et quota partagé SEC — 2026-12-14

Livrés : writeFence.js (AsyncLocalStorage+triggersTEMP sur mutations des tables main existantes hors job_locks), contrôle owner/génération/expiration/validité monotone. Scheduler renouvelle dès exécution et backoff, ne ressuscite pas bail expiré, refuse retries/succès après perte ; libération conditionnée génération. Migration014 ajoute quotaSEC partagé par base, autorisations150ms sans crédits/réservations futures ; adaptateur injecte db au client, stockage indisponible ferme les départs. SIGSTOP/SIGCONT avec expirationréelle et successeur refuse ancienwriter ; quota4processus testé à horloge contrôlée. Tests54 cinq scénarios×10répétitions=50/50 ; tests55 cinq contrôlesfence/horloge/quota/backoff. Finalverify416/23/0,syntaxe193/lint/contrats/build/smoke. Migration rollbackfixtures réindexées après premierfull5échecs. Aucun nouveaupaquet/live/baseutilisateurmigrée. Sauvegardeavantmigration014. Limites : seules connexions/schema connus et handlersscopés protégés ; fichiersvault/effetsdistants/clientsSECsansquotaDb/interbases/IP restent hors garantie, donc mono-instanceproductionrecommandé. Voir docs/SCHEDULER-FENCING-AND-QUOTA.md.


## Résolution conflits PR #34 — 2026-12-14

Intégration origin/main (54007fb) dans la branche courante, sans changer de branche. Quatre conflits résolus en conservant union des routes V8/settings/parametres, navigationgroupée accessible, traductions FR/EN et testsparamètres. Nouvelles clési18n pour navigationV8 ; usageslegacy missing remplacés par traductioncommune aprèslint26erreurs détectées. npmci puis verify:all final420tests/23suites/0échec,syntaxe194JS/lint/contrats/build/smoke. Pasdenouveautestbrowser ou live.


## Registre fournisseurs et coffre de clés — 2026-12-15

Branche `claude/busy-feynman-s2s2c5`. Baseline relevée avant travaux : verify:all 420/23/0. Livré :
migration 015 (provider_settings, provider_credentials, index unique actif), `src/security/secretBox.js`
(AES-256-GCM, HKDF, AAD fournisseur+ligne, empreinte HMAC), `src/ingestion/providerRegistry.js`
(10 fournisseurs, `last_verified_at: null`, tests réels bornés à statuts fixes), getters/setters des
sources dans `src/app.js`, clé FMP relue à chaque appel, garde Frankfurter dans `fetchMacro`, 5 routes
admin + OpenAPI (58 chemins validés Swagger Parser), section admin responsive FR/EN, SECURITY.md,
docs/PROVIDER-REGISTRY.md. Suite 56 (11 tests) ; tests de rollback réindexés pour 015. Revue sécurité
indépendante : aucune fuite, 5 défauts corrigés + tests. verify:all final 431/23/0, syntaxe 197 JS,
lint/contrats/build/smoke. Navigateur Chromium/axe : 4/4 (1440/390, clair/sombre), 0 erreur, 0
débordement, 0 violation — `docs/verification/providers-admin-browser.json`. Aucun appel API réel aux
fournisseurs (réseau sortant restreint) : classifications testées sur réponses simulées uniquement.


## Rôles et permissions — 2026-12-15

Livré : `src/security/roles.js` (8 scopes, 5 rôles, matrice dérivée), migration 016 (role, last_used_at,
clés admin:jobs existantes promues owner), anti-escalade/anti-verrouillage/changement de rôle dans
`auth.js`, routes `POST /api/v1/admin/api-keys/{id}/role` et `GET /api/v1/admin/permissions`, laboratoire
sous `research:run`, audit sous `read:audit`, UI admin (rôles, dernière utilisation, matrice, confirmations,
page « Ma session »). Suite 57 (5 tests), tests 12 ajustés (confirm instrumenté, message laboratoire),
rollbacks réindexés pour 016. Revue sécurité indépendante : pas d'escalade ni XSS, 5 défauts corrigés.
Le contrôle navigateur a trouvé un vrai bug (fieldset `hidden` annulé par `display:grid`), corrigé.
verify:all 436/23/0, syntaxe 199 JS, OpenAPI 60 chemins validés. Navigateur : rôles 4/4 et fournisseurs
4/4, 0 erreur, 0 débordement, 0 violation axe (`docs/verification/roles-admin-browser.json`).


## Onglet Dividendes — 2026-12-15

Livré : `src/engine/dividends.js` (calendrier point-in-time, rendement glissant recalculé avec calcul exposé,
consolidation par source puis entre sources, annulés/estimés exclus, double comptage signalé, fréquence
observée sur 24 mois réels, soutenabilité null), `GET /api/v1/dividends` et `/dividends/yields` (paramètres
stricts), page `/dividendes` à onglets accessibles, entrée de navigation. Ingestion Yahoo : devises en
sous-unité ignorées. Transversal : accent clair `#735720` (contraste puce 4,45 → ≥ 4,88), 4 paires composites
dans check:contracts (15), règle `[hidden]` globale. Revue quant indépendante : 4 défauts vérifiés faussant le
rendement + 7 points, corrigés et testés. Suites 58 (5), 09 et 12 étendues. verify:all 443/23/0 (dont 2 tests
du lot P4-10 en cours), OpenAPI 62. Navigateur sur fixtures `fixture:browser-check` : 4/4, 0 violation axe.


## P4-11 et P4-10 (partiel) — 2026-12-15

P4-11 : test SIGKILL réel (`tests/60-discovery-resume.test.js`) — reprise sans duplication ni réévaluation,
résultat identique au run ininterrompu, 3/3 répétitions. Une première version trop stricte (ended_at) a
été corrigée après diagnostic : transition d'élagage légitime, pas une relance. P4-10 : script à
travailleurs avec IC Clopper-Pearson/Wilson (tests 59), campagne 300 runs nuls configuration défaut :
5/300 = 1,67 % [0,54 % ; 3,85 %]. Configuration « matched » en cours. verify:all 444/23/0.

P4-10 terminé : configuration « matched » 9/300 = 3,00 % [1,38 % ; 5,62 %] (442 s). Les deux configurations
sont sous α = 0,10 nominal, non nulles ; aucun seuil modifié.


## Alertes de marché — 2026-12-15

Livré : migration 017 (alert_rules, alert_events, unicité règle/titre/observation), `src/engine/alerts.js`
(variation %, volume relatif, franchissement ; cours éligibles seulement ; observation > 4 jours ignorée ;
mention « aucune cause attribuée »), job `evaluate_alerts` (18 jobs), 7 routes `/api/v1/alerts/*` avec
propriété par clé, page `/alertes` FR/EN. Suite 61 (4 tests), tests 11/12/13 étendus, rollbacks réindexés
pour 017. verify:all 448/23/0, OpenAPI 68. Navigateur 4/4 sur cours fixtures. Revue indépendante en cours :
ses correctifs éventuels feront l'objet d'un commit séparé.

Revue des alertes : 5 défauts vérifiés corrigés (séance non clôturée, clés révoquées, arrondi flottant,
franchissement symétrique, audit/quota dédié) + test de régression. verify:all 449/0, navigateur 4/4.

Dette des tests de migration résolue : `tests/helpers/migrations.js` lit `migrations/` ; 7 suites utilisent
upFrom/downFrom. Preuve : migration 018 fictive ajoutée puis retirée, 42/42 sans modification. verify:all 449/0.


## Discord sous Stratégies — 2026-12-15

§5.1 : Discord retiré du groupe « Signaux », placé sous Stratégies (groupe Analyses, retrait visuel),
sous-navigation « Vue d’ensemble / Idées Discord » avec `aria-current` et fil d'Ariane sur /discord.
Navigateur 4/4 (`docs/verification/strategies-nav-browser.json`), verify:all 449/0.


## Alertes d'initiés — 2026-12-15

Migration 018 (CHECK élargi par reconstruction sans cascade), types `insider_filing` et `insider_cluster`
(SEC Form 4 locaux éligibles, groupement par date de dépôt, codes filtrables, 4/A signalé, langage neutre),
formulaire et affichage dédiés. Suite 61 : 7 tests (dont migration 018). verify:all 451/0, OpenAPI 68,
navigateur 4/4 avec déclarations fixtures. Les tests de migration n'ont pas eu à être modifiés.


## Validation stricte mesurée — 2026-12-15

Option `requireComputableChecks` (défaut false, empreintes inchangées) ; décision extraite en fonction pure
(tests 62). Mesure appariée : nul 9 → 8/300 (seule la graine 2233 change), signal 68 → 68/100 (mêmes graines).
Recommandation documentée (activer par défaut) ; décision laissée à l'utilisateur. verify:all 453/0.

Décision utilisateur : validation stricte activée par défaut (`requireComputableChecks: true`) ; script P4-10
avec `--historical` pour l'ancien comportement. verify:all 453/0. Campagne élargie lancée ensuite.


## Alertes élus, délais, dividendes et badge — 2026-12-15

Migration 019, types political_transaction / disclosure_delay / dividend_event, badge « Alertes (N) ».
Le contrôle navigateur a trouvé un défaut réel (badge non rafraîchi après « Évaluer maintenant »), corrigé.
Suite 61 : 8 tests. verify:all 454/0, OpenAPI 68, navigateur 4/4.


## Assistant de stratégie — 2026-12-15

Migration 020, `src/engine/assistant.js` (déterministe, sans LLM externe), 5 routes, page /assistant sous
Stratégies, exécution sur confirmation via proposeStrategy et research.run (expérience réellement exécutée en
test). Correctif transversal : liens sans classe stylés (contraste AA sombre). verify:all 456/0, OpenAPI 72,
navigateur : assistant, navigation stratégies, fournisseurs, rôles 4/4 chacun.


## Réorganisation Obsidian (déléguée, fusionnée) — 2026-12-15

Branche isolée fusionnée sans conflit : 00_Home (accueil + 8 cartes via upsertNote, liens vers fichiers
existants seulement), 11 modèles écrits une seule fois hors index (même schéma que le modèle historique
TEMPLATE--note-meridien.md, jamais réécrits), frontmatter standardisé, `npm run vault:audit` en lecture seule.
Vérification sur la base fusionnée : verify:all 460/0 ; vault généré réel : 131 notes, 0 lien cassé, 0 orpheline.


## Soutenabilité des dividendes — 2026-12-15

Taux de distribution point-in-time (4 trimestres consécutifs publiés, sources éligibles, BPA > 0), couverture,
signal « distribution > bénéfice », devise du BPA déclarée comme hypothèse. Suite 58 : 6 tests. Navigateur 4/4
(fixtures : 97,6 %). verify:all 461/0.


## Outils MCP dividendes et alertes — 2026-12-15

13 outils (list_dividend_events, get_dividend_yields, list_alert_events propriétaire seulement, même pour un
administrateur). Tests 07/14/15/61 mis à jour. verify:all 462/0.


## Données et intégrations + audit transversal du site — 2026-12-15

Page /donnees et GET /api/v1/data/quality (ventilation éligibles/démonstration/non vérifiées par jeu de données,
sources d'ingestion, fournisseurs pour les administrateurs). Audit navigateur de 24 routes × visiteur/admin ×
2 largeurs × 2 thèmes = 192 combinaisons : 0 erreur JS, 0 débordement, 0 violation axe. verify:all 464/0.

Campagne élargie P4-10 : strict = historique sur 1 000 nuls (23/1000) et 300 signal (215/300), aucune graine différente ;
documenté comme garde-fou sans effet mesurable, pas comme amélioration chiffrée.


## Signaux de marché complémentaires — 2026-12-15

52 semaines (classés par dépassement relatif), gaps, volume relatif, volatilité 20/60 sur cours éligibles ;
route /api/v1/movers/signals, section /movers, tests 67. verify:all 466/0, OpenAPI 73.


## P4-9 : évaluation parallèle (déterministe) et fusion P4-12 — 2026-12-15

P4-12 (délégué, fusionné, 475/0) : FDR/HAC/PSR/DSR/PBO/Φ/Pearson de research/ délèguent au noyau discovery/ ;
bugs corrigés : PBO du noyau (moitié des combinaisons seulement, 2/3 → 5/6 sur exemple manuel), Sharpe ≈ 1,5e15
sur série constante dans research/. Re-mesure P4-10 avec PBO corrigé lancée (mêmes graines).
P4-9 : `search.workers` (défaut 1) → pool worker_threads, concurrence bornée par échelon, écritures dans le fil
principal ; résultats strictement identiques au séquentiel (tests 68). Gain de vitesse non encore mesuré sur cœurs
libres. verify:all 477/0.


## Fin de session — 2026-12-15

- `4e0f521` research/ : `finiteValues` ne convertit plus null/undefined/''/booléens en 0 (P4-12, défaut 3). verify:all 478/0.
- `9b29fcd` Obsidian : tableaux de bord natifs Bases (9 blocs, syntaxe vérifiée sur help.obsidian.md, YAML PyYAML 9/9) ;
  rendement indiqué/forward écarté et documenté. verify:all 479/0.
- `c613f44` Alertes dividendes : défaut corrigé (deuxième ligne d'une même ex-date perdue comme doublon), concordance
  des sources, filtre `sources`, note de formulaire par type. Navigateur 4/4. verify:all 480/0.
- `b156d3b` Import Discord dans l'assistant (§5.8), migration 021. Navigateur 4/4, OpenAPI 74. verify:all 484/0.
- Re-mesure P4-10 après correction du PBO : 23/1000 = 2,30 % [1,46 ; 3,43], mêmes graines, PBO identique sur
  1 000/1 000 runs (≤ 3 finalistes : les deux énumérations coïncident).
- Signal après correction du PBO : 215/300 identique, mêmes graines (`d-signal-strict-pbofix-300.json`).
- P4-9 mesuré (fichier enregistré) : ×1,20 (2 workers), ×1,30 (3 workers), run complet, 4 cœurs, médiane de 3 ;
  une série antérieure non enregistrée donnait ×1,23 / ×1,43. Le premier passage du banc a
  révélé un non-déterminisme rare : `listExperiments` triait par horodatage (ms) puis identifiant haché. Corrigé par
  l'ordre d'insertion (rowid) ; test 68 qui échoue sur l'ancien code ; 9 runs identiques ; 100 graines P4-10 relancées
  identiques champ par champ.


## Intelligence open source — 2026-12-15/16

Registre git de 318 dépôts (`docs/oss/registry.json`, classifieur de licences testé) ; catalogue et décisions
(`docs/oss/CATALOGUE.md`, `decisions.json`). Intégrations : `b0ce9f7` (gitleaks/osv/semgrep : clé FMP dans
l'historique, GCM, ReDoS, i18n), `a766e30` (sessions révocables, multi-PC 7/7), `d9fb106` (Form 4 X0508),
`e3eb4ab` (métriques = quantstats à 1e-9 ; HRP vs PyPortfolioOpt), `3e5ddeb` (élus : titulaire, fourchette imprimée).
Trois agents d'inspection interrompus par la limite d'usage sans résultat ; inspections faites directement.

## Reality Engine — sources officielles réelles — 2026-12-16

Environnement cloud ouvert à `data-api.ecb.europa.eu`, `www.info-financiere.gouv.fr`, `data.sec.gov`,
`www.sec.gov` (approuvé par le propriétaire). `afda655` : taux de change BCE Data Portal en source primaire
(Frankfurter redirige désormais ; repli conservé), licence SEBC vérifiée, smoke réel 5 taux du 2026-12-15.
`76610c6` : information réglementée AMF Info-financière (migration 025, job `ingest_regulatory`, API, fiche
société), Licence Ouverte vérifiée, smoke réel 57 publications / 6 émetteurs. SEC : 403 sans contact
User-Agent réel (bloqué, en attente du propriétaire). Table de vérité et matrice fournisseurs :
`docs/FEATURE_TRUTH_TABLE.md`, `docs/DATA_PROVIDER_MATRIX.md`, index `docs/REALITY-ENGINE-INDEX.md`.

## Passage intégral en mode réel — 2026-12-17

`2ec7f2b` (séries macro BCE/Eurostat/OCDE, LEI/FIGI, GDELT, cours à clé, correctifs Frankfurter) et
`49edafb` (mode réel par défaut, amorçage sans démo, 10 ans de cours attestés, ESEF, corrections révélées
par les données réelles : collisions du coffre, course d'attestation, rendement 12 mois, croissance
déclarée, santé restaurée). Puis : collecte des cours par paquets parallèles, délai RSS dédié, rendement
12 mois et rendement bénéficiaire dérivé dans les stratégies. Vérifié sur base neuve via `npm start` :
première collecte automatique en ~4 min, 24 pages parcourues connecté sans erreur, stratégie proposée et
backtestée sur 765 séances réelles. Blocages externes : Stooq, GDELT et filings.xbrl.org coupés par le
réseau cloud ; site AMF en maintenance lors d'une relecture ; SEC sans contact ; clés à créer.

## Densification et décisions fondées sur la preuve — 2026-12-17

Univers coté à Paris (AMF + Yahoo, 520 sociétés), 1,2 M de séances réelles, dividendes de l'univers ;
validation walk-forward du modèle (48 809 prévisions rejouées, ruptures non ajustées exclues) qui calibre les
intervalles des prévisions (amélioration hors échantillon sur tous les indicateurs) ; prévisions quotidiennes ;
stratégies sur l'univers filtré par la qualité des données ; garde-fou contre les rendements exceptionnels ;
variables de marché 18× plus rapides (cache Intl). Prévisions réelles résolues : aucune encore (la première
échéance à 3 mois tombe en mars 2027) — la calibration directionnelle reste donc neutre.
