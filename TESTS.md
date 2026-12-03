# TESTS.md — Stratégie de test & seuils de qualité

## Commandes

```bash
npm test              # Suite complète node:test (tests/*.test.js)
npm run test:simulation # Tests ciblés simulateur + validation + gouvernance
npm run benchmark:algorithm # Benchmark synthétique déterministe ancienne règle vs moteur v2
node scripts/benchmark-robustness.js   # Robustesse multi-DGP multi-graines (inférence par blocs)
node scripts/benchmark-real-data.js --download  # Banc sur données réelles (CSV MIT, non commité)
node scripts/experiment-volatility.js  # Comparaison d'estimateurs de volatilité (walk-forward)
node scripts/experiment-signal.js      # Valeur prédictive du tilt de score composite (IC, exactitude équilibrée)
npm run benchmark:simulation           # Banc synthétique du simulateur événementiel (walk-forward, coûts, régimes)
npm run check:syntax  # Syntaxe JS, JSON-LD, zéro CDN dans meridien.html, zéro localhost navigateur
npm run check:contracts # Contrats WCAG 2.2 AA, budgets poids, docs obligatoires (pas de vérification de types)
npm run build         # Artefacts dist/ + manifeste SHA-256 + vérification budgets
npm run smoke         # Parcours HTTP E2E complet (accueil → 401 puis analyse authentifiée → prévisions → rapport → journal → administration → /health)
npm run verify:all    # Enchaîne check:syntax + check:contracts + test + build + smoke
```

## Périmètre couvert

