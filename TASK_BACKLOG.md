# Task Backlog — OPERATION OVERDRIVE V8

- **Date**: 2026-12-14
- **Branch**: `arena/788c7e0e-meridian-project`

---

## Phase 1 — Discovery ✅

- [x] Inspect complete repository structure
- [x] Read core documentation (README, ARCHITECTURE, AGENTS, TARGET-ARCHITECTURE, LIMITATIONS-ROADMAP, SESSION-NOTES, PLAN-PRIORISE)
- [x] Verify baseline (server starts, health OK, SPA serves)
- [x] Inventory features (implemented, missing, experimental)
- [x] Identify technical debt (18 items)
- [x] Deliver PROJECT_AUDIT.md
- [x] Deliver ARCHITECTURE_MAP.md
- [x] Deliver TECH_DEBT.md

## Phase 2 — Research ✅

- [x] Research SEC EDGAR API (insider transactions)
- [x] Research US Congress disclosures (STOCK Act)
- [x] Research French HATVP open data
- [x] Research market movers APIs (NASDAQ, FMP, Alpaca)
- [x] Research "Info Trading" definition
- [x] Deliver REPOSITORY_INTELLIGENCE.md

## Phase 3 — User Discovery ✅

- [x] Interview user: vision and primary workflows → All workflows
- [x] Interview user: feature priorities → All V7 features, quality over speed
- [x] Interview user: geography → Both US and FR/EU
- [x] Interview user: API keys available → None (free sources only)
- [x] Interview user: visual identity → Balanced density, preserve design, redesign nav (top bar)
- [x] Interview user: scope → Preserve design system, redesign navigation
- [x] Interview user: constraints → Local deployment, professional judgment
- [x] Summarize agreed product direction → See EXECUTION_LOG.md

## Phase 4 — Architecture and Design ✅

- [x] Define information architecture for new features
- [x] Define navigation (grouped top bar with dropdowns)
- [x] Define core user workflows (insider monitoring, political tracking, movers)
- [x] Define data architecture (migrations 008, 009)
- [x] Define API architecture (8 new endpoints)
- [x] Define component system (4 new SPA pages)
- [x] Define visual identity (preserve system, balanced density)
- [x] Define security model (no new scopes needed)
- [x] Define testing strategy (5 new test suites)
- [x] Validate decisions against research and user preferences
- [x] Deliver docs/V8-ARCHITECTURE-DESIGN.md

## Phase 5 — Intégration livrée, couverture complète encore partielle

### 5.1 Initiés SEC
- [x] Migration 008, parser, adaptateur EDGAR, circuit breaker, job et API
- [x] Valeurs inconnues null, identité accession/déclarant/ligne, dates distinctes
- [x] Page paginée et lien direct par ticker, MCP et documentation
- [x] Tests unitaires, réseau simulé, persistance, API, permissions et navigateur
- [ ] Validation live SEC sur instance autorisée
- [ ] Historique, amendements consolidés, horodatage précis d’acceptation
- [ ] Initiés FR/UE, dont AMF

### 5.2 Politique
- [x] Migration 009, catalogue HATVP opt-in, circuit breaker et job hebdomadaire
- [x] Désactivation des références retirées d’un snapshot valide sans effacer l’historique
- [x] Import US humain avec source officielle, identifiant de ligne, dates, bornes de montant
- [x] Import admin atomique, CSRF et audit ; lecture publique filtrée et paginée
- [x] Page et vue personne, MCP, tests et documentation
- [ ] Collecte complète HATVP exécutée en conditions réelles
- [ ] Extraction du contenu XML HATVP avec revue des données personnelles
- [ ] Parsing PDF/OCR House et Sénat — non livré, conditions d’accès à vérifier
- [ ] Politique de rétention/purge des déclarations retirées à décider par l’exploitant

