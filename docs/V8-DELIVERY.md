# Livraison V8 — plateforme intégrée et limites explicites

Date : 14 décembre 2026 · branche `arena/788c7e0e-meridian-project`.

**Conclusion : l’intégration logicielle ci-dessous est livrée et vérifiée, mais
l’ensemble des ambitions V7/V8 n’est pas achevé.** Les imports humains et classements
locaux ne sont pas présentés comme équivalents à une collecte politique US autonome
ou à un screener de tout le marché. Les pages ne certifient pas les données live.

## 1. Changements effectivement réalisés

### Parcours utilisateur

- Navigation supérieure regroupée, tous les parcours existants conservés.
- `/insider` et `/insider/:ticker` : déclarations corporate/dirigeants SEC, filtres,
  pagination et source, dates opération/dépôt/collecte distinctes.
- `/politique` et `/politique/person/:person_id` : catalogue HATVP et imports US
  revus, recherche paginée, pays/nature/symbole, provenance et fourchettes de montant.
- `/movers` : hausses, baisses et volumes calculés sur les cours locaux non fictifs,
  dates et couverture explicites, absence de cours ≠ rendement nul.
- `/cross-ref` et `/cross-ref/:ticker` : chronologie insider/politique/news sans
  score prédictif, accès depuis les fiches sociétés et le tableau de bord.
- `/recherche` : interface du laboratoire quantitatif existant, hypothèse, lancement
  borné, registre et inspection des résultats, administrateur exclusivement.
- Correction du splash qui bloquait les clics, contraste des boutons et accès
  clavier aux tableaux horizontaux. Pas de menu de navigation à défilement latéral.

### Chemins techniques

- `migrations/008_insider_transactions.*.sql` , `009_political_disclosures.*.sql` et `010_ingestion_checkpoints.*.sql`.
- `src/ingestion/insider.js`, `political.js`, `live.js`, `connectors.js`.
- `src/engine/movers.js`, `crossref.js` ; ni le scoring ni les prévisions n’utilisent
  ces co-occurrences comme preuve prédictive.
- `src/server.js`, `src/web/appClient.js`, `appHtml.js`, `src/mcp/tools.js`,
  `src/scheduler/scheduler.js`, configuration dans `src/config.js` et `.env.example`.
- Transport SEC avec budget global annulable, lecture bornée, contacts/cache isolés
  et rotation persistante SQLite des titres après interruption (`secClient.js`,
  `checkpoints.js`, suites 43–44).
- Ingestion SEC quotidienne ; catalogue HATVP hebdomadaire opt-in ; import US
  admin atomique, CSRF/audit et vérification humaine obligatoire.
- HATVP sorti du catalogue ⇒ lecture publique désactivée, historique non détruit.
- 10 outils MCP au total, 17 jobs. Pas de nouvelle dépendance runtime.

Le socle préexistant (stratégies, Discord autorisé, dividendes, rapports, journal,
Obsidian, moteur quantitatif, permissions) a été conservé et testé en régression,
pas annoncé comme réécrit ou nouvellement connecté.

## 2. Tests et vérifications exécutés

### Chaîne complète

`npm run verify:all` réussi après les corrections :

```
Vérification de syntaxe OK : 172 fichiers JS
# tests 356
# suites 23
# pass 356
# fail 0
Build OK
Smoke E2E OK
```

ESLint et contrats/budgets également réussis. Tests `38` à `44` pour les nouvelles
fonctionnalités, et régressions migration, API, scheduler, MCP, scopes, SPA et smoke
adaptées. Aucun seuil statistique ou invariant HUMAN abaissé pour réussir la suite.

### Navigateur et API

- Chromium avec Playwright et axe-core : 20 combinaisons (5 nouvelles pages,
  clair/sombre, 1440/390 px), zéro erreur JavaScript, zéro débordement global,
  zéro violation axe détectée sur les états examinés.
