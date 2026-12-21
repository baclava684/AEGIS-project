# Project Audit — Méridien

- **Date**: 2026-12-14 (OPERATION OVERDRIVE V8, Phase 1 — Discovery)
- **Branch**: `arena/788c7e0e-meridian-project` (from `271c282` on `main`)
- **Auditor**: Arena Agent Mode
- **Scope**: Complete inspection of existing application before any modification

---

## 1. Executive Summary

Méridien is a **mature, production-grade, self-hosted stock research terminal** with an Obsidian research journal. It is not a prototype — it is a carefully engineered system with:

- **Zero external runtime dependencies** (Node.js ≥22.16 native: `node:sqlite`, `node:http`, `node:test`)
- **330 tests, 0 failures** (verified 2026-12-14 via `npm run verify:all` history)
- **Comprehensive documentation**: 13 ADRs, 3 audits, benchmarks, limitations roadmap
- **Rigorous quantitative methodology**: Student-t forecasting, EWMA volatility, Platt calibration, HRP allocation, walk-forward validation with block inference
- **Dual-truth architecture**: SQLite (transactional truth) + Obsidian vault (durable memory)
- **Security-first**: Scoped API keys, signed sessions, anti-CSRF, audit logging, opt-in live connectors

**The application is in excellent health.** The V8 mission is not to "fix" Méridien but to **extend it** with the missing V7 domains (insider transactions, political disclosures, market movers, info trading) while preserving its architectural integrity.

---

## 2. Architecture Overview

### 2.1 Data Flow

```
External Sources (quotes, RSS news, dividends, Discord authorized)
        │
        ▼ (Circuit breakers + SWR cache)
[1] INGEST ──────────► SQLite (transactional truth)
        │
        ▼
[2] CONTEXT ◄────────── Obsidian Vault (durable memory & graph)
        │                (mandatory read before each analysis)
        ▼
[3] ANALYSIS ─────────► 7 configured layers; sector layer neutralized (ADR-013)
        │
        ▼
[4] FORECAST ─────────► P10/P50/P90 + scenarios + invalidations + [FACT/ESTIMATE/HYPOTHESIS]
        │
        ▼
[5] DECISION ─────────► Strict validator + Discord guardrail (>35% without hard layer → watch)
        │
        ▼
    PERSIST ──────────► SQLite + Idempotent Vault Upsert (AUTO blocks rewritten, HUMAN sacred)
        │
        ▼
  HTTP / UI / MCP ────► Web Terminal (/), REST API (/api/v1/*), MCP stdio & HTTP, /health
```

### 2.2 Module Responsibilities