### 5.3 Mouvements de marché
- [x] Calcul local hausses/baisses/volumes, date commune et seed exclu
- [x] Sources, dates d’observation et état d’attestation conservés
- [x] API, page, MCP, calculs testés, documentation
- [x] Signaux locaux : 52 semaines, gaps, volume relatif, volatilité (15/12/2026)
- [ ] Screener exhaustif NASDAQ/NYSE/Euronext (non remplacé par l’univers local)
- [ ] Gestion des opérations sur titres et comparaison en liquidité économique

### 5.4 Info Trading / croisements
- [x] Définition utilisateur : insider + politique + actualités
- [x] Chronologie exacte par symbole et dates de publication/dépôt
- [x] Page, fiches sociétés, tableau de bord, API et MCP reliés
- [x] Tests des dates, JSON malformés, faux rapprochements, seed et permissions
- [x] Aucune causalité, indépendance ou performance prédictive prétendue
- [ ] Preuves indépendantes, registre bitemporel et consolidation multi-sources
- [ ] Alertes et éventuelle intégration prédictive après validation indépendante

### 5.5 Recherche / ergonomie
- [x] Laboratoire administrateur relié au moteur existant (hypothèse, lancement borné, registre)
- [x] Garde-fous d’attestation/statistiques conservés, aucune promotion automatique
- [x] Navigation groupée et fermeture clavier/focus/clic
- [x] Splash bloquant corrigé, tableaux accessibles au clavier et contrastes boutons corrigés

## Phase 6 — Vérification de la tranche exécutée
- [x] `npm run verify:all` : 356 tests / 0 échec, build et smoke HTTP
- [x] Migrations up/down/replay et régressions métier
- [x] Auth, scopes, CSRF et audit de l’import US
- [x] Chromium : 20 combinaisons (5 pages × 2 thèmes × 2 largeurs)
- [x] Formulaires, navigation clavier et accès laboratoire administrateur
- [x] Axe : aucune violation détectée sur les états testés
- [x] Validation OpenAPI 3.1 : 50 chemins
- [ ] Tests réseau live des sources sur instance locale autorisée
- [ ] Audit humain lecteur d’écran, autres navigateurs et jeux de documents réels
- [ ] Tests de charge et audit juridique/externe approfondis

## Phase 7 — Raffinement exécuté sur les nouveaux parcours
- [x] Revue critique des affirmations, valeurs inconnues et dates
- [x] Corrections suite aux tests navigateur réels
- [x] Nouvelle vérification complète après corrections
- [ ] Revue exhaustive de l’ensemble du produit en usage réel, pas revendiquée

## Phase 8 — Livraison documentée de la tranche, pas clôture de toute l’ambition
- [x] `docs/V8-DELIVERY.md`, état exact et limites
- [x] Architecture, OpenAPI, MCP, sécurité, exploitation et tests actualisés
- [x] Dix documents de suivi maintenus
- [x] Aucun abonnement payant ni clé réelle ajouté
- [ ] Toutes les ambitions V7/V8 closes : non, voir les cases ouvertes ci-dessus

Les choix techniques révisant le plan initial sont explicités dans
`docs/V8-ARCHITECTURE-DESIGN.md` et ne sont pas comptés comme des fonctionnalités
équivalentes quand ils ne le sont pas (import US ≠ scraper ; classement local ≠ screener).

## Renforcement SEC après livraison intégrée
- [x] Budget global annulable, lecture bornée pendant réception et nettoyage
- [x] Contacts/cache isolés, TTL catalogue et validation des métadonnées
- [x] Plafond de candidats XML, document primaire prioritaire
- [x] Complétude/budget transmis aux résultats de jobs
- [x] Rotation en mémoire évitant la famine répétée des derniers titres
- [x] Dix tests de résilience et vérification complète : 356 tests verts
- [x] Priorité de rotation persistante SQLite (010)
- [ ] Checkpoint par dépôt et coordination multi-processus
- [ ] Réseau SEC réel, historique/amendements/heure exacte restent à vérifier/implémenter


## Reprise persistante SEC — 2026-12-14

Reprise de priorité après redémarrage terminée et testée (quatre tests 44, migration 010). Le checkpoint de chaque dépôt et la coordination entre processus restent des tâches séparées, non marquées terminées.