- Entrée/Échap des menus, formulaires de recherche et accès laboratoire après
  connexion administrateur testés. Capture mobile politique inspectée.
- Rapport : `docs/verification/v8-browser.json`. Script : `npm run check:browser`
  avec outils optionnels installés hors dépendances runtime.
- Swagger Parser : OpenAPI 3.1, **50 chemins validés** ; descriptions YAML ambiguës
  corrigées. `git diff --check` propre lors de la revue.

Ces résultats ne certifient ni la justesse financière de dépôts réels, ni une
conformité WCAG exhaustive ou une aptitude juridique/financière à la production.

## 3. Fonctionnalités incomplètes ou non vérifiées

| Fonction | État restant |
|---|---|
| Collecte réelle SEC/HATVP | Réseau live non validé sur instance autorisée dans cette session |
| Initiés FR/UE (AMF notamment) | Non implémentés |
| SEC historique/amendements | Cinq dépôts récents par titre ; pas de consolidation 4/A ni heure exacte d’acceptation |
| Politique US autonome | Pas de scraper PDF/OCR House/Senate ; import humain uniquement |
| HATVP patrimoine détaillé | XML et actifs non extraits, aucun ticker inféré |
| Palmarès exhaustif du marché | Non livré ; movers limité aux cours SQLite non fictifs |
| Vérification multi-sources indépendante | Non livrée ; chronologie descriptive seulement |
| Alertes et scoring prédictif croisé | Non livrés ; nécessitent données point-in-time et validation indépendante |
| Accessibilité complète | Pas de lecteur d’écran humain ni Safari/Firefox, principaux audits sur états vides |
| Assurance production | Pas de pentest externe, étude de charge réelle ou validation juridique |

Le laboratoire et les propositions de stratégie restent des outils de recherche,
pas un conseiller financier autonome certifié. Le registre expérimental de preuves
n’a pas été transformé en certificateur d’authenticité.

## 4. Autonomie : ce qui tourne seul / ce qui exige un humain

**Automatique si configuré et application active :** ingestion SEC à 06:30,
catalogue HATVP lundi 06:40 (fuseau configuré), circuit breakers, jobs existants et
persistance idempotente. Les movers et croisements sont des lectures calculées,
sans nouvel appel réseau à l’ouverture de leur page.

**Intervention humaine :** contact SEC réel, activation HATVP, revue de rétention,
acquisition et lecture licite des documents US, vérification des lignes/tickers,
import administrateur, contrôle des sources et interprétation. Aucun ordre de bourse
n’est émis et aucune stratégie de recherche n’est automatiquement promue.

## 5. Accès, services et configurations nécessaires

- Node.js ≥22.16, installation `npm ci`, lancement selon README/RUNBOOK.
- `ENABLE_LIVE_FETCH=true` et `SEC_CONTACT_EMAIL` réel pour EDGAR.
- `ENABLE_POLITICAL_FETCH=true` en plus pour HATVP ; faux par défaut.
- Session/clé `admin:jobs` pour import US et laboratoire, anti-CSRF inclus.
- Sources de cours existantes ou import de données autorisé pour peupler les movers.
- Aucun abonnement payant, aucune clé réelle ajoutée au dépôt et aucune condition
  eFD acceptée pour l’utilisateur. Les restrictions de réutilisation restent à vérifier.

L’aperçu port 3080 est une instance isolée de démonstration, sans collecte live ni
scheduler, données temporaires hors dépôt. Il ne prouve pas une connexion financière.

## 6. Décisions prises par défaut

- Réutiliser le socle Node/SQLite et le design, pas réécrire pour afficher de l’activité.
- HATVP = documents d’intérêts/patrimoine, pas opérations ; opt-in nominatif.
- US = import humain explicite tant que fiabilité d’extraction et droits non établis.
- Movers locaux plutôt qu’un scraper global fragile ou une API payante cachée.
- Co-occurrences sans causalité, pas d’agrégation des dérivés/co-déclarants, montants
  inconnus null et fourchettes conservées.