| Module | Files | Strict Responsibility |
|---|---|---|
| Transactional DB | `src/db/*`, `migrations/*` | Truth for numeric data (quotes, financials, results, queues, job locks). Never replaced by vault. |
| Obsidian Memory | `src/vault/vaultClient.js` | Durable Markdown knowledge base (16 folders, `vault_index.json`, `AUTO`/`HUMAN` blocks, conflict detection, opt-in Git backup, SHA-256 integrity). |
| Resilient Ingestion | `src/ingestion/connectors.js`, `circuitBreaker.js`, `cache.js` | Redundant connectors, circuit breakers (5 failures → OPEN 10 min → HALF_OPEN), `stale-while-revalidate` cache, idempotent persistence, `degraded` mode exposure. |
| Live Connectors (opt-in) | `src/ingestion/live.js` | CSV/JSON quotes, RSS/Atom feeds, JSON feeds. Parsers tested on fixtures; current providers do not provide close attestation. No paywall/auth bypass. |
| Discord Sync | `src/engine/discordSync.js` | Two legitimate accesses only: authorized JSON export (idempotent by `source_message_id`) and official bot (cursor `last_message_id` per channel); automatic resolution of expired signals. |
| Analytical Engine | `src/engine/pipeline.js`, `validator.js` | 5-stage idempotent pipeline with `correlation_id`. Blocks any recommendation without `review_date`, `invalidation_level`, `forecast_id` or < 3 labeled arguments. |
| Descriptive Diagnostics | `src/engine/diagnostics.js` | Six diagnostics (abnormal volume, extreme returns, inter-layer contradiction, price/fundamentals divergence, results trend, undervaluation) strictly descriptive (ADR-010): exposed in artifacts, epistemic, `model_json.diagnostic_flags`, never in composite score. `applicable: false` instead of conclusion without data. |
| Forecasting & Calibration | `src/engine/forecasting.js`, `calibration.js`, `statistics.js` | Student-t distribution on log returns, EWMA/long-term/MAD volatility, parameter uncertainty, Platt and regime-conditioned interval calibration, no temporal leakage. Detail: `docs/ALGORITHM.md`. |
| Allocation | `src/engine/portfolio.js` | Shrunk covariance on common dates, HRP, score tilt, position/sector caps by alternating projections, risk contributions. |
| Discord Observatory | `src/engine/discord.js` | Extraction, rejection of messages without reference price, Bayesian shrinkage (α = 20, never reliable before `n >= 20`), capped at 40% of layer 7. |
| Learning | `src/engine/learning.js`, `marketQuotes.js` | Automatic resolution on attested close; calculation, lesson and recalibration only for admissible results. SQLite transaction and outbox for lesson note; bounded recalibration if `n >= 30` in regime. |
| Strategies | `src/engine/strategies.js`, `backtest.js`, `portfolio.js` | Robust multifactor ranking, diversified selection by sector and correlation, constrained HRP allocation, retrospective reconstruction of attested quotes with rebalancing and optional costs, provenance, missing data and biases explicit; risk constraints not guaranteed. |
| Quantitative Library | `src/engine/quant/*` (10 modules) | Risk measures, econometrics, performance, credit, factor models, rates, VaR backtest, purged cross-validation, options. Ports of Vibe-Trading (MIT) and MacKinnon tables (statsmodels, BSD-3). `risk.js` and `varbacktest.js` consumed in production by `riskModel.js`; others used by validation scripts. |
| Risk Model | `src/engine/riskModel.js` | **Out-of-sample** VaR validation: at each date, rolling historical VaR (250d, 95%) estimated on past only, then Kupiec, Christoffersen, conditional coverage and supervised zone. Exposed in `methodology.risk_metrics.var_model_validation`; explicit `null` if sample insufficient. |
| Validation Engine | `src/engine/validation/*` | Forecast quality measures, inference **by contiguous date blocks** (bootstrap, paired permutation, effective observation count), three deterministic DGP families, leakage-free evaluation bench, real data parser. Used by `scripts/benchmark-robustness.js`, `benchmark-real-data.js`, `experiment-volatility.js`. |
| Research Lab | `src/engine/research/*`, migration 007 | Documented OHLCV features, cross-sectional and event alignment, closed symbolic expressions, bounded successive-halving search, FDR/DSR/PBO, walk-forward with holdout, durable registry and admin API. Promotion forbidden by design. Weekly `research_discovery` job opt-in (`ENABLE_RESEARCH_AUTORUN=false` by default); no distributed compute nor deep networks. See `docs/QUANTITATIVE-RESEARCH.md`. |
| Weekly Report | `src/engine/weeklyReport.js` | Current week only, 9 sections and at least 1,200 words; anti-banality validator and insufficient data reporting. |
| Scheduler | `src/scheduler/scheduler.js`, `calendar.js` | 15 base jobs at calendar cadences in `TIMEZONE`, SQLite locks, backoff and recovery assuming single scheduler; `research_discovery` job added only if `ENABLE_RESEARCH_AUTORUN=true`. Timeout does not kill handler: no concurrent retry and lock renewed until effective end. |
| Security & AI | `src/security/auth.js`, `src/mcp/*` | Scoped API keys (`read:data`, `read:vault`, `write:vault`, `write:analyses`, `admin:jobs`), signed cookie sessions, anti-CSRF, rate-limit, `audit_log` journal, MCP tools. |
| HTTP API | `src/server.js` | Security headers, CSP with nonce, strict pagination, write authentication, admin workflow, journal, real 404s. |
| Web Terminal | `src/web/appHtml.js`, `src/web/appClient.js` | HTML shell + dependency-free SPA client: navigation, page rendering, admin console, cookie session. |

### 2.3 Discovery Engine (`src/engine/discovery/`)

