# Technical Debt — Méridien

- **Date**: 2026-12-14 (OPERATION OVERDRIVE V8, Phase 1 — Discovery)
- **Source**: `docs/LIMITATIONS-ROADMAP.md`, `docs/SESSION-NOTES.md`, code inspection

---

## 1. Critical Debt (P0)

### TD-001: Composite Score Never Validated (L13)
- **Severity**: High
- **Description**: Directional accuracy of P50 is 46.5%/47.1%/45.3% at 30/90/180 days — below chance. Composite score has never been validated because timestamped fundamental and news data are absent from repo.
- **Impact**: The bench measures **distribution** (coverage, interval score), not **direction**. The score tilt has no demonstrated predictive value (L15).
- **Mitigation**: ADR-013 neutralized sector layer. Insider/political data (V7) could provide the missing timestamped signals.
- **Exit criteria**: Directional rate > 50% with block CI excluding 50%, on timestamped data without leakage.
- **Mesure du 2026-12-21** (`docs/DIRECTION-REPORT-2026-12-21.md`) : 528 titres parisiens, 10 ans, point-in-time. Exactitude équilibrée du modèle de production 50,3 % [49,8 ; 50,9] (30 j), 50,2 % [49,4 ; 51,0] (90 j), 50,0 % [48,8 ; 51,2] (180 j) : **ne bat pas le hasard**, ni la meilleure règle constante. Critère de sortie non atteint.
- **Décision ADR-019** : appels `acheter`/`vendre` retirés (→ `surveiller`, motif tracé) tant que `DIRECTIONAL_SIGNAL_VALIDATED` n'est pas justifié par un nouveau rapport. La dette de *validation* reste ouverte ; la dette de *crédibilité* (afficher un appel non validé) est soldée.

### TD-002: No Close Attestation from Live Connectors
- **Severity**: High
- **Description**: Live adapters (Stooq, Yahoo) do not produce close attestation. Import accepts operator/provider proof but rejects invalid/future. Manual API/MCP price has no attestation.
- **Impact**: Automatic resolution requires attested close ≥1 hour after normal local close. Without attestation, forecasts remain pending.
- **Mitigation**: Explicitly documented; manual resolution preserved but excluded from calibration.
- **Exit criteria**: Licensed data provider with attestation, or operator-provided proof workflow.
- **État réel (2026-12-21) — l'énoncé ci-dessus est périmé** : une attestation automatique *mono-source* existe (`attestClose`, ≥ 1 h après la clôture) ; les 1 211 266 cours réels en base sont attestés ainsi. Sa limite est d'être déclarative : elle a attesté 444 barres fantômes du 2019-12-25 (désormais filtrées par le calendrier, TD-018).
- **Corrigé** : en mode `QUOTE_FETCH_MODE=consensus`, la clôture recoupée était enregistrée **sans** attestation (inutilisable pour résolutions et backtests). Elle est désormais attestée seulement si ≥ 2 fournisseurs **distincts** concordent (`attestConsensusClose`, fournisseurs et écart nommés) ; une clôture contestée reste non attestée.
- **Constat d'exploitation** : Stooq (source `quotes_primary` et repli d'historique) répond désormais par une page anti-robot (preuve de travail JavaScript). Le connecteur échoue proprement et bascule sur Yahoo, mais il n'existe plus de seconde source gratuite : un recoupement réel exige une clé fournisseur (Tiingo, EODHD, FMP… déjà pris en charge). Contourner la protection n'est pas envisagé.
- **Reste** : aucune mesure empirique de la fiabilité mono-source contre une source indépendante n'a pu être faite ici (aucune seconde source joignable) ; à faire dès qu'une clé fournisseur est configurée.

---

## 2. High Debt (P1)

### TD-003: Walk-Forward Calibration Degrades Bench (L1)
- **Severity**: High
- **Description**: All 11 tested configurations degrade interval score vs non-calibrated (best: 56.73 vs 56.38 on old DGP; 78.32 vs 65.79 on corrected DGP).
- **Impact**: `CAL_*` defaults unchanged; no calibration improvement claimed.
- **Mitigation**: Documented as defect; calibration remains retrospective only.
- **Exit criteria**: Configuration wins interval score vs non-calibrated on ≥2 DGPs, with OOS.