- Outils navigateur et OpenAPI temporaires, zéro dépendance runtime additionnelle.

Ces choix techniques sont documentés, sans prétendre satisfaire les parties du
plan initial qu’ils remplacent seulement partiellement.

## 7. Risques connus et dette assumée

Données tardives, corrigées ou anciennes ; bases non bitemporelles ; identité des
instruments et sources pas certifiée ; couverture locale ; devises et opérations
sur titres non normalisées pour tous les usages ; limites des sources et du XML.
Rétention des documents retirés et droits d’usage à décider avant exploitation réelle.

Les contrôles réseau réels et revues externes ne sont pas simulés dans le bilan.
Travaux ouverts sans ambiguïté : `TASK_BACKLOG.md`, `NEXT_ACTIONS.md`,
`TECH_DEBT.md`, `IMPROVEMENT_ROADMAP.md`. Contrats détaillés : `docs/INSIDER.md`,
`docs/POLITICAL-DISCLOSURES.md`, `docs/MARKET-MOVERS.md`, `docs/CROSS-REFERENCING.md`.


## Métadonnées SEC — 2026-12-14

Complément livré : migration 011 et métadonnées temporelles des transactions SEC. Dernière chaîne complète : 360 tests verts, syntaxe 174 JS, lint/contrats/build/smoke réussis. Aucun nouveau contrôle UI ou réseau réel. Voir docs/SEC-METADATA.md ; le registre autonome par accession reste non implémenté.


## Registre SEC — 2026-12-14

Registre indépendant des observations SEC livré (012, sept tests 46), avec traçabilité des dépôts sans ligne exploitable, échecs et budgets. Sauvegarde atomique avec transactions, pas de journal avant réseau. Vérification finale : 367 tests / 0 échec, syntaxe 176 JS, lint/contrats/build/smoke réussis. Aucun nouveau contrôle UI ou réseau live. Détails docs/SEC-OBSERVATIONS.md.


## Diagnostic SEC — 2026-12-14

Diagnostic SEC par API admin livré (secDiagnostics.js, suite 47), avec filtres et compteurs strictement bornés. Vérification finale : 371 tests verts, syntaxe 178 JS/lint/contrats/build/smoke réussis ; OpenAPI 51 chemins validés. Pas de changement graphique ni de nouveau contrôle navigateur. Voir docs/SEC-DIAGNOSTICS.md.


## Provenance des croisements — 2026-12-14

Correction des croisements livrée : séparation récupération/stockage, métadonnées SEC conservées, filtres de provenance avant LIMIT et limite interne stricte. Dernier verify:all 374/0 ; navigateur ciblé 4/4. Rapport docs/CROSSREF-PROVENANCE.md. Aucune collecte live ou utilisation backtest revendiquée.


## Fiabilité movers — 2026-12-14

Renforcement movers livré : provenance, finitude, attestations séparées et contraste des liens. Dernier verify:all 377/0, Chromium ciblé 4/4. Documentation docs/MOVERS-RELIABILITY.md. Pas de source globale, validation live ou ajustement corporate actions ajouté.


## Interface diagnostic SEC — 2026-12-14

Panneau graphique du diagnostic SEC maintenant livré dans /admin, avec navigation par fenêtres et limites visibles. verify:all 377/0 et navigateur rempli 4/4 ; pas de nouvelle collecte, route ou migration. Rapport docs/SEC-DIAGNOSTICS-UI.md.


## Politique commune de provenance — 2026-12-14

Complément livré : politique commune de provenance des sources, avant LIMIT et sélection de date. Dernier verify:all382/0, syntaxe180. Aucun contrôle live ou navigateur nouveau. docs/READINESS.md résume le statut actuel sans prétendre clôturer les ambitions restantes.


## File SEC durable — 2026-12-14

File SEC durable avant archives/XML livrée (013), reprise SIGKILL testée, acquittement financier/observations atomique. Dernier verify:all389/0,syntaxe182. Revue humaine/outillage/rétention et multi-processus restent ouverts. Aucun nouveau contrôle graphique ou collecte réelle.