## Métadonnées SEC — 2026-12-14

[x] Conserver type 4/4A, acceptation SEC zonée et première récupération locale sur les transactions (011, suite 45). [ ] Registre autonome par accession incluant dépôts sans transaction, états/erreurs et journal de corrections. [ ] Consolidation explicite des amendements après validation métier.


## Registre SEC — 2026-12-14

[x] Registre d’observations par passage/accession/CIK, y compris échec total et zéro ligne exploitable (012, tests 46). [x] Persistance atomique des transactions et observations. [ ] Journal durable avant requêtes et récupération après crash. [ ] Politique de rétention/capacité du registre, historique complet, rapprochement des amendements et archivage XML.


## Diagnostic SEC — 2026-12-14

[x] API de diagnostic du registre SEC, admin seulement, filtres/pagination/compteurs de fenêtre et navigation historique bornée (suite 47). [ ] Interface graphique reprenant les limites de couverture et la navigation par fenêtres. [ ] Journal pré-requête durable, rétention/capacité et validation live restent distincts.


## Provenance des croisements — 2026-12-14

[x] Propagation des métadonnées SEC dans les croisements ; stockage distinct de récupération. [x] Exclusion démonstration avant LIMIT et borne interne stricte. [ ] Historique de récupération des actualités et véritable registre point-in-time restent ouverts.


## Fiabilité movers — 2026-12-14

[x] Fiabiliser provenance/débordement/attestations des movers ; contraste des liens de tableau et formulaire sans pays vérifiés. [ ] Source globale autorisée, ajustements corporate actions, fraîcheur et coût sur très grand univers restent ouverts.


## Interface diagnostic SEC — 2026-12-14

[x] Panneau graphique admin du diagnostic SEC, filtres, pages/fenêtres, erreurs et avertissements de couverture (contrôle navigateur rempli 4/4). [ ] Journal pré-requête, rétention, validation live et audit humain/multi-navigateurs restent ouverts.


## Politique commune de provenance — 2026-12-14

[x] Politique commune d’exclusion des sources marquées démonstration/non vérifiées/vides dans movers et croisements, avant LIMIT ; tests JS/SQLite/read-only. L’absence de marqueur ne certifie pas la donnée. Conditions restantes consolidées dans docs/READINESS.md ; aucune clôture totale revendiquée.


## File SEC durable — 2026-12-14

[x] File durable avant archives/XML SEC, reprise après crash vérifiée SIGKILL, acquittement conjoint et revue après trois échecs (013/suite49). [ ] Interface/commande autorisée de revue de la file et remise en attente. [ ] Rétention/capacité, coordination multi-processus et couverture historique complète restent ouvertes.


## Revue administrative de file SEC — 2026-12-14

[x] Consultation de file durable et remise en attente needs_review dans /admin avec confirmation, version attendue, audit strict, anti-CSRF et aucun téléchargement immédiat. [x] Limites JSON en octets et 413 utilisable. [ ] Rétention/capacité, leases multi-processus et validation live restent ouvertes.


## Diagnostic de rétention — 2026-12-14

[x] Diagnostic read-only de rétention/capacité, seuil de simulation explicite, échantillon borné et travail inachevé protégé (CLI, tests51). [ ] Durées/finalités/licences à valider avant toute politique effective ; aucun effacement ajouté. [ ] Croissance, leases multi-processus et validation live restent ouverts.


## Respect des baux à la reprise — 2026-12-14

Reprise scheduler sécurisée : recoverInterruptedJobs décide sous BEGIN IMMEDIATE et ne retire plus un bail futur ou illisible ; deferred_count rend les refus visibles. Un bail absent/expiré permet le classement recovered, avec rollback sur erreur. Trois tests52 (dont deux connexions SQLite, pas deux processus OS) et fixture06 corrigée vers expiration réelle. Dernier verify:all403tests/23suites/0échec,syntaxe188/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Pas de garantie multi-worker/exactly-once : fencing, horloge et effets externes restent ouverts ; déploiement mono-instance recommandé. Après crash avec bail futur, prévoir une nouvelle reprise après expiration si scheduler désactivé. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md.


