# Reprise précise

## AEGIS — 2026-12-22 (branche `claude/busy-feynman-s2s2c5`)

Livré : identité, terminal refait, centre de commande, décisions, risque, portefeuille simulé, registre de modèles, étude.
Synthèse et feuille de route : `docs/AEGIS-AUDIT-ET-FEUILLE-DE-ROUTE.md`. Décisions : ADR-020 et ADR-021.

1. Démarrer une fois le serveur : la migration 037 s'applique à la base locale. Faire `npm run db:backup` avant.
2. Lancer `npm run research:validate`, puis « Recalculer » dans Décisions, ou attendre les tâches du soir.
3. Dix stratégies de prix testées, dix rejetées (ADR-022). La suite utile est la donnée : titres radiés, fondamentaux datés.
4. Pas encore d'outils MCP ni de commandes CLI pour les décisions, le risque et la simulation : API HTTP seulement.


## Mise à jour du 2026-12-21 (branche `claude/busy-feynman-s2s2c5`)

Livré et vérifié (`npm run verify:all` vert) : export CSV/Excel de tous les tableaux ; rapport TD-001
(`docs/DIRECTION-REPORT-2026-12-21.md`) et retrait des appels acheter/vendre (ADR-019) ; moniteurs de sortie de
bande P10–P90, de publication AMF et de santé des jobs ; sauvegardes testées en restauration avec rétention ;
calendrier des séances (TD-018) ; registre public `/registre` ; balayage de backtests contre buy-and-hold et 1/N
(TD-008) ; attestation des clôtures de consensus (TD-002) ; CLI `meridien` ; client SPA en fragments ; serveur HTTP découpé en modules de routes (`src/routes/`, `src/http/`) ; audit de biais.

Actions qui demandent une décision ou un accès humain :

1. **Barres fantômes** : `npm run db:purge-holiday-bars` (simulation) puis `-- --apply`, service arrêté, pour retirer
   les 444 barres du 2019-12-25 de la base locale (sauvegarde vérifiée automatique avant suppression).
2. **Seconde source de cours** : Stooq répond désormais par une page anti-robot ; configurer une clé (Tiingo,
   EODHD, FMP…) et `QUOTE_FETCH_MODE=consensus` pour obtenir des clôtures recoupées et attestées.
3. **Jobs en échec dans la base locale** : `meridien status` signale forecast_run, healthcheck, weekly_report,
   ingest_* en échec ou dégradés à leur dernière exécution ; créer une règle d'alerte « Santé des jobs ».
4. **Piste de recherche** (rapport TD-001 §2.3) : momentum transversal à 90 jours (IC +0,044) à tester en
   pré-enregistrement sur un univers point-in-time, sans réactivation en production avant validation.


Date : 2026-12-14 · branche `arena/788c7e0e-meridian-project`.

## Dernier état connu

**Point d’entrée courant : `docs/READINESS.md`.** La rétention et la coordination de la file durable,
les sources live et les périmètres internationaux manquants restent ouverts.


Code intégré, sans commit/push nécessaire : navigation, initiés SEC, politique
(catalogue HATVP/import US), mouvements locaux, croisements, laboratoire administrateur.
`npm run verify:all` : 416 tests / 0 échec, build et smoke réussis. Contrôle
Chromium/axe : 20 combinaisons réussies. OpenAPI : 53 chemins validés.
État détaillé dans `IMPLEMENTATION_STATUS.md` et `docs/V8-DELIVERY.md`.

Aperçu historique (fraîcheur à vérifier avant usage) : port 3080, données de démonstration isolées sous
`/tmp/meridien-v8-review2`, réseau live et scheduler désactivés. Aucun jeu nominatif
politique ou financier réel n’a été collecté pour l’aperçu. Les répertoires /tmp et
les outils navigateur optionnels ne sont pas une livraison persistante.

## Travaux restant réellement nécessaires

1. Valider SEC sur une instance autorisée : vrai `SEC_CONTACT_EMAIL`, réponses,
   couverture et erreurs ; aucun accès live certifié ici. Compléter historique,
   heure d’acceptation et amendements. Budget global, lecture bornée, isolation
   et rotation persistante SQLite sont implémentés et testés (suites 43–44).
2. Décider explicitement l’activation HATVP et la rétention, puis contrôler le
   catalogue complet. Le collecteur ne traite que les métadonnées publiées.
3. Pour US politique, vérifier les droits d’accès/réutilisation avant tout projet
   de scraping PDF/OCR. Ne pas accepter d’accord eFD au nom de l’utilisateur.
   L’import admin humain fonctionne mais ne remplace pas une collecte autonome.