Separate layer from HTTP application, no external dependency: ingestion and quality control, sealed registry of 93 causal variables, statistical screening (date IC, Newey-West, FDR), models (ridge, elastic net, histogram forests/boosting, symbolic GP), multi-objective search (successive halving, NSGA-II), execution simulation with costs, independent validation (purged/embargoed walk-forward, PSR/DSR, PBO, reality check) and final single-use holdout.

Invariants:
- No holdout row enters a research or validation fold (verified fold-by-fold before any evaluation);
- Research, independent validation and holdout occupy disjoint chronological windows; targets and purge include execution lag;
- A candidate cannot certify its own discovery: validation is a distinct step, agents have only proposal and analysis;
- Validation DSR receives number of trials and dispersion of Sharpes from entire research, not only finalist;
- Failures, prunings and rejections remain in research base;
- Generation, launch, completion, initial screening and independent validation counted separately.

Documentation: `docs/DISCOVERY-PLATFORM.md` (design and measures), `docs/DISCOVERY-REPORT.md` (results and limits), CLI `npm run discover`.

---

## 3. Feature Inventory

### 3.1 Implemented & Verified

| Feature | Status | Evidence |
|---|---|---|
| Dashboard | ✅ | `renderDashboard()` in `appClient.js`, `/api/v1/overview` |
| Company Analysis | ✅ | `renderCompany()`, `/api/v1/companies`, 7-layer scoring |
| Forecasts | ✅ | `renderPrevisions()`, `/api/v1/forecasts`, P10/P50/P90 |
| Recommendations | ✅ | `renderRecommendations()`, `/api/v1/recommendations` |
| Strategies | ✅ | `renderStrategies()`, `/api/v1/strategies`, HRP allocation |
| Calendar | ✅ | `renderCalendar()`, `/api/v1/calendar` |
| Discord Integration | ✅ | `renderDiscord()`, `/api/v1/discord`, bot + export sync |
| Reports | ✅ | `renderReports()`, `/api/v1/reports`, weekly report generator |
| Journal | ✅ | `renderJournal()`, `/api/v1/journal`, Obsidian vault |
| Method | ✅ | `renderMethode()`, algorithm documentation |
| Access | ✅ | `renderAcces()`, `/api/v1/access-requests` |
| Admin | ✅ | `renderAdmin()`, `/api/v1/admin/*`, API keys, audit, research |
| Status | ✅ | `renderStatus()`, `/health`, job status |
| Styleguide | ✅ | `renderStyleguide()`, design system |
| REST API | ✅ | 30+ endpoints in `openapi.yaml` |
| MCP Server | ✅ | `src/mcp/server.js`, `src/mcp/tools.js`, stdio + HTTP |
| Authentication | ✅ | Scoped API keys, cookie sessions, anti-CSRF |
| Scheduler | ✅ | 18 jobs, calendar-based, SQLite locks |
| Vault Sync | ✅ | Filesystem + REST modes, idempotent upserts, HUMAN blocks |
| Quantitative Research | ✅ | Discovery engine, 93 variables, FDR/DSR/PBO, walk-forward |
| Event Simulation | ✅ | `src/engine/simulation/`, execution with costs, run cards |
| Forecast Governance | ✅ | `src/engine/forecastTracker.js`, chained registry, evidence |
| Dividends | ✅ | Yahoo + FMP connectors, `ingest_dividends` job |
| Market Quotes | ✅ | Stooq primary, Yahoo fallback, FMP optional |
| News RSS | ✅ | 3 feeds (AMF, Les Échos, France Info) |
| Macro Data | ✅ | Frankfurter/ECB exchange rates |
| Earnings | ✅ | FMP + feed connectors, `ingest_earnings` job |
| LLM Engine | ✅ (opt-in) | Multi-provider, disabled by default (ADR audit 2026-12-03) |
| Backtesting | ✅ | Retrospective reconstruction, costs optional |
| Risk Model | ✅ | Out-of-sample VaR, Kupiec, Christoffersen |
| Calibration | ✅ | Platt, regime-conditioned, retrospective only |
| Diagnostics | ✅ | 6 descriptive diagnostics, never in score (ADR-010) |