### TD-004: Survivorship Bias in Real Dataset (L10)
- **Severity**: High
- **Description**: `all_stocks_5yr.csv` contains only S&P 500 constituents present end-2018.
- **Impact**: Real results (`BENCHMARKS.md` §7.2) are optimistic and not generalizable.
- **Mitigation**: Documented; need universe without survivorship for conclusion.
- **Exit criteria**: Real universe without survivorship bias, or demonstration that v2/old ranking is invariant to delisted stocks removal.

### TD-005: Single Real Window, No Bear Market (L11)
- **Severity**: High
- **Description**: 2013-02-08 → 2018-02-07: single bull cycle.
- **Impact**: No proof of crisis robustness; synthetic DGPs (regimes, GARCH, jumps) are not markets.
- **Mitigation**: Documented; need licensed data covering 2007-2009 or 2020.
- **Exit criteria**: Real period covering at least one bear market with licensed data.

### TD-006: Insufficient Statistical Power at 90/180d (L12)
- **Severity**: High
- **Description**: 11 and 5 independent blocks; p(block) 0.146 and 0.455.
- **Impact**: Non-significant gap **does not demonstrate** absence of gap; need longer history or horizon grouping.
- **Mitigation**: Documented; 30d gap (p 0.001) is only independent proof.
- **Exit criteria**: p(block) < 0.05 on ≥20 independent blocks at 90d.

---

## 3. Medium Debt (P2)

### TD-007: Temporal Heterogeneity of Coverage (L8)
- **Severity**: Medium
- **Description**: Walk-forward 5 windows: 50.0/56.5/85.3/39.4/92.8% — consistency 40%.
- **Impact**: Half-gap (8.8 pts) masked much stronger oscillations; none of 3 models exceeds 2/5 windows above 70%.
- **Mitigation**: Documented.
- **Exit criteria**: Coverage in each walk-forward window between 60% and 90% (consistency ≥80%) on ≥2 DGPs.