## Cycle de verrou scheduler — 2026-12-14

Acquisition alignée sur reprise : expiration illisible bloquée, pas assimilée à un abandon. Échec INSERT initial job_runs : libération du bail de notre owner et aucun handler démarré. tests53 ajoute trois tests (invalidité/expiration, registre refusé puis relance réussie, ancien owner ne supprime pas successeur). verify:all406tests/23suites/0échec,syntaxe189/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md complété. Crash entre acquisition et registre ou base indisponible peuvent laisser un bail jusqu’à expiration ; fencing/multi-processus non certifiés, mono-instance recommandé.


## Vérification entre processus OS — 2026-12-14

[x] Tests OS entre processus scheduler : concurrence, reprise avec worker vivant, SIGKILL, relance après expiration simulée, timeout/handler toujours actif. [x] Dix répétitions3/3. [ ] Fencing à chaque mutation, idempotence des effets externes, pauses/horloge/quotas partagés restent nécessaires avant support multi-worker.


## Fencing SQLite et quota partagé SEC — 2026-12-14

Livrés : writeFence.js (AsyncLocalStorage+triggersTEMP sur mutations des tables main existantes hors job_locks), contrôle owner/génération/expiration/validité monotone. Scheduler renouvelle dès exécution et backoff, ne ressuscite pas bail expiré, refuse retries/succès après perte ; libération conditionnée génération. Migration014 ajoute quotaSEC partagé par base, autorisations150ms sans crédits/réservations futures ; adaptateur injecte db au client, stockage indisponible ferme les départs. SIGSTOP/SIGCONT avec expirationréelle et successeur refuse ancienwriter ; quota4processus testé à horloge contrôlée. Tests54 cinq scénarios×10répétitions=50/50 ; tests55 cinq contrôlesfence/horloge/quota/backoff. Finalverify416/23/0,syntaxe193/lint/contrats/build/smoke. Migration rollbackfixtures réindexées après premierfull5échecs. Aucun nouveaupaquet/live/baseutilisateurmigrée. Sauvegardeavantmigration014. Limites : seules connexions/schema connus et handlersscopés protégés ; fichiersvault/effetsdistants/clientsSECsansquotaDb/interbases/IP restent hors garantie, donc mono-instanceproductionrecommandé. Voir docs/SCHEDULER-FENCING-AND-QUOTA.md.


## Registre fournisseurs et clés (§5.6) — 2026-12-15

- [x] Catalogue de fournisseurs, activation, état, liens d'inscription officiels
- [x] Coffre chiffré écriture seule, remplacement, révocation, audit, UI admin
- [x] Test réel borné (statuts fixes, aucun écho de réponse), respect de ENABLE_LIVE_FETCH
- [ ] Vérifier quotas/tarifs/couverture sur documentation officielle et dater `last_verified_at`
- [ ] Adaptateurs d'ingestion Alpha Vantage / Finnhub / Twelve Data (après test réel réussi)
- [ ] Suivi de consommation de quota par fournisseur
- [ ] Clés par utilisateur (dépend du modèle de comptes)


## Rôles et permissions (§5.9) — 2026-12-15

- [x] Rôles nommés, matrice appliquée côté serveur, anti-escalade, anti-verrouillage, audit des refus
- [x] Laboratoire ouvert au rôle Chercheur sans administration
- [x] Dernière utilisation des clés
- [ ] Comptes utilisateurs nominatifs (identifiant, mot de passe/MFA, profils) — décision produit requise
- [ ] Permissions par ressource (stratégie, portefeuille)


## Dividendes (§5.4) — 2026-12-15

