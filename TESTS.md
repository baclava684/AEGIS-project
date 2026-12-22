# TESTS.md — Stratégie de test & seuils de qualité

## AEGIS (2026-12-22)

- Tests 122 à 128 : décision, risque, simulation, registre et étude, API, identité, méthodes open source.
- Test 129 : navigation, écran de lancement, isolation, dossier de données, synchronisation groupée.
- Application de bureau réelle : `tests/browser/desktop-app.cjs` (16 parcours, dont calculs et sauvegarde dans l'application installée), rejoué sur les paquets installés par `.github/workflows/desktop.yml`.
- Contrôle navigateur optionnel : `tests/browser/aegis-pages.cjs` (36 pages, 1440 et 390 px, sombre et clair, axe WCAG 2.2 AA,
  puis ordre, refus, annulation, suspension, arrêt, reprise, politique, activation). À lancer sur une **copie** de la base.
- Preuve : `docs/verification/aegis-pages-browser.json`.

## Commandes

```bash
npm ci                # Installer les outils de développement verrouillés (une fois par checkout)
npm test              # Suite complète node:test (tests/*.test.js)
npm run test:coverage # Suite complète + couverture (seuils : 92 % lignes, 80 % branches, 92 % fonctions ; inclus dans verify:all)
npm run test:watch    # Relance à chaque modification (node --watch --test)
npm run test:simulation # Tests ciblés simulateur + validation + gouvernance
npm run benchmark:algorithm # Benchmark synthétique déterministe ancienne règle vs moteur v2
node scripts/benchmark-robustness.js   # Robustesse multi-DGP multi-graines (inférence par blocs)
node scripts/benchmark-real-data.js --download  # Banc sur données réelles (CSV MIT, non commité)
node scripts/experiment-volatility.js  # Comparaison d'estimateurs de volatilité (walk-forward)
node scripts/experiment-signal.js      # Valeur prédictive du tilt de score composite (IC, exactitude équilibrée)
npm run discover                     # Étude de découverte reproductible (CLI, recherche historique seule)
npm run benchmark:discovery          # Banc du moteur de découverte (variables, échelle, caches, calibration)
npm run benchmark:simulation           # Banc synthétique du simulateur événementiel (walk-forward, coûts, régimes)
npm run check:syntax  # Syntaxe JS, JSON-LD, zéro CDN dans meridien.html, zéro localhost navigateur
npm run check:lint    # ESLint : variables inutilisées et erreurs statiques sélectionnées (pas de vérification de types)
npm run check:client   # src/web/appClient.js = assemblage de src/web/client/*.js (npm run build:client)
npm run check:contracts # Contrats WCAG 2.2 AA, budgets poids, docs obligatoires
npm run check:bias      # Audit de biais : aucune anticipation (indicateurs, Alpha158) — ADR-018
npm run build         # Artefacts dist/ + manifeste SHA-256 + vérification budgets
npm run smoke         # Parcours HTTP E2E complet (accueil → 401 puis analyse authentifiée → prévisions → rapport → journal → administration → /health)
npm run verify:all    # Enchaîne syntax + lint + contracts + tests (couverture) + build + smoke
```

## Périmètre couvert

| Fichier de test | Ce qui est prouvé |
|---|---|
| `tests/01-migrations.test.js` | Migrations 001→007 `up → down → up`, registre quantitatif, clés étrangères et réparation de variantes incomplètes de 003. `004.down` conserve volontairement les corrections ; la descente 003 retire des colonnes et n'est pas une sauvegarde des données. |
| `tests/02-vault.test.js` | Double exécution de `syncAllFromDb` → **zéro doublon** ; édition dans `<!-- HUMAN:START -->` préservée **octet pour octet sur 3 cycles de sync** ; conflit sur bloc `AUTO` détecté et journalisé dans `00_Inbox/conflicts/` ; backup Git + contrôle d'intégrité SHA-256 ; file persistante `vault_queue` rejouée après déverrouillage. |
| `tests/03-pipeline-engine.test.js` | Lecture obligatoire du vault **avant** prévision (prouvée par log + `artifacts.stages.context.vault_read === true`) ; validation P10 < P50 < P90, invalidation, étiquettes `[FAIT]/[ESTIMATION]/[HYPOTHÈSE]` ; rejet des recommandations invalides ; horizon invalide (type/énum) refusé avant toute écriture DB ou vault. |
| `tests/04-discord.test.js` | Contributeur `n = 5` → `reliability_tier = 'insufficient_sample'`, `is_reliable = false`, `layer_weight = 0` ; contributeur `n = 25` → score bayésien calculé ; rejet des messages sans prix de référence ; garde-fou Discord > 35 % sans corroboration couche dure → rétrogradation en `surveiller`. |
| `tests/05-learning-and-report.test.js` | Résolution avec provenance de clôture attestée, leçon, seuil de recalibration, scorecard et validateur de rapport (≥ 1 200 mots, 9 sections, rejet des platitudes). |
| `tests/06-resilience-and-api.test.js` | Coupure source externe → ouverture circuit breaker + `/health` en mode `degraded` listant la source HS ; simulation d'un job tué en cours (`status = 'running'`) → reprise automatique au redémarrage sans doublon ; contrôle des scopes API (`401`/`403`/`200`), honeypot et rate-limit `/api/v1/access-requests` ; génération de stratégie contrainte ; outils MCP. |
| `tests/07-security-regressions.test.js` | **Régressions de sécurité & intégrité** : `filename`/`folder`/entrée d'index sortant du vault → `VAULT_PATH_ESCAPE`, rien écrit ni mis en file ; double résolution (forecast et Discord) → `already_resolved`, compteurs du contributeur et leçons non doublés ; `outcome_price` NaN/négatif/nul → 400 ; ingestion Discord sans auteur/texte ou source inconnue → refusée sans écriture ; ré-analyse à J+0 d'une prévision **résolue** → nouvel identifiant horodaté, ligne résolue intangible, upsert idempotent sur prévision ouverte ; `scheduler.start()` planifie les 18 jobs de `JOB_SPECS`, `timeoutMs` signalé sans annuler le handler, verrou conservé jusqu’à sa fin, `job_runs` borné ; circuit breaker `HALF_OPEN` = une seule sonde ; `X-Forwarded-For` ignoré par défaut (429 sur la 6e requête), seaux périmés évacués, job en échec → HTTP 500 ; `.env` chargé sans écraser l'environnement ; serveur MCP stdio : démarrage refusé sans clé ni effet de bord (aucune base/vault), clé invalide refusée avant bootstrap, notifications ignorées, `initialize`/`tools/list`/`tools/call` répondus. |
| `tests/08-vault-rest-mode.test.js` | **Mode 2 (serveur REST simulé, un écrivain)** : invariants fonctionnels sans montage du vault (aucun dossier local, double sync sans doublon, bloc `HUMAN` préservé, conflit distant, file rejouée après redémarrage du plugin sur le même port) ; normalisation des chemins ; sélection de mode (`rest` exige une URL, `auto` ne bascule qu'avec URL + clé). |
| `tests/09-live-ingestion.test.js` | Parseurs purs (CSV cours, JSON `chart`, dates RFC/ISO RSS/Atom, flux JSON dividendes/résultats) ; marqueurs AUTO/HUMAN encodés dans un flux RSS neutralisés avant persistance ; adaptateurs réseau avec `fetch` simulé (HTTP non OK, timeout, jeton) ; les adaptateurs live ne sont utilisés que si `ENABLE_LIVE_FETCH=true` ; persistance idempotente des cours, news, dividendes et résultats. |
| `tests/10-discord-sync.test.js` | Export JSON autorisé (formats tableau et DiscordChatExporter) ingéré de façon idempotente ; bot officiel avec API mockée et curseur incrémental ; résolution automatique des signaux échus ; job `discord_ingest` silencieux sans configuration, actif avec export, dégradé si l'export est introuvable ; message Discord contenant des marqueurs AUTO/HUMAN neutralisé, double sync et intégrité du vault conservées. |
| `tests/11-api-hardening.test.js` | En-têtes de sécurité, CSP à nonce, routes SPA et 404 réel ; écritures `401` sans clé / `403` sans scope / `201` avec clé, mode démonstration explicite ; refus `text/plain` (public et mode démo) en plus des formulaires `application/x-www-form-urlencoded` ; session cookie `HttpOnly`/`SameSite=Strict`, CSRF exigé, révocation immédiate ; pagination stricte ; journal (CRUD idempotent + note vault `15_Journal/`) ; workflow d'administration (approbation → clé à moindre privilège délivrée une seule fois, refus, révocation, audit) ; opérations vault ; drapeau de revue humaine. |
| `tests/12-spa-pages.test.js` | Client SPA exécuté hors navigateur (harnais DOM minimal + vrai serveur) : les pages se rendent sans erreur (dont données, alertes, dividendes, mouvement, assistant et les vues V8) ; console d'administration de bout en bout (connexion, approbation, clé affichée une seule fois, confirmation avant révocation, révocation, déconnexion) ; pages V8 rendues aussi en anglais via le sélecteur de langue (insider, politique, movers, cross-ref, recherche, admin). |
| `tests/13-scheduler-calendar.test.js` | Cadences calendaires (ADR-009) : conversions heure locale ↔ UTC en heure d'hiver et d'été, 18 fenêtres documentées respectées (cours 09:00-17:35 ouvrés, Discord 07:00-23:00, quotidien/hebdomadaire, week-end ignoré, dimanche 18:00 vs lundi 07:00), `start()` arme les 18 jobs puis réarme après exécution, `runJob()` ignore les fenêtres. |
| `tests/14-mcp-stdio.test.js` | Serveur MCP stdio sur une base isolée : `initialize` (nom, capacités), `tools/list` (6 outils, noms et scopes exacts), outil inconnu `-32000`, prévision inexistante `404`, méthode inconnue `-32601`, arguments hors schéma (enum/requis) `-32602` avant le métier, `list_open_forecasts` JSON, aucune réponse aux notifications ; clé inconnue → code 2. |
| `tests/15-mcp-scopes.test.js` | Scopes réellement appliqués par le transport stdio : `read:data` lit mais reçoit `-32002` pour `write_vault_note` et `get_company_context` ; `write:analyses` atteint le métier (`404`/`400`) mais reste bloqué sur `write:vault` ; démarrage refusé sans clé, clé révoquée refusée (code 2), clé admin de démonstration opérationnelle. |
| `tests/16-financial-integrity.test.js` | Date et attestation de clôture, invalidation de preuve, import transactionnel, exclusion de la calibration non vérifiée, DST/semaines, extraction Discord et provenance des stratégies, métriques et rapport sans substitutions fictives. |
| `tests/17-vault-integrity.test.js` | Reconstruction et renommage d'index, doublons/liens/alias, intégrité `HUMAN`, symlinks, concurrence locale et backup ; marqueurs injectés neutralisés et préfixe/milieu/suffixe hors blocs préservés ; verrou malformé périmé récupéré sans voler un verrou récent ; serveur REST simulé. |
| `tests/18-production-and-backup.test.js` | Configuration de production, refus démo/legacy, clé et révocation, sauvegarde SQLite/WAL, vérification, restauration, snapshots distincts et mode REST dégradé simulé. |
| `tests/70-transaction-recovery.test.js` | Rollback résolution/pipeline, outbox de leçon et rejeu concurrent, conservation du verrou tant que le handler ayant dépassé son timeout n'a pas fini. |
| `tests/20-algorithm-core.test.js` | Socle v2 : quantiles/Student-t/EWMA, Platt et courbe de fiabilité, calibration d'intervalle (asymétrie, régime, cible de couverture bornée), absence de fuite temporelle, prévision P10–P90 cohérente, HRP et contraintes réellement faisables, recalibration n≥30 normalisée, coûts de rééquilibrage (dont ratio d'Omega), exposition du modèle dans le pipeline, épinglage de l'EWMA λ=0,965 partagé. **Prédation Vibe-Trading (MIT)** : omega (définitions et bornes), inverse-volatilité et ERC (convergence, égalisation des contributions, repli sur covariance dégénérée), taux de diversification (≥ 1, = 1 en corrélation parfaite), hystérésis de Schmitt dans `detectMarketRegime` (6 cas : bande morte, jamais entré, sorti, seuil ponctuel, drawdown, indéterminé). |
| `tests/71-review-regressions.test.js` | Host malformé et erreurs masquées ; fenêtres de rate-limit ; migration et événements de dividendes ; macro persistée ; failover Yahoo, couverture et santé ; bootstrap et arrêt ordonné. |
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
| `tests/72-quantitative-research.test.js` | Catalogue OHLCV et features cross-sectionnelles, fenêtres et cutoff, DSL symbolique fermé, random/TPE/successive halving, FDR/DSR/PBO, labels non chevauchants, validation des dates strictement chronologiques (ordre, doublons, date civile), walk-forward purgé et holdout, coûts, persistance des essais, sélection des 10 000 lignes récentes, contrôle API ; scheduler opt-in (300 clôtures rejetées, 301 acceptées) et aucune promotion automatique. |
| `tests/35-event-simulation.test.js` | Simulateur événementiel : décision à la clôture et exécution à l'ouverture suivante ; market/limit/stop ; frais et slippage ; participation au volume ; partiels et GTC ; cash jamais négatif ; kill-switch ; historique causal figé ; baselines et comparaison ; utilitaire `momentumScore` (fenêtre de skip, historique insuffisant et paramètres invalides). |
| `tests/36-research-validation.test.js` | Protocoles de recherche : empreinte des données, splits chronologiques avec embargo, walk-forward et chaînage OOS, sensibilités paramètres/coûts, ablation, régimes, bootstrap par blocs, run cards ; régressions du harnais (série désordonnée, direction nulle). |
| `tests/37-forecast-tracker.test.js` | Registre de prévisions append-only : hypothèses/incertitude/limites obligatoires, chaîne SHA-256, résolution sans look-ahead, évaluation, persistance atomique ; preuves Obsidian/Discord non fiables, secrets masqués et citations vérifiables. |
| `tests/73-discovery-data-features.test.js` | Canonicalisation, doublons/dates, étiquettes forward, **cible alignée sur le lag d'exécution**, couverture, registre scellé de 93 variables, **non-anticipation prouvée** (troncature du futur), matrice cross-sectionnelle. |
| `tests/74-discovery-statistics-validation.test.js` | Newey-West, FDR BH/BY, PSR/DSR, PBO, White reality check, purge/embargo des plis, holdout à usage unique, modèles (ridge/forêt/boosting reproductibles). |
| `tests/75-discovery-search-symbolic-store.test.js` | Espace de recherche versionné et reproductible, successive halving, NSGA-II, recherche aléatoire dédupliquée, expressions/GP protégées, store (dédup, échecs conservés, checkpoints, holdout réservé), permissions d'agent. |
| `tests/76-discovery-engine-integration.test.js` | Calibration : 0 validation sur monde sans signal, validation sur signal injecté ; holdout unique même après échec ; compteurs distincts (généré ≠ lancé ≠ terminé ≠ validé) ; lineage run/jeu/hypothèse/artefact ; reproductibilité ; invariance de permutation ; **cible/purge alignées sur l'exécution** ; **identité du protocole (coûts/fenêtres)** ; **fenêtre de validation strictement postérieure à la recherche** ; aucune ligne de holdout dans les plis. |
| `tests/77-discovery-cli.test.js` | Étude CLI de bout en bout (rapport, summary.json, base de recherche cohérente), essai à blanc sans artefact, holdout non consommé sans candidat validé. |
| `tests/22-desktop-fullscreen.test.js` | Lancement Unix avec faux navigateur : profil dédié créé et transmis même avec espaces, options de maximisation et `--start-fullscreen`, URL et port corrects, sans mode kiosque ; sous Windows, délégation PowerShell, détection du navigateur Chromium par défaut (notamment Brave), activation de sa fenêtre et envoi du **F11 natif**, sans mode kiosque. |
| `tests/63-vault-organisation.test.js` | **Organisation du vault (§5.11)** : `00_Home/` additif (16 dossiers historiques et chemins inchangés), accueil + 8 cartes de contenu et 11 modèles créés via `upsertNote`/création unique, tous les wikilinks résolus, frontmatter standard ; double sync = cartes et modèles identiques octet pour octet, zéro doublon ; blocs `HUMAN` d'une carte et d'un modèle édités préservés octet pour octet (y compris après régénération) ; carte au bloc `HUMAN` invalide signalée sans écriture ; audit `vault:audit` détectant lien cassé, orpheline, frontmatter absent/incomplet, doublons d'`id`/titre, note vide, sans aucune écriture (empreinte du vault inchangée, CLI code 0). |
| `tests/78-repo-hygiene.test.js` | Contrats de dépôt : parité chemins OpenAPI ↔ routes `/api/v1` du serveur, clés i18n FR/EN identiques et utilisées, zéro texte français codé en dur hors `t()` dans le client SPA, `.env.example` sans clé dupliquée et démo locale/hors ligne par défaut, `LICENSE` MIT + champ `package.json`, préfixes de suites uniques, moteurs expérimentaux `discovery`/`simulation` jamais importés par le cœur de production. |

**Dernière mesure au 2026-12-14** : `npm run verify:all` → **330 tests, 0 échec**, syntaxe, ESLint, contrats, build et smoke OK (environ 72 s dans cet environnement). Les intégrations réseau, Discord et Obsidian REST sont testées par fixtures ou serveurs simulés, **pas** par connexion à un compte ou fournisseur réel. Un smoke local réussi n'atteste ni les données de marché ni un déploiement de production. Le point de mesure antérieur de 327 tests (2026-12-03) est historique.

## Seuils bloquants

- 100 % des tests passants (0 échec, 0 skip silencieux).
- Contrastes WCAG 2.2 AA ≥ 4,5:1 vérifiés mathématiquement.
- `meridien.html` < 700 Ko brut, CSS gzip < 25 Ko, JS gzip < 60 Ko.

`npm run lint` exécute `check:syntax` puis ESLint. ESLint couvre les variables inutilisées et un ensemble ciblé d'erreurs statiques ; aucune vérification de types n'est activée pour le moment.

## V8 — tranche insider et navigation (2026-12-14)

- `npm ci` : installation réussie, audit npm 0 vulnérabilité signalée.
- `node --test tests/12-spa-pages.test.js tests/38-insider.test.js` : 6 tests réussis.
- `npm run verify:all` : syntaxe, ESLint, contrats, **334 tests / 0 échec**,
  build avec budgets OK et `Smoke E2E OK` (résultat de la tranche 5.1).
- Couverture ajoutée : balises propriétaires SEC réelles, nombres/NULL, co-déclarants,
  dérivés, identité de ligne, index réseau simulé, 403, contact obligatoire,
  persistance idempotente, filtres/pagination et dates invalides (400), scope MCP
  refusé et lecture auditée, erreurs/complétude ingestion, page vide, menus
  exclusifs, Échap et fermeture au déplacement du focus.
- Les tests utilisent des fixtures synthétiques explicitement identifiées.
  Ils ne valident pas l’exactitude d’un dépôt réel ni la disponibilité EDGAR.
- Les contrats automatisés ne remplacent pas un audit WCAG complet ou visuel.

## V8 — intégration politique/movers/croisements/recherche (2026-12-14)

Résultat final exécuté : `npm run verify:all`, **342 tests, 0 échec**, syntaxe
(168 fichiers JS), ESLint, contrats, build/budgets et smoke HTTP réussis.
Le smoke inclut `/insider`, `/politique`, `/movers`, `/cross-ref`,
`/cross-ref/AIR.PA`, `/recherche` et les nouvelles lectures API.

Ajouts : `tests/39-political.test.js` (CSV, sources, dates, NULL, bornes, atomicité,
retrait catalogue et limite de taille), `40-movers` (calculs/exclusions),
`41-crossref` (symboles exacts/dates/JSON/absence de causalité), `42-intelligence-api`
(import admin, refus lecteur, CSRF session, audit, API et MCP). Les tests DOM
incluent les nouveaux parcours et le laboratoire après connexion.

`npm run check:browser` exécuté avec des outils installés temporairement :
20 combinaisons sur Chromium, 1440/390 px, clair/sombre, zéro erreur JS,
zéro débordement global et zéro violation axe détectée. Entrée/Échap, formulaires,
menu et laboratoire authentifié contrôlés. Résultat :
`docs/verification/v8-browser.json`. Aucun lancement d’expérience réelle nécessaire
pour le contrôle navigateur. Les limites sont détaillées dans `docs/V8-VERIFICATION.md`.

OpenAPI 3.1 validé via Swagger Parser installé hors dépôt : **50 chemins**.
Ce contrôle a aussi corrigé des descriptions inline YAML ambiguës préexistantes.
Aucune nouvelle dépendance runtime n’a été ajoutée.

## SEC — résilience après intégration V8 (2026-12-14)

Dernière chaîne complète `npm run verify:all` : **352 tests / 0 échec**, syntaxe
170 fichiers JS, ESLint, contrats, build/budgets et smoke HTTP réussis.
`tests/43-sec-resilience.test.js` ajoute 10 tests : isolation/quota, flux borné,
annulation/timeout, cache et métadonnées, budget partiel, rotation de la watchlist.
Un serveur HTTP éphémère vérifie l’annulation effective avec le fetch natif ;
aucun accès SEC réel n’est déduit de ce test local. UI inchangée dans cette tranche.
Voir `docs/SEC-RESILIENCE.md` pour les limites et le périmètre exact.

## SEC — reprise persistante (2026-12-14)

Dernière vérification complète : `npm run verify:all`, **356 tests / 0 échec**,
syntaxe 172 fichiers JS, lint, contrats, build et smoke HTTP réussis.
Suite 44 : quatre tests, dont lecture SQLite dans un second processus Node puis
nouvel adaptateur, validation et isolation, rollback/replay préservant les cours,
modification de watchlist et erreur d’écriture. Aucun réseau SEC réel utilisé.
Détails dans `docs/SEC-CHECKPOINTS.md` ; UI et OpenAPI inchangés.


## Métadonnées SEC — 2026-12-14

Dernière vérification : `npm run verify:all`, 360 tests / 0 échec, syntaxe 174 fichiers JS, lint/contrats/build/smoke réussis. Suite 45 : quatre tests calendrier/fuseau, alignement des métadonnées SEC, propagation par l’adaptateur et migration réversible préservant les lignes. Suite 38 : enrichissement idempotent, non-écrasement et assertions HTTP. Aucun réseau SEC réel ni nouveau test navigateur.


## Registre SEC — 2026-12-14

Dernier verify:all final : 367 tests / 23 suites / 0 échec, syntaxe 176 JS, lint/contrats/build/smoke réussis. Suite 46 : sept tests de parcours mixte, relecture/historique, handler scheduler sur échec total, atomicité et transaction englobante, budget, annulation, provenance/migration et réouverture sur disque. Rollbacks historiques 01/21/44/45 adaptés. Pas de test live SEC ni nouveau navigateur.


## Diagnostic SEC — 2026-12-14

Dernier verify:all : 371 tests / 23 suites / 0 échec, syntaxe 178 fichiers JS, lint/contrats/build/smoke réussis. Suite 47 : quatre tests de lecture/compteurs/filtres, 5001 observations et plan SQLite, validation stricte, vrai HTTP admin/session/no-store et refus démo/reader. Smoke : diagnostic 401 puis 200. Swagger Parser : OpenAPI 3.1 valide, 51 chemins. Aucun nouveau test navigateur ou SEC live.


## Provenance des croisements — 2026-12-14

verify:all final : 374 tests / 23 suites / zéro échec, syntaxe 178 JS/lint/contrats/build/smoke. Suite 41 enrichie et assertions HTTP 38. Chromium 158/axe : quatre combinaisons de largeur/thème sur croisements peuplés de fixtures ; aucun problème détecté. Preuve docs/verification/crossref-dates-browser.json. Ce contrôle ciblé ne remplace pas la matrice V8 antérieure ou un audit humain.


## Fiabilité movers — 2026-12-14

Dernier verify:all : 377 tests / 23 suites / zéro échec, syntaxe 178 JS/lint/contrats/build/smoke. Tests movers 40 et HTTP 42 enrichis. Chromium/axe ciblé quatre combinaisons peuplées, formulaire sans pays 200 et zéro erreur/violation/débordement. Preuve docs/verification/movers-provenance-browser.json. Défaut de contraste sombre reproduit puis corrigé sans exclusion de règle.


## Interface diagnostic SEC — 2026-12-14

Dernier verify:all 377 tests/23 suites/0 échec. Harnais SPA 12 enrichi avec diagnostic admin vide/filtré et support browser-like FormData(form). Contrôle optionnel tests/browser/sec-diagnostics.cjs : 5001 fixtures, 4 combinaisons rempli clair/sombre/mobile/bureau ; pagination/fenêtres/erreur/reprise/échappement/focus sur bureau clair. Preuve docs/verification/sec-diagnostics-ui-browser.json. Aucun live SEC ; zéro problème axe détecté ne remplace pas un audit humain.


## Politique commune de provenance — 2026-12-14

Dernier verify:all 382 tests/23 suites/0 échec, syntaxe180 JS/lint/contrats/build/smoke. Suite48 : cinq tests JS/SQL, garde-fous d’attestation, movers, exclusion crossref avant LIMIT et nouvelle connexion read-only. Aucun nouveau navigateur ou live. Les preuves browser antérieures gardent leur périmètre et ne sont pas recomptées.


## File SEC durable — 2026-12-14

Dernier verify:all389tests/23suites/0échec,syntaxe182JS/lint/contrats/build/smoke. Sept tests49 couvrent écriture avant réseau, SIGKILL/reprise, atomicité, revue3échecs, annulation, watchlist/down-up, stale ack et CIK contradictoire. Rollbacks historiques01/21/44/45/46 adaptés, suite43 passée en vrai SQLite mémoire. Aucun nouveau navigateur ni liveSEC.


## Revue administrative de file SEC — 2026-12-14

Dernierverify:all395tests/23suites/0échec,syntaxe184/lint/contrats/build/smoke. Six tests50 couvrent auditstrict/CAS/watchlist/lecturebornée/admin/CSRF/413UTF8/splitréseau/erreurmasquée. HarnaisSPA12 enrichi. Browseroptionnel sec-queue-review.cjs :4combinaisons sans violationaxe/overflow/erreur, workflowsconfirmation/clavier/reprise/audit/conflit surbureauclair. OpenAPI53 validé.


## Diagnostic de rétention — 2026-12-14

Dernierverify:all400tests/23suites/0échec,syntaxe187JS/lint/contrats/build/smoke. Cinq tests51 pour UTC/fuseau/invalides, absence seuil/table, borne et confidentialité, inspection readOnly/hash/schéma, vraie CLI/refus suppression/base non créée. Pas de nouveau navigateur, purge ou live ; OpenAPI inchangé à53 chemins.


## Respect des baux à la reprise — 2026-12-14

Reprise scheduler sécurisée : recoverInterruptedJobs décide sous BEGIN IMMEDIATE et ne retire plus un bail futur ou illisible ; deferred_count rend les refus visibles. Un bail absent/expiré permet le classement recovered, avec rollback sur erreur. Trois tests52 (dont deux connexions SQLite, pas deux processus OS) et fixture06 corrigée vers expiration réelle. Dernier verify:all403tests/23suites/0échec,syntaxe188/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Pas de garantie multi-worker/exactly-once : fencing, horloge et effets externes restent ouverts ; déploiement mono-instance recommandé. Après crash avec bail futur, prévoir une nouvelle reprise après expiration si scheduler désactivé. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md.


## Cycle de verrou scheduler — 2026-12-14

Acquisition alignée sur reprise : expiration illisible bloquée, pas assimilée à un abandon. Échec INSERT initial job_runs : libération du bail de notre owner et aucun handler démarré. tests53 ajoute trois tests (invalidité/expiration, registre refusé puis relance réussie, ancien owner ne supprime pas successeur). verify:all406tests/23suites/0échec,syntaxe189/lint/contrats/build/smoke. Aucun schéma/live/base utilisateur modifié. Rapport docs/SCHEDULER-RECOVERY-SAFETY.md complété. Crash entre acquisition et registre ou base indisponible peuvent laisser un bail jusqu’à expiration ; fencing/multi-processus non certifiés, mono-instance recommandé.


## Vérification entre processus OS — 2026-12-14

tests54/workerfixture : trois vrais testsentreprocessus4workers/concurrence, SIGKILL/reprise, timeout/handleractif. Troispasses initiaux puis10répétitions(30contrôles), pas ajoutés au total. verify:all409/23/0,syntaxe190/lint/contrats/build/smoke. Pasdenouveaubrowser/live. docs/SCHEDULER-PROCESS-VERIFICATION.md.


## Fencing SQLite et quota partagé SEC — 2026-12-14

Livrés : writeFence.js (AsyncLocalStorage+triggersTEMP sur mutations des tables main existantes hors job_locks), contrôle owner/génération/expiration/validité monotone. Scheduler renouvelle dès exécution et backoff, ne ressuscite pas bail expiré, refuse retries/succès après perte ; libération conditionnée génération. Migration014 ajoute quotaSEC partagé par base, autorisations150ms sans crédits/réservations futures ; adaptateur injecte db au client, stockage indisponible ferme les départs. SIGSTOP/SIGCONT avec expirationréelle et successeur refuse ancienwriter ; quota4processus testé à horloge contrôlée. Tests54 cinq scénarios×10répétitions=50/50 ; tests55 cinq contrôlesfence/horloge/quota/backoff. Finalverify416/23/0,syntaxe193/lint/contrats/build/smoke. Migration rollbackfixtures réindexées après premierfull5échecs. Aucun nouveaupaquet/live/baseutilisateurmigrée. Sauvegardeavantmigration014. Limites : seules connexions/schema connus et handlersscopés protégés ; fichiersvault/effetsdistants/clientsSECsansquotaDb/interbases/IP restent hors garantie, donc mono-instanceproductionrecommandé. Voir docs/SCHEDULER-FENCING-AND-QUOTA.md.