4. Étendre les initiés FR/UE avec sources officielles (AMF notamment), sans inférer
   les tickers à partir des seuls noms. Périmètre non implémenté actuellement.
5. Si un palmarès de tout le marché est nécessaire, définir un univers et une source
   autorisée ; `/movers` ne classe que les séries SQLite non fictives.
6. Avant scoring/alertes croisés : registre point-in-time, indépendance des sources,
   consolidation des amendements et validation prédictive indépendante.
7. Audit humain lecteur d’écran et cas remplis réels, Firefox/Safari, tests de charge
   et revue sécurité externe ; axe/Chromium ne les remplacent pas.

## Consignes permanentes

Lire `AGENTS.md`, ne pas abaisser les garde-fous pour faire passer un test.
Aucun prix, ticker, montant exact, déclaration ou résultat ne doit être inventé.
Ne pas présenter le patrimoine HATVP comme une transaction. Budget 0 $, local,
US + FR/UE, qualité avant vitesse, design existant conservé. Les décisions
utilisateur sont déjà enregistrées ; pas besoin de refaire l’interview.
Après modification : `npm run verify:all`, puis contrôle navigateur si UI concernée.


## Continuation SEC — 2026-12-14

Le budget/transport SEC est traité ; détails dans `docs/SEC-RESILIENCE.md`. Prochaine tâche de développement possible sans accès externe : registre des métadonnées de dépôt/acceptation avec migration additive et tests, sans inférer de relations d’amendement. Les autres limites listées restent ouvertes.


## Reprise persistante SEC — 2026-12-14

Le curseur de priorité n’est plus volatil : 010 et tests 44 sont livrés (356 tests verts). Prochaines actions : métadonnées d’acceptation/dépôt et registre par accession, sans inférer de relation 4/A ; validation réseau SEC autorisée ; les limites internationales restent ouvertes. Un arrêt brutal avant écriture peut encore entraîner des relectures, pas un saut de dépôts.


## Métadonnées SEC — 2026-12-14

Dernière chaîne complète : 416 tests / 0 échec, syntaxe 174 JS, lint/contrats/build/smoke réussis. Métadonnées d’acceptation/type/récupération livrées sur les transactions (011). Prochaine étape indépendante : registre par accession, y compris formulaires sans ligne exploitable et historique des erreurs/corrections. Ne pas déduire une disponibilité publique de accepted_at ni des relations 4/A. Le temps d’acceptation live reste à valider avec contact autorisé.


## Registre SEC — 2026-12-14

Registre indépendant désormais livré (012, sept tests 46), y compris formulaires sans ligne exploitable et échecs identifiables. Dernière vérification complète : 367 tests, 0 échec, syntaxe 176 JS/lint/contrats/build/smoke réussis. Prochain travail de fiabilité : journal durable avant requêtes et reprise après crash, politique de rétention et capacité. Ensuite historique SEC et amendements selon règles explicites. Les validations live autorisées et autres périmètres V8 restent ouverts. Lire docs/SEC-OBSERVATIONS.md avant de prétendre qu’un registre d’observations garantit une couverture.


## Diagnostic SEC — 2026-12-14

État le plus récent : 416 tests / 0 échec, syntaxe 178 JS/lint/contrats/build/smoke réussis, OpenAPI 51 chemins validés. API de diagnostic admin livrée avec navigation bornée et avertissements (docs/SEC-DIAGNOSTICS.md). Aucun panneau graphique ajouté. La reprise après crash avant sauvegarde du lot reste la prochaine dette d’ingestion ; ne pas confondre diagnostic disponible et journal durable pré-requête. Rétention/capacité, live autorisé, historique SEC, consolidation 4/A et autres périmètres V8 restent ouverts.


## Provenance des croisements — 2026-12-14

Dernier état : 374 tests / zéro échec, syntaxe 178 JS/lint/contrats/build/smoke. Métadonnées temporelles croisées et troncature corrigées, preuves navigateur ciblées 4/4 dans docs/verification/crossref-dates-browser.json. Les futures améliorations ne doivent pas réutiliser stored_at comme récupération. Reste notamment journal pré-requête, rétention, historique complet, validation live et registre point-in-time. Aperçu de cette tranche sur 3082, isolé sous /tmp/meridien-crossref-review avec fixtures explicites et sans réseau/scheduler ; ne pas le confondre avec données réelles.


## Fiabilité movers — 2026-12-14