- [x] Onglet dédié, calendrier filtrable, rendement glissant expliqué, divergences, avertissement rendement élevé
- [x] Taux de distribution point-in-time (BPA trimestriels)
- [ ] Couverture par flux de trésorerie libre (nombre d’actions requis)
- [x] Rendement prévisionnel/indiqué : REJETÉ en l'état (aucune annonce future ni type ordinaire/exceptionnel structuré ; voir docs/DIVIDENDS.md)
- [x] Alertes dividendes (consolidées par ex-date, concordance des sources) ; outils MCP `list_dividend_events`, `get_dividend_yields`
- [x] Vue calendrier mensuelle (grille/agenda, sources concordantes ou divergentes)
- [x] Filtre watchlist sur les dividendes (calendrier, mois, rendements)
- [ ] Conversion des sous-unités (pence) et ex-dates Yahoo en fuseau de la place


## Découverte — constats P4-10 (2026-12-15)

- [x] `validation.requireComputableChecks` activé par défaut (décision utilisateur du 15/12/2026)
- [x] Campagne élargie : 1 000 nuls + 300 signal appariés, modes strict et historique identiques (aucun cas non calculable)
- [x] P4-12 : statistiques consolidées dans le noyau, PBO et Sharpe constant corrigés, `null → 0` corrigé dans research/
- [ ] P4-12 : walk-forward des deux moteurs (fusion non justifiée par une mesure à ce jour)
- [x] Re-mesure P4-10 après correction du PBO : 23/1000 inchangé, PBO identique sur 1 000 graines


## Alertes (§5.5) — 2026-12-15

- [x] Règles variation/volume/franchissement, anti-doublon, isolation par clé, job et page
- [x] Alertes initiés (nouvelle déclaration, plusieurs déclarants, codes, 4/A signalé)
- [x] Alertes élus, dividendes à venir, délai de déclaration
- [x] Dividendes : concordance/divergence de sources distinctes (filtre `sources`) — l'indépendance réelle reste non établie
- [ ] Concordance « indépendante » au sens strict (registre point-in-time de l'indépendance des sources)
- [x] Badge de non-lus dans la navigation
- [ ] Notifications hors application (courriel, push) — nécessite un service externe
- [x] Dette : tests de rollback codant en dur la liste des migrations — résolue par `tests/helpers/migrations.js` (vérifié avec une migration 018 fictive : 42/42 sans modification)


## Navigation (§5.1) — 2026-12-15

- [x] Discord comme sous-section de Stratégies (sous-navigation, fil d'Ariane, groupe parent actif)
- [ ] Stratégies : constructeur, simulations, comparaison en sous-sections
- [ ] Revue de l'architecture d'information complète avec l'utilisateur (décision de goût)


## Assistant (§5.7) — 2026-12-15

- [x] Conversations persistantes par clé, idée → configuration vérifiée, actions confirmées, expériences réelles
- [ ] Dialogue multi-tours et narration LLM optionnelle (décision d'egress requise)
- [x] Import de messages Discord collés dans l'assistant (migration 021, tests 69, navigateur 4/4)
- [ ] Export de conversation (Markdown/JSON)


## Obsidian (§5.11) — 2026-12-15

- [x] Accueil et cartes de contenu, modèles, frontmatter standardisé, audit en lecture seule
- [ ] Notes d'initiés, politiques et alertes dans le vault (cartes correspondantes encore vides)
- [x] Tableaux de bord natifs : plugin cœur Bases (pas de dépendance communautaire), 9 vues ; rendu Obsidian non vérifié


## Intelligence open source — 2026-12-16

- [x] Registre de 318 dépôts (git), licences classées, catalogue A–E généré
- [x] gitleaks / osv-scanner / Semgrep exécutés ; défauts corrigés ; CI secrets
- [x] Sessions web révocables par appareil ; scénario multi-PC navigateur
- [x] Form 4 : champs X0508 et notes ; élus : titulaire et fourchette imprimée
- [x] Test différentiel des métriques (quantstats) ; comparaison HRP (PyPortfolioOpt)
- [ ] Révocation de la clé FMP exposée (propriétaire)
- [ ] fast-check (tests par propriétés)
- [ ] ADR définitions de métriques
- [ ] Modèles normalisés par type de donnée dans la couche fournisseurs
- [ ] Inspection du code des 264 entrées de catégorie D (seulement si un besoin produit les rend pertinentes)