### 3.2 Missing (V7 Requirements)

| Feature | Status | Notes |
|---|---|---|
| Insider Transactions (Corporate) | ❌ | No SEC Form 4, no EDGAR integration |
| CEO/Executive Transactions | ❌ | No executive transaction tracking |
| Political Disclosures | ❌ | No US Congress, no French HATVP, no EU |
| Market Movers | ❌ | No top gainers/losers/most active |
| Info Trading | ❌ | No information trading module |
| Cross-referencing | ⚠️ Partial | `evidence.js` exists but experimental, not in production |
| Source Verification | ⚠️ Partial | Attestation system exists but no cross-source verification |

### 3.3 Experimental / Not in Production

| Feature | Status | Notes |
|---|---|---|
| Forecast Tracker | 🧪 | `forecastTracker.js` autonomous and tested, but no real forecasts registered yet (L17) |
| Evidence Registry | 🧪 | `evidence.js` untrusted evidence, citations, not wired to production |
| Event Simulator | 🧪 | `simulation/` research module, not integrated to pipeline (L16) |
| Research Lab | 🧪 | `research/` + `discovery/` engines, promotion forbidden by design |

---

## 4. Technical Debt

### 4.1 Known Limitations (from `LIMITATIONS-ROADMAP.md`)

| ID | Limitation | Impact | Status |
|---|---|---|---|
| L1 | Walk-forward calibration does not improve bench | All 11 configs degrade interval score vs non-calibrated | Open — documented defect |
| L2 | Under-coverage in calm regime | 47.2% coverage in calm vs 72.4% moderate, 65.3% stress | Requalified — seed artifact (77.5% avg on 12 seeds) |
| L3 | Risk contribution dispersion higher with HRP | 6.98 (EW) → 9.42 (HRP), +34.9% | Open — monitor |
| L4 | Historical bench 100% synthetic | `synthetic_data: true` in all outputs | Partially lifted — real bench 498 stocks (2013-2018) |
| L5 | Single publication per ticker in seed | `fundamentalTrend.applicable === false` | Open — needs ≥3 real earnings periods |
| L6 | Production scorecard without MAE/RMSE/stability | `learning.js` unchanged; bench measures first | Open — separate validation needed |
| L7 | No root LICENSE | Legal decision for user | Open — user decision |
| L8 | Temporal heterogeneity of coverage | Walk-forward 5 windows: 50.0/56.5/85.3/39.4/92.8% | Open — consistency 40% |
| L9 | Sharpe gap not established vs simple rules | Bootstrap 95% CIs overlap | Open — 41 windows insufficient |
| L10 | Survivorship bias in real dataset | `all_stocks_5yr.csv` only S&P 500 constituents end-2018 | Open — optimistic results |
| L11 | Single real window, no bear market | 2013-02-08 → 2018-02-07: one bull cycle | Open — no crisis robustness proof |
| L12 | Insufficient statistical power at 90/180d | 11 and 5 independent blocks; p(block) 0.146 and 0.455 | Open — need longer history |
| L13 | P50 directional rate below chance on real data | 46.5%/47.1%/45.3% at 30/90/180d | Open — composite score never validated |
| L14 | v2 advantage DGP-specific | v2 beats old rule 10/12 seeds under regimes, 3/12 under GARCH, 5/12 under jumps | Open — only real 30d gap (p 0.001) is independent proof |
| L15 | Composite score tilt has no demonstrated predictive value | Rank IC +0.001/+0.043/+0.037 (p 0.97/0.42/0.63) | **Neutralized 2026-12-14** by ADR-013 |
| L16 | Event simulator simplified and not integrated | No order book, latency, margin, FX, tax; adjusted prices required | Open — research diagnostics only |
| L17 | Forecast registry not fed by production | `forecastTracker.js` autonomous and tested, but no real forecasts registered | Open — utility to demonstrate on real expired forecasts |

### 4.2 Structural Debt