## Revue administrative de file SEC — 2026-12-14

File SEC maintenant consultable et réarmable après revue adminexplicite, CAS et auditstrict. Final395tests/0échec,syntaxe184,OpenAPI53 ; navigateurciblé4/4. Aucunenouvellemigration,collecteréelleoupurge. Rapport docs/SEC-QUEUE-REVIEW.md.


## Diagnostic de rétention — 2026-12-14

Diagnostic read-only de rétention/capacité livré par CLI, cinq tests51, sans mutation/migration ni politique automatique. Dernierverify400/0,syntaxe187. Documentation docs/RETENTION-DIAGNOSTIC.md ; les conditions de clôture réelles restent dans docs/READINESS.md.


## Respect des baux à la reprise — 2026-12-14

Reprise scheduler sécurisée : recoverInterruptedJobs décide sous BEGIN IMMEDIATE et ne retire plus un bail futur ou illisible ; deferred_count rend les refus visibles. Un bail absent/expiré permet le classement recovered, avec rollback sur erreur. Trois tests52 (dont deux connexions SQLite, pas deux processus OS) et fixture06 corrigée vers expiration réelle. Dernier verify:all403tests/23suites/0échec,syntaxe188/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Pas de garantie multi-worker/exactly-once : fencing, horloge et effets externes restent ouverts ; déploiement mono-instance recommandé. Après crash avec bail futur, prévoir une nouvelle reprise après expiration si scheduler désactivé. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md.


## Cycle de verrou scheduler — 2026-12-14

Acquisition alignée sur reprise : expiration illisible bloquée, pas assimilée à un abandon. Échec INSERT initial job_runs : libération du bail de notre owner et aucun handler démarré. tests53 ajoute trois tests (invalidité/expiration, registre refusé puis relance réussie, ancien owner ne supprime pas successeur). verify:all406tests/23suites/0échec,syntaxe189/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md complété. Crash entre acquisition et registre ou base indisponible peuvent laisser un bail jusqu’à expiration ; fencing/multi-processus non certifiés, mono-instance recommandé.


## Vérification entre processus OS — 2026-12-14

Preuve OS multiprocessus scheduler livrée :3tests+10répétitions, SIGKILL réel et expiration simulée, portée exactementdocumentée. Pas de garantieexactly-once/multi-workeruniverselle. Dernierverify409/0,syntaxe190 ; rapport docs/SCHEDULER-PROCESS-VERIFICATION.md.


## Fencing SQLite et quota partagé SEC — 2026-12-14

Livrés : writeFence.js (AsyncLocalStorage+triggersTEMP sur mutations des tables main existantes hors job_locks), contrôle owner/génération/expiration/validité monotone. Scheduler renouvelle dès exécution et backoff, ne ressuscite pas bail expiré, refuse retries/succès après perte ; libération conditionnée génération. Migration014 ajoute quotaSEC partagé par base, autorisations150ms sans crédits/réservations futures ; adaptateur injecte db au client, stockage indisponible ferme les départs. SIGSTOP/SIGCONT avec expirationréelle et successeur refuse ancienwriter ; quota4processus testé à horloge contrôlée. Tests54 cinq scénarios×10répétitions=50/50 ; tests55 cinq contrôlesfence/horloge/quota/backoff. Finalverify416/23/0,syntaxe193/lint/contrats/build/smoke. Migration rollbackfixtures réindexées après premierfull5échecs. Aucun nouveaupaquet/live/baseutilisateurmigrée. Sauvegardeavantmigration014. Limites : seules connexions/schema connus et handlersscopés protégés ; fichiersvault/effetsdistants/clientsSECsansquotaDb/interbases/IP restent hors garantie, donc mono-instanceproductionrecommandé. Voir docs/SCHEDULER-FENCING-AND-QUOTA.md.