Dernière vérification complète : 416 tests / 0 échec, syntaxe 178 JS/lint/contrats/build/smoke. Movers robustesse/provenance et liens de tableau corrigés, preuve navigateur 4/4. Les priorités non livrées restent journal SEC pré-requête, rétention, historique, validation live et extensions FR/UE. Pour movers : source/univers autorisés, corporate actions/fraîcheur et performance grand univers. Aperçu 3083 isolé sous /tmp/meridien-movers-review, prix synthétiques explicitement fixtures, aucun réseau/scheduler ; pas une source de données financières réelles.


## Interface diagnostic SEC — 2026-12-14

Panneau SEC /admin livré, documentation docs/SEC-DIAGNOSTICS-UI.md. Dernier verify:all 377/0 (23 suites), syntaxe178/lint/contrats/build/smoke ; Chromium/axe admin rempli 4/4, workflows pagination/fenêtres/erreur/reprise/échappement. Prochaine dette principale : journal durable avant requêtes et rétention/capacité, puis historique/validation live/consolidation explicite. Aperçu de cette tranche sur 3084, 5001 observations synthétiques isolées sous /tmp/meridien-sec-ui-review, live/scheduler désactivés. Une clé locale de test est requise pour /admin ; ne pas la publier ni l’inclure dans le dépôt.


## Politique commune de provenance — 2026-12-14

Dernier résultat : 382 tests/23 suites/0 échec, syntaxe180/lint/contrats/build/smoke. Politique source JS/SQLite unifiée et vérifiée. La présence d’une source sans marqueur ne certifie rien ; aucune collecte live déclenchée. docs/READINESS.md est maintenant le point d’entrée de l’état courant et des conditions restantes. Reprise durable avant requête et politique de rétention restent les prochains chantiers internes.


## File SEC durable — 2026-12-14

Dernier état :389tests/23suites/0échec,syntaxe182/lint/contrats/build/smoke. File durable pré-XML et reprise après SIGKILL livrées (013,docs/SEC-DURABLE-QUEUE.md). Prochains chantiers : diagnostic/commande admin de revue needs_review sans purge, politique de rétention/capacité, puis historique/validation live. Anciennes mentions de journal pré-requête absent décrivent les versions précédentes ; la garantie actuelle commence au commit après découverte, avant archives/XML. Pas de lease multi-processus.


## Revue administrative de file SEC — 2026-12-14

Dernierétat395tests/23suites/0échec,syntaxe184/lint/contrats/build/smoke,OpenAPI53. Revue admin file durable désormais livrée (docs/SEC-QUEUE-REVIEW.md), avec preuve navigateur4/4. Ne plus la lister comme absente. Priorité interne restante : politique de rétention/capacité sans purge implicite, puis coordination multi-processus. Aperçu3085 isolé sous /tmp/meridien-sec-queue-admin-review, fixtures seulement, sources et scheduler désactivés ; aucune revue sur données utilisateur réelles.


## Diagnostic de rétention — 2026-12-14

Dernierétat400tests/23suites/0échec,syntaxe187/lint/contrats/build/smoke. Diagnostic de rétention read-only livré : docs/RETENTION-DIAGNOSTIC.md. Ne pas le confondre avec politique adoptée ou purge. Prochaines actions : valider durées/finalités/licences et protocole sauvegarde/simulation avant effacement ; coordination multi-processus, historique et validation live restent ouverts. L’outil exige un chemin de base existante explicite, aucun diagnostic utilisateur actif exécuté ici.


## Respect des baux à la reprise — 2026-12-14

Reprise scheduler sécurisée : recoverInterruptedJobs décide sous BEGIN IMMEDIATE et ne retire plus un bail futur ou illisible ; deferred_count rend les refus visibles. Un bail absent/expiré permet le classement recovered, avec rollback sur erreur. Trois tests52 (dont deux connexions SQLite, pas deux processus OS) et fixture06 corrigée vers expiration réelle. Dernier verify:all403tests/23suites/0échec,syntaxe188/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Pas de garantie multi-worker/exactly-once : fencing, horloge et effets externes restent ouverts ; déploiement mono-instance recommandé. Après crash avec bail futur, prévoir une nouvelle reprise après expiration si scheduler désactivé. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md.


## Cycle de verrou scheduler — 2026-12-14

Acquisition alignée sur reprise : expiration illisible bloquée, pas assimilée à un abandon. Échec INSERT initial job_runs : libération du bail de notre owner et aucun handler démarré. tests53 ajoute trois tests (invalidité/expiration, registre refusé puis relance réussie, ancien owner ne supprime pas successeur). verify:all406tests/23suites/0échec,syntaxe189/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md complété. Crash entre acquisition et registre ou base indisponible peuvent laisser un bail jusqu’à expiration ; fencing/multi-processus non certifiés, mono-instance recommandé.