| Item | Description | Severity |
|---|---|---|
| Zero dependency maintenance burden | All statistics, calibration, HRP hand-written — maximum maintenance power, but no "battle-tested library" behind each formula. Tests (330) carry this responsibility. | Medium |
| Score composite not validated | Directional signal quality measured nowhere, due to lack of timestamped fundamental and news data in repo. Bench measures **distribution** (coverage, interval score), not **direction**. | High |
| No sector signal | Layer 6 "sector" was stock's own momentum, not sector signal. Neutralized by ADR-013 until relative point-in-time signal validated. | Medium |
| Obsidian as knowledge base | Vault is source of *historization*, not source of *truth*; `HUMAN` blocks are only truly reliable part, rest is reconstruction. | Low |
| Discord as evidence | Discord forecasts scored only at n ≥ 20 with attestation — below that, no statistics produced (anti-noise threshold, not quality guarantee). | Low |
| No real order execution | By mission design: backtest and paper trading only. No broker connector. | By design |

### 4.3 Code Quality

| Metric | Value | Assessment |
|---|---|---|
| Lines of code (`src/`) | ~18,079 (2026-12-03) | Substantial |
| Test lines | ~7,665 (2026-12-03) | Excellent coverage |
| Test count | 330 tests, 0 failures | Verified 2026-12-14 |
| Runtime dependencies | 0 | Exceptional |
| Dev dependencies | 2 (eslint, globals) | Minimal |
| Documentation files | 30+ markdown files | Comprehensive |
| ADRs | 13 | Excellent decision tracking |
| Migrations | 7 (up/down pairs) | Clean schema evolution |

---

## 5. Risk Assessment

### 5.1 Data Integrity Risks

| Risk | Severity | Mitigation |
|---|---|---|
| No close attestation from live connectors | High | Explicitly documented; import accepts operator/provider proof, rejects invalid/future; manual API/MCP price has no attestation |
| Survivorship bias in real benchmarks | Medium | Documented (L10); results optimistic, not generalizable |
| No bear market in real data | Medium | Documented (L11); no crisis robustness proof |
| Sector layer neutralized | Low | ADR-013; reactivation conditioned on OOS validation |

### 5.2 Security Risks

| Risk | Severity | Mitigation |
|---|---|---|
| LLM egress to unauthenticated tiers | High | `ENABLE_LLM=false` by default (2026-12-03); activation is explicit operator decision |
| Demo mode writes open | Medium | `REQUIRE_AUTH_FOR_WRITES=true` by default; demo mode explicit option, never default |
| Vault TOCTOU races | Low | Documented; vault and parents must be writable only by trusted actors; suspend human edits during sync |
| REST vault lock not atomic | Low | Documented; single writer/scheduler, full stop before intervention |
| No distributed transaction SQLite/vault | Low | Documented; non-empty queue degrades health; targeted replay after commit |

### 5.3 Operational Risks

| Risk | Severity | Mitigation |
|---|---|---|
| Single scheduler assumption | Medium | Documented; timeout does not kill handler, lock renewed until effective end |
| No holiday calendar | Medium | Documented; weekend reports to Monday, but no full holiday/short session calendar; expired holiday maturity generally pending |
| Backup not atomic across SQLite/Git/filesystem | Low | Documented; stop writes for consistent restore point, backup remote vault externally |

---

## 6. Strengths

1. **Methodological rigor**: Block inference, purged walk-forward, DSR/PBO, no temporal leakage — rare in retail tools.
2. **Honest limitations**: 17 documented limitations with exit criteria; negative results published (volatility estimators, calibration).
3. **Zero dependencies**: No supply chain risk; full control over every formula.
4. **Dual-truth architecture**: SQLite for atomicity, Obsidian for human readability and graph.
5. **Security by default**: Auth on writes, scoped keys, audit log, opt-in live connectors.
6. **Comprehensive testing**: 330 tests, contract checks, WCAG AA, E2E smoke.
7. **Documentation culture**: ADRs, audits, benchmarks, runbooks, maintenance guides.
8. **Research integrity**: Promotion forbidden by design; failures preserved in research base.

---

## 7. Opportunities

1. **Insider transactions**: SEC EDGAR is free, no API key, official source. Direct integration feasible.
2. **Political disclosures**: US Congress (House Clerk + Senate eFD) and French HATVP open data both free and official.
3. **Market movers**: NASDAQ API free, no key; FMP free tier already in `.env.example`.
4. **Cross-referencing**: Evidence registry exists but not wired; can connect to new data sources.
5. **Score validation**: With insider/political data, composite score can finally be validated (L13).