### TD-008: Sharpe Gap Not Established vs Simple Rules (L9)
- **Severity**: Medium
- **Description**: Bootstrap 95% CIs overlap: v2 [-0.157; 0.974], inv-vol [-0.200; 0.841], ERC [-0.215; 0.877].
- **Impact**: On 41 windows, HRP Sharpe advantage vs free rules not distinguishable from noise.
- **Mitigation**: Documented.
- **Exit criteria**: Bootstrap CIs non-overlapping, or documented abandonment of Sharpe criterion for (RC dispersion, turnover) pair.
- **Outil livré (2026-12-21)** : `src/engine/backtestSweep.js`, `GET /api/v1/strategies/{slug}/sweep`, bouton « Balayage » de la page Stratégies. Grille rééquilibrage × coûts, écart de Sharpe **apparié** par bootstrap par blocs (plus puissant que la comparaison d'IC séparés) contre buy-and-hold et 1/N, Sharpe déflaté et PBO. Mesure sur 5 grandes valeurs parisiennes (2021-2026, 1 281 séances) : aucune configuration ne se distingue du buy-and-hold ni de 1/N ; 1/N affiche un Sharpe supérieur de 0,15 mais non distinguable (IC [−0,38 ; +0,07]). La dette reste ouverte pour les stratégies du moteur : l'outil permet désormais de trancher stratégie par stratégie.

### TD-009: Risk Contribution Dispersion Higher with HRP (L3)
- **Severity**: Medium
- **Description**: 6.98 (EW) → 9.42 (HRP constrained), +34.9%, while RC max and volatility decrease.
- **Impact**: No single indicator suffices; to monitor.
- **Mitigation**: Documented.
- **Exit criteria**: RC dispersion ≤ EW, or documented justification.

### TD-010: Single Publication per Ticker in Seed (L5)
- **Severity**: Medium
- **Description**: `fundamentalTrend.applicable === false` asserted in tests/03.
- **Impact**: Fundamental trend remains inconclusive until `earnings` history actually fed (≥3 periods).
- **Mitigation**: Documented; need ≥3 attested real earnings periods per ticker.
- **Exit criteria**: ≥3 attested `earnings` periods per ticker in DB.

### TD-011: Production Scorecard Without MAE/RMSE/Stability (L6)
- **Severity**: Medium
- **Description**: `learning.js` unchanged; bench measures these metrics first.
- **Impact**: Extension to validate separately (rule: no production modification without experimental validation).
- **Mitigation**: Documented.
- **Exit criteria**: Extended scorecard, 3 test suites updated, `verify:all` green.

### TD-012: v2 Advantage DGP-Specific (L14)
- **Severity**: Medium
- **Description**: v2 beats old rule 10/12 seeds under regimes, 3/12 under GARCH, 5/12 under jumps; never significant.
- **Impact**: Do not present v2 as superior in absolute; real 30d gap (p 0.001) is only independent proof.
- **Mitigation**: Documented.
- **Exit criteria**: Significant v2 advantage (p(block) < 0.05) on ≥2 DGP families.

---

## 4. Low Debt (P3)

### TD-013: Event Simulator Simplified and Not Integrated (L16)
- **Severity**: Low
- **Description**: No order book, latency, margin, FX, tax; adjusted prices required upstream.
- **Impact**: Results are research diagnostics; no production integration nor profitability claim.
- **Mitigation**: Documented; `simulation/` is isolated research module.
- **Exit criteria**: Dedicated validation before pipeline integration.

### TD-014: Forecast Registry Not Fed by Production (L17)
- **Severity**: Low
- **Description**: `forecastTracker.js` autonomous and tested, but no real forecasts registered yet.
- **Impact**: Utility of tracking remains to demonstrate on real expired forecasts, without modifying production model.
- **Mitigation**: Documented.
- **Exit criteria**: Registry fed with real expired forecasts; integration decision on evidence.

### TD-015: No Root LICENSE (L7) — résolu (2026-12-15)
- **Severity**: Low (legal)
- **Description**: Repository had no project-wide license. `THIRD_PARTY_NOTICES.md` covered only listed components.
- **Resolution**: `LICENSE` (MIT, copyright 2026 baclava684) ajouté à la racine, `package.json` déclare `"license": "MIT"`, README et `docs/LICENSE-ANALYSIS.md` mis à jour ; les notices tierces (Vibe-Trading MIT, statsmodels BSD-3) restent dans `THIRD_PARTY_NOTICES.md`. Test de garde : `tests/78-repo-hygiene.test.js`.

---

## 5. Structural Debt

### TD-016: Zero-Dependency Maintenance Burden
- **Severity**: Medium
- **Description**: All statistics, calibration, HRP hand-written — maximum maintenance power, but no "battle-tested library" behind each formula.
- **Impact**: Tests (330) carry this responsibility.
- **Mitigation**: Comprehensive test suite; benchmarks reproduce documented numbers exactly.
- **Exit criteria**: N/A — architectural choice, not debt to eliminate.

### TD-017: Obsidian as Knowledge Base
- **Severity**: Low
- **Description**: Vault is source of *historization*, not source of *truth*; `HUMAN` blocks are only truly reliable part, rest is reconstruction.
- **Impact**: Documented in AGENTS.md §3.
- **Mitigation**: HUMAN blocks sacred; AUTO blocks rewritten.
- **Exit criteria**: N/A — architectural choice.

### TD-018: No Holiday Calendar
- **Severity**: Medium
- **Description**: Weekend reports to Monday, but no full holiday/short session calendar.
- **Impact**: Expired holiday maturity generally pending; proof and calendar require human review.
- **Mitigation**: Documented.
- **Exit criteria**: Full exchange holiday calendar integration.
- **Résolu pour les places suivies (2026-12-21)** : `src/engine/exchangeCalendar.js` (Euronext Paris/Amsterdam, Xetra, Borsa Italiana, LSE ; Pâques calculé, substitutions britanniques, fermetures exceptionnelles listées, séances écourtées des 24 et 31 décembre). Branché sur `expectedClosingDate` (échéance d'un jour férié → séance suivante), `hasVerifiedClose` (clôture écourtée, aucune attestation un jour férié) et l'ingestion d'historique (barres fantômes écartées). Vérifié contre 10 ans de séances parisiennes en base (aucun écart, hors 444 barres fantômes Yahoo du 2019-12-25 désormais filtrées ; purge : `npm run db:purge-holiday-bars`). Reste : fermetures exceptionnelles futures à ajouter à la main ; places non listées (US, Suisse…) gardent le report week-end seul.

---

## 6. Debt Summary

| Severity | Count | IDs |
|---|---|---|
| Critical (P0) | 2 | TD-001, TD-002 |
| High (P1) | 4 | TD-003, TD-004, TD-005, TD-006 |
| Medium (P2) | 6 | TD-007, TD-008, TD-009, TD-010, TD-011, TD-012 |
| Low (P3) | 3 | TD-013, TD-014, TD-015 |
| Structural | 3 | TD-016, TD-017, TD-018 |
| **Total** | **18** | |

---

## 7. Debt Reduction Strategy

**V8 Mission**: The missing V7 features (insider, political, movers) can directly address TD-001 (composite score validation) by providing timestamped signals. The debt is not in the architecture — it is in the **data**.

**Priority order**:
1. **TD-001** (score validation) — Addressed by insider/political data integration
2. **TD-010** (earnings history) — Addressed by FMP earnings connector (already in `.env.example`)
3. **TD-002** (attestation) — Requires licensed provider decision (user)
4. **TD-004/005/006** (real data limitations) — Requires licensed historical data (user)

All other debt is **documented and accepted** — the project explicitly chose honesty over false demonstration.

---

*Tech debt report completed 2026-12-14.*


## Mise à jour — 2026-12-14, tranche 5.1

Dette insider : pas de consolidation 4/A, pas de rattrapage historique, extraction XML limitée, pas de XML brut, heure EDGAR précise absente, budget global/annulation scheduler absent, pagination UI et audit visuel à compléter.


## Dette après intégration V8

Résolus dans la tranche : splash bloquant, scroll des tableaux non accessible au
clavier, contraste des boutons sans variante, idempotence insider avec NULL,
compteurs de migration/jobs/MCP obsolètes et descriptions YAML inline ambiguës.

Dette ajoutée/assumée : extraction XML SEC limitée, amendements/historique et heures
précises incomplets ; catalogue HATVP métadonnées seulement ; imports US humains
sans OCR ; pas de screener global ; croisements descriptifs sans registre bitemporel
ou validation d’indépendance. Tests navigateur principalement sur états vides,
pas de test humain lecteur d’écran. La page laboratoire garde une vue JSON technique
pour inspecter le protocole et les candidats, pas un éditeur visuel avancé.
Voir `TASK_BACKLOG.md` pour les travaux ouverts sans euphémisme.


## Continuation SEC — 2026-12-14

Correctif au constat précédent : budget global/annulation, borne de lecture, contacts/cache isolés et rotation sont maintenant implémentés et testés (suite 43). Restent checkpoint persistant, quota multi-processus, historique/amendements/acceptation exacte et validation live. Les timers ne préemptent pas le parsing synchrone.


## Reprise persistante SEC — 2026-12-14

Résolu : curseur SEC perdu au redémarrage. La priorité est maintenant persistante SQLite (010), vérifiée par lecture dans un second processus et nouvel adaptateur. Restent checkpoint par dépôt, consolidation 4/A, historique, heure exacte et coordination multi-processus. Le dernier écrivain gagne si plusieurs adaptateurs directs contournent le verrou du job.


## Métadonnées SEC — 2026-12-14

Résolu : perte du type 4/A et des temps d’acceptation/récupération sur les nouvelles lignes extraites. Restent registre indépendant par accession, formulaires sans transaction, versionnement des métadonnées corrigées à la source et consolidation des amendements. Les valeurs déjà connues ne sont pas écrasées silencieusement ; pas de journal de conflit actuellement.


## Registre SEC — 2026-12-14

Résolu : perte de toute trace de dépôt sans transaction et des échecs identifiables après passage du job. Nouveau registre append-only applicatif 012. Reste : écriture durable avant requête/reprise après crash, rétention/capacité, XML brut, historique complet et règles de consolidation. Un appel direct de l’adaptateur doit transmettre ses observations au stockage ; pas de persistance implicite réseau.


## Diagnostic SEC — 2026-12-14

Résolu : nécessité d’ouvrir SQLite pour consulter les états du registre. Diagnostic API borné disponible ; l’UI graphique reste ouverte. Un parcours multi-requêtes sans borne before_id n’est pas un snapshot : les offsets de la première fenêtre peuvent bouger avec de nouvelles insertions. Les compteurs ne portent que sur la fenêtre et les curseurs ne sont pas des identifiants SEC durables.


## Provenance des croisements — 2026-12-14

Résolu : provenance temporelle perdue dans crossref et source de démonstration consommant le quota LIMIT. Les dates de récupération des actualités restent inconnues : pas d’imputation depuis created. Reste un registre point-in-time complet ; as_of n’est pas un état historique de la connaissance.


## Fiabilité movers — 2026-12-14

Résolu : fausse collecte issue de updated, variation infinie et attestations ambiguës dans movers. Reste classement SQL de tout l’univers local avant pagination de sortie, corporate actions, fraîcheur et calendrier complet. Compteurs exclusifs ne comptent pas les sources déjà exclues en SQL.


## Interface diagnostic SEC — 2026-12-14

Résolu : diagnostic uniquement accessible par API/SQLite. Panneau admin livré avec erreurs et navigation honnêtes. Les fenêtres restent des lectures successives non snapshot ; leur limite est visible. Le journal avant requête, la rétention et la validation live ne sont pas traités par cette UI.


## Politique commune de provenance — 2026-12-14

Résolu : divergence JS/SQL des marqueurs de démonstration et unverified. Reste authenticité d’une provenance mal étiquetée, validation de fournisseur/licence, politique de rétention et journal durable. UDF source appelée pour les lignes candidates : pas de benchmark grand univers revendiqué.


## File SEC durable — 2026-12-14

Résolu : travail de dépôt connu seulement en mémoire avant récupération XML. File013 reprise après SIGKILL, acquittement atomique conditionné à la tentative et aux lignes stockées. Restent UI/reprise humaine des needs_review, rétention, correction des métadonnées de file, leases multi-processus et crash avant commit de découverte. Pas de promesse exactly-once réseau.


## Revue administrative de file SEC — 2026-12-14

Résolu : maintenance uniquement SQL des needs_review. Revue UI/API avec CAS et audit atomique livrée ; rétention, leases et journal de correction financière restent ouverts. Lecteur JSON corrigé en octets et décodage assemblé ; pas de timeout/antiDoS universel revendiqué. Les autres audits best-effort existants ne sont pas rendus stricts par cette tranche.


## Diagnostic de rétention — 2026-12-14

Résolu : absence de visibilité technique sûre sur allocation/freelist et ancienneté échantillonnée du registre/file. Restent durées approuvées, croissance, capacité cible et éventuelle purge revue/sauvegardée. Le rapport ne prédit pas les octets réellement récupérables et ne scanne pas tout l’historique.


## Respect des baux à la reprise — 2026-12-14

Reprise scheduler sécurisée : recoverInterruptedJobs décide sous BEGIN IMMEDIATE et ne retire plus un bail futur ou illisible ; deferred_count rend les refus visibles. Un bail absent/expiré permet le classement recovered, avec rollback sur erreur. Trois tests52 (dont deux connexions SQLite, pas deux processus OS) et fixture06 corrigée vers expiration réelle. Dernier verify:all403tests/23suites/0échec,syntaxe188/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Pas de garantie multi-worker/exactly-once : fencing, horloge et effets externes restent ouverts ; déploiement mono-instance recommandé. Après crash avec bail futur, prévoir une nouvelle reprise après expiration si scheduler désactivé. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md.


## Cycle de verrou scheduler — 2026-12-14

Acquisition alignée sur reprise : expiration illisible bloquée, pas assimilée à un abandon. Échec INSERT initial job_runs : libération du bail de notre owner et aucun handler démarré. tests53 ajoute trois tests (invalidité/expiration, registre refusé puis relance réussie, ancien owner ne supprime pas successeur). verify:all406tests/23suites/0échec,syntaxe189/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md complété. Crash entre acquisition et registre ou base indisponible peuvent laisser un bail jusqu’à expiration ; fencing/multi-processus non certifiés, mono-instance recommandé.


## Vérification entre processus OS — 2026-12-14

Résolu : absence de tests OS multiprocessus de base pour scheduler. Restent expirationréellelongue, suspensions/horloge/fencingmutations/idempotenceeffets et quotas multiprocessus. Ne pas confondre SIGKILLréel+expiration simulée avec panne machine/exactly-once.


## Fencing SQLite et quota partagé SEC — 2026-12-14

Livrés : writeFence.js (AsyncLocalStorage+triggersTEMP sur mutations des tables main existantes hors job_locks), contrôle owner/génération/expiration/validité monotone. Scheduler renouvelle dès exécution et backoff, ne ressuscite pas bail expiré, refuse retries/succès après perte ; libération conditionnée génération. Migration014 ajoute quotaSEC partagé par base, autorisations150ms sans crédits/réservations futures ; adaptateur injecte db au client, stockage indisponible ferme les départs. SIGSTOP/SIGCONT avec expirationréelle et successeur refuse ancienwriter ; quota4processus testé à horloge contrôlée. Tests54 cinq scénarios×10répétitions=50/50 ; tests55 cinq contrôlesfence/horloge/quota/backoff. Finalverify416/23/0,syntaxe193/lint/contrats/build/smoke. Migration rollbackfixtures réindexées après premierfull5échecs. Aucun nouveaupaquet/live/baseutilisateurmigrée. Sauvegardeavantmigration014. Limites : seules connexions/schema connus et handlersscopés protégés ; fichiersvault/effetsdistants/clientsSECsansquotaDb/interbases/IP restent hors garantie, donc mono-instanceproductionrecommandé. Voir docs/SCHEDULER-FENCING-AND-QUOTA.md.

---

## 6. Dette ouverte par l'audit 2026-12-21

### TD-A1 : `link()` Admin sans contrôle de protocole (P2)
- **Description** : `mountProviders()` échappe l'URL mais accepterait un
  `javascript:` si une URL devenait paramétrable (aujourd'hui : config interne).
- **Correction** : réutiliser la validation de `intelligenceSource()`
  (`https?` + pas d'identifiants) dans `link()`.
- **Sortie** : test de régression XSS sur Admin › Fournisseurs.

### TD-A2 : aucun fournisseur live certifié par la chaîne de tests (P1)
- **Description** : la CI n'a pas d'egress marché ; un connecteur peut se
  briser sans échec de test. L'audit du 2026-12-21 n'a pas pu joindre une seule
  API financière.
- **Mitigation** : `npm run ops:check` + `/health` sur poste autorisé, après
  toute montée de version.
- **Sortie** : job manuel documenté dans RUNBOOK, ou connecteur synthétique
  rejouant des réponses capturées.

### TD-A3 : binaires d'audit non rejouables hors CI (P3)
- **Description** : shellcheck, gitleaks local, actionlint/zizmor non
  téléchargeables depuis les environnements à egress restreinte.
- **Mitigation** : la CI couvre gitleaks (binaire officiel épinglé) ; une
  reproduction locale est possible via un miroir npm non officiel du même
  version (usage reproduction uniquement, pas de confiance — exécution réelle
  pendant l'audit 2026-12-21). shellcheck/actionlint restent à documenter.