| Fichier de test | Ce qui est prouvé |
|---|---|
| `tests/01-migrations.test.js` | Migrations 001→006 `up → down → up`, clés étrangères et réparation de variantes incomplètes de 003. `004.down` conserve volontairement les corrections ; la descente 003 retire des colonnes et n'est pas une sauvegarde des données. |
| `tests/02-vault.test.js` | Double exécution de `syncAllFromDb` → **zéro doublon** ; édition dans `<!-- HUMAN:START -->` préservée **octet pour octet sur 3 cycles de sync** ; conflit sur bloc `AUTO` détecté et journalisé dans `00_Inbox/conflicts/` ; backup Git + contrôle d'intégrité SHA-256 ; file persistante `vault_queue` rejouée après déverrouillage. |
| `tests/03-pipeline-engine.test.js` | Lecture obligatoire du vault **avant** prévision (prouvée par log + `artifacts.stages.context.vault_read === true`) ; validation P10 < P50 < P90, invalidation, étiquettes `[FAIT]/[ESTIMATION]/[HYPOTHÈSE]` ; rejet des recommandations invalides. |
| `tests/04-discord.test.js` | Contributeur `n = 5` → `reliability_tier = 'insufficient_sample'`, `is_reliable = false`, `layer_weight = 0` ; contributeur `n = 25` → score bayésien calculé ; rejet des messages sans prix de référence ; garde-fou Discord > 35 % sans corroboration couche dure → rétrogradation en `surveiller`. |
| `tests/05-learning-and-report.test.js` | Résolution avec provenance de clôture attestée, leçon, seuil de recalibration, scorecard et validateur de rapport (≥ 1 200 mots, 9 sections, rejet des platitudes). |
| `tests/06-resilience-and-api.test.js` | Coupure source externe → ouverture circuit breaker + `/health` en mode `degraded` listant la source HS ; simulation d'un job tué en cours (`status = 'running'`) → reprise automatique au redémarrage sans doublon ; contrôle des scopes API (`401`/`403`/`200`), honeypot et rate-limit `/api/v1/access-requests` ; génération de stratégie contrainte ; outils MCP. |
| `tests/07-security-regressions.test.js` | **Régressions de sécurité & intégrité** : `filename`/`folder`/entrée d'index sortant du vault → `VAULT_PATH_ESCAPE`, rien écrit ni mis en file ; double résolution (forecast et Discord) → `already_resolved`, compteurs du contributeur et leçons non doublés ; `outcome_price` NaN/négatif/nul → 400 ; ingestion Discord sans auteur/texte ou source inconnue → refusée sans écriture ; ré-analyse à J+0 d'une prévision **résolue** → nouvel identifiant horodaté, ligne résolue intangible, upsert idempotent sur prévision ouverte ; `scheduler.start()` planifie les 15 jobs, `timeoutMs` signalé sans annuler le handler, verrou conservé jusqu’à sa fin, `job_runs` borné ; circuit breaker `HALF_OPEN` = une seule sonde ; `X-Forwarded-For` ignoré par défaut (429 sur la 6e requête), seaux périmés évacués, job en échec → HTTP 500 ; `.env` chargé sans écraser l'environnement ; serveur MCP stdio : démarrage refusé sans clé, notifications ignorées, `initialize`/`tools/list`/`tools/call` répondus. |
| `tests/08-vault-rest-mode.test.js` | **Mode 2 (serveur REST simulé, un écrivain)** : invariants fonctionnels sans montage du vault (aucun dossier local, double sync sans doublon, bloc `HUMAN` préservé, conflit distant, file rejouée après redémarrage du plugin sur le même port) ; normalisation des chemins ; sélection de mode (`rest` exige une URL, `auto` ne bascule qu'avec URL + clé). |
| `tests/09-live-ingestion.test.js` | Parseurs purs (CSV cours, JSON `chart`, dates RFC/ISO RSS/Atom, flux JSON dividendes/résultats) ; adaptateurs réseau avec `fetch` simulé (HTTP non OK, timeout, jeton) ; les adaptateurs live ne sont utilisés que si `ENABLE_LIVE_FETCH=true` ; persistance idempotente des cours, news, dividendes et résultats. |
| `tests/10-discord-sync.test.js` | Export JSON autorisé (formats tableau et DiscordChatExporter) ingéré de façon idempotente ; bot officiel avec API mockée et curseur incrémental ; résolution automatique des signaux échus ; job `discord_ingest` silencieux sans configuration, actif avec export, dégradé si l'export est introuvable. |
| `tests/11-api-hardening.test.js` | En-têtes de sécurité, CSP à nonce, routes SPA et 404 réel ; écritures `401` sans clé / `403` sans scope / `201` avec clé, mode démonstration explicite ; session cookie `HttpOnly`/`SameSite=Strict`, CSRF exigé, révocation immédiate ; pagination stricte ; journal (CRUD idempotent + note vault `15_Journal/`) ; workflow d'administration (approbation → clé à moindre privilège délivrée une seule fois, refus, révocation, audit) ; opérations vault ; drapeau de revue humaine. |
| `tests/12-spa-pages.test.js` | Client SPA exécuté hors navigateur (harnais DOM minimal + vrai serveur) : les 15 pages se rendent sans erreur ; console d'administration de bout en bout (connexion, approbation, clé affichée une seule fois, révocation, déconnexion). |
| `tests/13-scheduler-calendar.test.js` | Cadences calendaires (ADR-009) : conversions heure locale ↔ UTC en heure d'hiver et d'été, 15 fenêtres documentées respectées (cours 09:00-17:35 ouvrés, Discord 07:00-23:00, quotidien/hebdomadaire, week-end ignoré, dimanche 18:00 vs lundi 07:00), `start()` arme les 15 jobs puis réarme après exécution, `runJob()` ignore les fenêtres. |
| `tests/14-mcp-stdio.test.js` | Serveur MCP stdio sur une base isolée : `initialize` (nom, capacités), `tools/list` (6 outils, noms et scopes exacts), outil inconnu `-32000`, prévision inexistante `404`, méthode inconnue `-32601`, `list_open_forecasts` JSON, aucune réponse aux notifications ; clé inconnue → code 2. |
| `tests/15-mcp-scopes.test.js` | Scopes réellement appliqués par le transport stdio : `read:data` lit mais reçoit `-32002` pour `write_vault_note` et `get_company_context` ; `write:analyses` atteint le métier (`404`/`400`) mais reste bloqué sur `write:vault` ; démarrage refusé sans clé, clé révoquée refusée (code 2), clé admin de démonstration opérationnelle. |
| `tests/16-financial-integrity.test.js` | Date et attestation de clôture, invalidation de preuve, import transactionnel, exclusion de la calibration non vérifiée, DST/semaines, extraction Discord et provenance des stratégies, métriques et rapport sans substitutions fictives. |
| `tests/17-vault-integrity.test.js` | Reconstruction et renommage d'index, doublons/liens/alias, intégrité `HUMAN`, symlinks, concurrence locale et backup ; serveur REST simulé. |
| `tests/18-production-and-backup.test.js` | Configuration de production, refus démo/legacy, clé et révocation, sauvegarde SQLite/WAL, vérification, restauration, snapshots distincts et mode REST dégradé simulé. |
| `tests/19-transaction-recovery.test.js` | Rollback résolution/pipeline, outbox de leçon et rejeu concurrent, conservation du verrou tant que le handler ayant dépassé son timeout n'a pas fini. |
| `tests/20-algorithm-core.test.js` | Socle v2 : quantiles/Student-t/EWMA, Platt et courbe de fiabilité, calibration d'intervalle (asymétrie, régime, cible de couverture bornée), absence de fuite temporelle, prévision P10–P90 cohérente, HRP et contraintes réellement faisables, recalibration n≥30 normalisée, coûts de rééquilibrage (dont ratio d'Omega), exposition du modèle dans le pipeline, épinglage de l'EWMA λ=0,965 partagé. **Prédation Vibe-Trading (MIT)** : omega (définitions et bornes), inverse-volatilité et ERC (convergence, égalisation des contributions, repli sur covariance dégénérée), taux de diversification (≥ 1, = 1 en corrélation parfaite), hystérésis de Schmitt dans `detectMarketRegime` (6 cas : bande morte, jamais entré, sorti, seuil ponctuel, drawdown, indéterminé). |
| `tests/21-review-regressions.test.js` | Host malformé et erreurs masquées ; fenêtres de rate-limit ; migration et événements de dividendes ; macro persistée ; failover Yahoo, couverture et santé ; bootstrap et arrêt ordonné. |
| `tests/21-diagnostics.test.js` | Diagnostics descriptifs (ADR-010) : volume anormal et rendement extrême en z robuste (MAD), contradiction entre couches, divergence prix/fondamentaux, tendance des résultats sur ≥3 publications, sous-valorisation conditionnée ; `applicable: false` au lieu de conclusions sans donnée, pureté (aucune mutation), six clés toujours présentes dans le pipeline et drapeaux ASCII persistés. |
| `tests/19-llm-engine.test.js` | Moteur LLM : **désactivé par défaut** (`enableLlm === false` sans variable d'environnement), routage des fournisseurs, repli sans réseau, normalisation des réponses, bornage du tilt de score. |
| `tests/23-quant-risk.test.js` | Port `quant/risk.js` (Vibe-Trading, MIT) : VaR/CVaR historiques et paramétriques, drawdowns, Monte Carlo GBM, queue EVT (GPD). |
| `tests/24-quant-timeseries.test.js` | Port `quant/timeseries.js` + tables de MacKinnon (statsmodels, BSD-3) : ADF, cointégration d'Engle-Granger, Granger, Durbin-Watson/Ljung-Box, White/Breusch-Pagan, VIF, AR(1) d'Ornstein-Uhlenbeck — reproduisent un **oracle statsmodels 0.15.0** à ~1e-9. |
| `tests/25-quant-performance.test.js` | Port `quant/performance.js` : TWR, Modified Dietz, XIRR — valeurs dorées calculées indépendamment. |
| `tests/26-quant-credit.test.js` | Port `quant/credit.js` : Altman, Merton, KMV, CDS, Vasicek, CS01. |
| `tests/27-quant-factormodel.test.js` | Port `quant/factormodel.js` : standardisation, WLS pondéré, IC de Spearman, moments, décomposition de risque d'Euler, dérive de style, attribution. |
| `tests/28-quant-fixedincome.test.js` | Port `quant/fixedincome.js` : conventions de day count, prix/YTM/durées/convexité/KRD/DV01, intérêts courus, Nelson-Siegel et Svensson. |
| `tests/29-quant-varbacktest.test.js` | Port `quant/varbacktest.js` : Kupiec, Christoffersen, couverture conditionnelle, zones de Bâle — oracles scipy. |
| `tests/30-quant-crossvalidation.test.js` | Port `quant/crossvalidation.js` : splits purgés/embargués (K-fold, groupes, walk-forward, combinatoire) et détection des violations d'embargo. |
| `tests/31-quant-options.test.js` | Port `quant/options.js` : BSM, Greeks, bornes sans arbitrage, inversion de volatilité implicite, barrières de Reiner-Rubinstein. |
| `tests/32-validation-engine.test.js` | Moteur de validation : métriques, bootstrap et permutation **par blocs** (les tests échouent si les blocs sont remplacés par des observations isolées), p-value exacte par énumération, générateurs de DGP déterministes, banc sans fuite temporelle, parseur de données réelles. |
| `tests/33-risk-model.test.js` | Validation VaR hors échantillon : couverture correcte sur rendements iid, **détection** d'un modèle inadéquat (volatilité qui change), **absence de fuite** (la VaR jugée en `t` n'intègre jamais le rendement de `t`), échantillons insuffisants → statut explicite, déterminisme. |
| `tests/34-strategy-constraints.test.js` | Contraintes de risque de `proposeStrategy` : une cible de drawdown plus serrée **réduit** le plafond de position (sens inversé avant le 2026-12-03) ; corrélation de sélection calculée sur les **dates communes** (un appariement par indice rapportait +1 là où la corrélation réelle est −1) ; plafond publié = plafond appliqué, avec limitation quand il a été relevé ; données non attestées → aucune métrique inventée. |
| `tests/35-event-simulation.test.js` | Simulateur événementiel : décision à la clôture et exécution à l'ouverture suivante ; market/limit/stop ; frais et slippage ; participation au volume ; partiels et GTC ; cash jamais négatif ; kill-switch ; historique causal figé ; baselines et comparaison. |
| `tests/36-research-validation.test.js` | Protocoles de recherche : empreinte des données, splits chronologiques avec embargo, walk-forward et chaînage OOS, sensibilités paramètres/coûts, ablation, régimes, bootstrap par blocs, run cards ; régressions du harnais (série désordonnée, direction nulle). |
| `tests/37-forecast-tracker.test.js` | Registre de prévisions append-only : hypothèses/incertitude/limites obligatoires, chaîne SHA-256, résolution sans look-ahead, évaluation, persistance atomique ; preuves Obsidian/Discord non fiables, secrets masqués et citations vérifiables. |
| `tests/22-desktop-fullscreen.test.js` | Lancement Unix avec faux navigateur : profil dédié créé et transmis même avec espaces, options de maximisation et `--start-fullscreen`, URL et port corrects, sans mode kiosque ; sous Windows, délégation PowerShell, détection du navigateur Chromium par défaut (notamment Brave), activation de sa fenêtre et envoi du **F11 natif**, sans mode kiosque. |

**État au 2026-12-03** : `npm test` → **274 tests comptés par node:test, 23 suites, 0 échec** (dernière exécution : 52 s).
Le nombre de tests et les résultats effectifs sont ceux affichés par `npm run verify:all`. Les intégrations réseau, Discord et Obsidian REST sont testées par fixtures ou serveurs simulés, **pas** par connexion à un compte ou fournisseur réel. Un smoke local réussi n'atteste ni les données de marché ni un déploiement de production.

## Seuils bloquants

- 100 % des tests passants (0 échec, 0 skip silencieux).
- Contrastes WCAG 2.2 AA ≥ 4,5:1 vérifiés mathématiquement.
- `meridien.html` < 700 Ko brut, CSS gzip < 25 Ko, JS gzip < 60 Ko.

`npm run lint` reste un alias de compatibilité pour `check:syntax` ; ce projet ne dispose pas actuellement de vérification statique de types ou de lint sémantique.