---

## 8. Conclusion

Méridien is a **well-engineered, methodologically rigorous, honestly documented** research terminal. The V8 mission is to **extend** it with missing V7 domains while preserving its architectural integrity and methodological standards.

**No destructive changes are needed.** The existing foundation is strong. The work is additive: new ingestion connectors, new database tables, new UI pages, new API endpoints — all following the established patterns (circuit breakers, idempotent persistence, HUMAN blocks, auth scopes).

---

*Audit completed 2026-12-14. Next: Phase 2 — Research (REPOSITORY_INTELLIGENCE.md).*


## Mise à jour — 2026-12-14, tranche 5.1

La tranche 5.1 ajoute les déclarations SEC et une navigation regroupée. Ce résultat ne transforme pas les audits initiaux en certification de production. Politique/movers/croisements et audit visuel restent ouverts.


## État après intégration V8

Cet audit initial décrit le point de départ, pas un inventaire actuel figé.
Le nouvel état vérifié est dans `IMPLEMENTATION_STATUS.md` : insider, catalogue
politique/import US, mouvements locaux, croisements et laboratoire ont été intégrés.
Leurs limites live/internationales restent ouvertes. Livraison : `docs/V8-DELIVERY.md`.


## Continuation SEC — 2026-12-14

Revue SEC : les défauts de lecture non bornée, contact/cache globaux et budget global absent ont été corrigés. Vérification complète 352 tests verts ; réseau SEC réel toujours non certifié.


## Reprise persistante SEC — 2026-12-14

La perte de priorité de rotation au redémarrage est corrigée par la migration additive 010. Vérification complète : 356 tests verts. La reprise de priorité ne clôt pas la dette de registre par dépôt ni la validation financière live.


## Métadonnées SEC — 2026-12-14

Traçabilité temporelle améliorée : transaction, dépôt, acceptation SEC et récupération locale sont distincts (011). Les lignes historiques restent null sans nouvelle observation. Pas encore de registre de tous les dépôts ni d’attestation point-in-time. 360 tests verts ne remplacent pas une validation financière live.


## Registre SEC — 2026-12-14

Le registre indépendant par accession existe maintenant sous forme d’historique d’observations (012), sans lien obligatoire avec une transaction financière. Échecs totaux et zéro ligne conservés après job, écriture atomique testée. Pas de preuve d’exhaustivité : pas d’écriture avant requête, historique limité, pas de consolidation. 367 tests verts, réseau simulé.


## Diagnostic SEC — 2026-12-14

Le registre 012 est maintenant consultable sans SQL via une API admin contrôlée (scope admin:jobs), avec états et compteurs bornés honnêtes. Pas de migration ou nouvelle dépendance. Pas d’indicateur global trompeur de couverture ou réussite. 371 tests verts ; les observations restent celles d’un collecteur non validé live ici.


## Provenance des croisements — 2026-12-14

La propagation croisée des métadonnées 011 a été vérifiée et corrigée, y compris l’exclusion des sources avant LIMIT. Une récupération inconnue ne reçoit plus la date de stockage comme substitut. 374 tests et quatre contrôles navigateur ciblés réussis ; aucune promesse de validité historique bitemporelle.


## Fiabilité movers — 2026-12-14

Les movers ne présentent plus updated comme collecte ; une paire ne devient pas attestée par la seule clôture courante. Débordements numériques et sources vides explicitement exclus. Contraste de liens rempli corrigé après axe. Vérification locale uniquement, 377 tests verts.


## Interface diagnostic SEC — 2026-12-14

Diagnostic SEC désormais utilisable dans l’administration sans SQL ou manipulation manuelle d’URL. Table remplie et faux échec testés ; comptage borné et absence d’exhaustivité visibles. Aucun enrichissement de finance réelle ou preuve de réseau live. Audit humain d’accessibilité toujours ouvert.


## Politique commune de provenance — 2026-12-14

Écart de politique de provenance corrigé : demo et démonstration hors préfixe seed passaient certains classements. Filtre commun maintenant exécuté avant LIMIT et sélection de date. Validateur d’attestation rejette tout unverified, pas seulement legacy. Cinq régressions ajoutées. Pas de certification implicite ou de fournisseur validé.