## Vérification entre processus OS — 2026-12-14

Dernierétat409tests/23suites/0échec,syntaxe190/lint/contrats/build/smoke. Tests OS multiprocessus maintenant livrés (tests54,3/3 et10répétitions), ne plus les décrire comme entièrement absents. docs/SCHEDULER-PROCESS-VERIFICATION.md détaille portée/limites. Avant multi-worker supporté : génération/fencing à chaque mutation, idempotence effets externes/vault, pauses/horloge/quotas partagés. Mono-instance reste recommandé. Les étapes externes/live et autres manques de docs/READINESS.md ne sont pas résolus par ces tests.


## Fencing SQLite et quota partagé SEC — 2026-12-14

Livrés : writeFence.js (AsyncLocalStorage+triggersTEMP sur mutations des tables main existantes hors job_locks), contrôle owner/génération/expiration/validité monotone. Scheduler renouvelle dès exécution et backoff, ne ressuscite pas bail expiré, refuse retries/succès après perte ; libération conditionnée génération. Migration014 ajoute quotaSEC partagé par base, autorisations150ms sans crédits/réservations futures ; adaptateur injecte db au client, stockage indisponible ferme les départs. SIGSTOP/SIGCONT avec expirationréelle et successeur refuse ancienwriter ; quota4processus testé à horloge contrôlée. Tests54 cinq scénarios×10répétitions=50/50 ; tests55 cinq contrôlesfence/horloge/quota/backoff. Finalverify416/23/0,syntaxe193/lint/contrats/build/smoke. Migration rollbackfixtures réindexées après premierfull5échecs. Aucun nouveaupaquet/live/baseutilisateurmigrée. Sauvegardeavantmigration014. Limites : seules connexions/schema connus et handlersscopés protégés ; fichiersvault/effetsdistants/clientsSECsansquotaDb/interbases/IP restent hors garantie, donc mono-instanceproductionrecommandé. Voir docs/SCHEDULER-FENCING-AND-QUOTA.md.


## Résolution conflits PR #34 — 2026-12-14

Intégration origin/main (54007fb) dans la branche courante, sans changer de branche. Quatre conflits résolus en conservant union des routes V8/settings/parametres, navigationgroupée accessible, traductions FR/EN et testsparamètres. Nouvelles clési18n pour navigationV8 ; usageslegacy missing remplacés par traductioncommune aprèslint26erreurs détectées. npmci puis verify:all final420tests/23suites/0échec,syntaxe194JS/lint/contrats/build/smoke. Pasdenouveautestbrowser ou live.


## Registre fournisseurs — 2026-12-15

Lot livré (voir docs/PROVIDER-REGISTRY.md). Pour l'exploiter : définir `PROVIDER_SECRETS_KEY`
(32 octets aléatoires), saisir les clés dans /admin, tester avec `ENABLE_LIVE_FETCH=true`.
Suite immédiate : rôles et matrice de permissions (§5.9), en cours sur la même branche.
Ensuite : adaptateurs d'ingestion réels pour les fournisseurs « registre seul » après test réel réussi.


## Rôles — 2026-12-15

Lot livré (docs/PERMISSIONS.md). Après déploiement de 016 : ré-attribuer `admin` aux clés d'automatisation
promues `owner`. Lot suivant en cours : onglet Dividendes (moteur `src/engine/dividends.js` et tests 58
préparés hors commit dans le répertoire de travail de la session).


## Dividendes — 2026-12-15

Livré (docs/DIVIDENDS.md). En cours : P4-10, campagne de 300 runs nuls × 2 configurations
(`npm run benchmark:null-fpr`), résultats attendus dans docs/experiments/.


## P4-10 / P4-11 — 2026-12-15

Mesurés et testés (docs/experiments/P4-10-null-fpr.md, tests 60). Prochaines pistes sans accès externe :
P4-12 (consolidation research/ ↔ discovery/), alertes Market Movers (§5.5), Discord sous Stratégies (§5.1).
Avec accès externe : validation réelle des fournisseurs (clés), SEC avec contact réel, AMF/Info-financière.


## Reprise — fin de session 2026-12-15 (branche `claude/busy-feynman-s2s2c5`)

État : arbre propre hors fichiers de mesure en cours ; `npm run verify:all` 485 tests / 0 échec au dernier commit
de code ; OpenAPI 75 chemins ; migrations jusqu'à 021. Rapport de session : `docs/op/REPORT-2026-12-15.md`.