## File SEC durable — 2026-12-14

Le principal manque de reprise avant stockage du lot est réduit : les dépôts connus sont commités en file avant récupération archive/XML et repris après crash testé. Pas de reconstruction imaginaire des observations perdues, pas de collecte complète certifiée. Trois échecs imposent revue sans supprimer le travail.389tests verts.


## Revue administrative de file SEC — 2026-12-14

La file durable est maintenant exploitable sans SQL : lecture bornée et reprise administrative explicitement confirmée, audit strict et verrou optimiste. Aucun effacement, action financière ou activation réseau. 395tests verts et navigateur rempli4/4. La revue humaine reste une action réelle de l’opérateur, pas une certification automatique.


## Diagnostic de rétention — 2026-12-14

Capacité/ancienneté désormais observables par CLI sans modifier les données : photographie logique SQLite et échantillons bornés, traces liées au travail inachevé identifiées. Pas d’autorisation de suppression déduite de l’âge. Le choix des durées et la conformité ne sont pas résolus par un compteur.400tests verts.


## Respect des baux à la reprise — 2026-12-14

Reprise scheduler sécurisée : recoverInterruptedJobs décide sous BEGIN IMMEDIATE et ne retire plus un bail futur ou illisible ; deferred_count rend les refus visibles. Un bail absent/expiré permet le classement recovered, avec rollback sur erreur. Trois tests52 (dont deux connexions SQLite, pas deux processus OS) et fixture06 corrigée vers expiration réelle. Dernier verify:all403tests/23suites/0échec,syntaxe188/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Pas de garantie multi-worker/exactly-once : fencing, horloge et effets externes restent ouverts ; déploiement mono-instance recommandé. Après crash avec bail futur, prévoir une nouvelle reprise après expiration si scheduler désactivé. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md.


## Cycle de verrou scheduler — 2026-12-14

Acquisition alignée sur reprise : expiration illisible bloquée, pas assimilée à un abandon. Échec INSERT initial job_runs : libération du bail de notre owner et aucun handler démarré. tests53 ajoute trois tests (invalidité/expiration, registre refusé puis relance réussie, ancien owner ne supprime pas successeur). verify:all406tests/23suites/0échec,syntaxe189/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md complété. Crash entre acquisition et registre ou base indisponible peuvent laisser un bail jusqu’à expiration ; fencing/multi-processus non certifiés, mono-instance recommandé.


## Vérification entre processus OS — 2026-12-14

Les preuves de concurrence scheduler passent maintenant entre processusOS et non plus seulement connexions. Aucune promesse de certification multi-worker : expiration simulée dans le testcrash, absence fencing et effets externes restent limites explicites.409testsverts.


## Fencing SQLite et quota partagé SEC — 2026-12-14

Livrés : writeFence.js (AsyncLocalStorage+triggersTEMP sur mutations des tables main existantes hors job_locks), contrôle owner/génération/expiration/validité monotone. Scheduler renouvelle dès exécution et backoff, ne ressuscite pas bail expiré, refuse retries/succès après perte ; libération conditionnée génération. Migration014 ajoute quotaSEC partagé par base, autorisations150ms sans crédits/réservations futures ; adaptateur injecte db au client, stockage indisponible ferme les départs. SIGSTOP/SIGCONT avec expirationréelle et successeur refuse ancienwriter ; quota4processus testé à horloge contrôlée. Tests54 cinq scénarios×10répétitions=50/50 ; tests55 cinq contrôlesfence/horloge/quota/backoff. Finalverify416/23/0,syntaxe193/lint/contrats/build/smoke. Migration rollbackfixtures réindexées après premierfull5échecs. Aucun nouveaupaquet/live/baseutilisateurmigrée. Sauvegardeavantmigration014. Limites : seules connexions/schema connus et handlersscopés protégés ; fichiersvault/effetsdistants/clientsSECsansquotaDb/interbases/IP restent hors garantie, donc mono-instanceproductionrecommandé. Voir docs/SCHEDULER-FENCING-AND-QUOTA.md.