Faisable sans accès externe, par ordre de valeur :
1. P4-9 : gain mesuré (×1,20 / ×1,30) ; suite : paralléliser la validation indépendante, criblage par lots,
   mesure au-delà de 3 workers sur une machine plus large (`--out=…`, forme avec « = »).
2. Permissions par ressource (stratégie, portefeuille).
3. P4-12 restant : fusion du walk-forward seulement si une mesure la justifie.

Exige une décision ou un accès :
- Clés fournisseurs réelles + `ENABLE_LIVE_FETCH=true` pour tester Alpha Vantage / Finnhub / Twelve Data / FMP.
- `SEC_CONTACT_EMAIL` réel ; AMF / Info-financière (hôtes non autorisés dans cette session).
- Comptes nominatifs (mot de passe, MFA) ; notifications hors application (canal externe) ; narration LLM de l'assistant (egress).
- Rendu des tableaux Bases dans Obsidian (application absente ici).


## Reprise — intelligence open source (2026-12-16)

1. **Propriétaire** : révoquer la clé FMP présente dans l'historique (commit `388d84b`) ; décider d'une réécriture
   d'historique (destructive) ou non.
2. Ajouter fast-check en devDependency et des tests par propriétés (justification dans `DEPENDENCIES.md`).
3. ADR sur des définitions uniques de Sharpe/Sortino entre découverte, backtest et simulation.
4. Couche fournisseurs : modèles normalisés validés à la frontière (patron OpenBB) et confiance par méthode
   d'extraction (patron market-trackers).
5. Rafraîchir le registre avant toute intégration : `npm run oss:registry`, puis `node scripts/oss-catalogue-doc.js`.


## Reprise — audit global OPERATION OVERDRIVE (2026-12-21)

Réalisé : audit statique outillé reproductible (`npm run audit:static`), revue
XSS/injection complète, CI épinglée SHA + dependabot, catalogue `public-apis`
exploité (`docs/API-CATALOGUE.md`), démarrage réel et redémarrage vérifiés,
rapport `docs/AUDIT-2026-12-21.md`, notes vault ajoutées.

Reste, par ordre de valeur :

1. **Premier live réel** sur poste avec egress : `npm run ops:check` + observateur
   `/health` — confirmer que les 31 fournisseurs remontent réellement (aucun
   appel réseau possible depuis l'environnement d'audit).
2. Propriétaire : révoquer la clé FMP de l'historique (`388d84b`) — toujours ouvert.
3. Backlog candidats API (Duceus initiés EU, Registry Pages, EU ETF PRIIPs,
   OpenMercantil) : spécification + licence + fixtures + test live dans cet ordre.
4. TD-A1 : protocole `javascript:` sur `link()` Admin (voir TECH_DEBT).
5. Intégrer shellcheck/gitleaks locaux dans RUNBOOK §outils quand l'accès aux
   binaires est disponible.
## OPERATION OVERDRIVE — 2026-12-21

Livré : isolation des tests vis-à-vis du `.env` local, CI durcie (actions épinglées, zizmor,
actionlint, shellcheck, npm audit, Dependabot), garde SSRF des webhooks (ADR-015), démarrage réel
22 s → 2 s (ADR-014), mémoire technique du vault `16_Technique`, sondage réel des sources
(`docs/verification/LIVE-PROBE-2026-12-21.md`). Prochaines actions : sur l'instance de production,
définir `NODE_ENV=production`, `COOKIE_SECURE=true`, `SITE_URL`, `SEC_CONTACT_EMAIL`, créer la
première sauvegarde (`npm run db:backup`) et revérifier FRED, US Treasury et AMF BDIF (non
joignables depuis l'environnement cloud). Stooq/Yahoo sont limités depuis une IP partagée : une clé
gratuite (Tiingo, EODHD, Twelve Data, Finnhub, Alpha Vantage) fiabilise les cours.

## OPERATION OVERDRIVE, passe dépôts — 2026-12-21

Livré : graphique Lightweight Charts (ADR-016), Alpha158 + analytique Qlib + étude réelle (ADR-017),
statistiques Lean dans le backtest, qualité des historiques façon yfinance, routeur LLM façon
litellm, SBOM CycloneDX, OSV-Scanner en CI. Prochaines actions : importer un ETF de référence (ex.
CAC 40) puis renseigner `BACKTEST_BENCHMARK_TICKER` ; relancer `npm run research:alpha158`
périodiquement (job planifié possible) ; validation walk-forward hors échantillon d'Alpha158 avant
toute entrée dans le score ; persister le résumé `quality` des historiques (nécessite une
migration) ; sonder IMF SDMX 3.0 sur une instance où l'hôte est autorisé.
