# Notes de session — audit et travaux (2026-12-03)

Fichier de travail : progression, décisions, tâches restantes. Consolidé dans
`docs/AUDIT-2026-12-03.md` et `docs/BENCHMARKS.md` §7.

## État de départ vérifié (et non supposé)

- `npm test` : **200 tests, 23 suites, 0 échec**, 46,3 s (Node v22.22.3).
- `npm run benchmark:algorithm` : 12,0 s, reproduit **exactement** les chiffres
  documentés (seed 20261202) : couverture 64,66 %, interval score 65,7875.
- Dépôt : 1 seul commit (`e0eb9ec`, merge PR #17), ~18 079 lignes `src/`,
  7 665 lignes de tests, 0 dépendance runtime.
- Docs existants : `AUDIT-INITIAL`, `RESEARCH-SIX-REPOS`, `LICENSE-ANALYSIS`,
  `TARGET-ARCHITECTURE`, `PLAN-PRISE`, `BENCHMARKS`, `ALGORITHM`,
  `MAINTENANCE`, `LIMITATIONS-ROADMAP`, 10 ADR.

## Constats d'audit

Détail et mesures : `docs/AUDIT-2026-12-03.md` (A1 à A10). Résumé :

| # | Constat | État |
|---|---|---|
| A1 | `src/engine/quant/` (4 600 lignes) orpheline, non documentée | **partiellement corrigé** — `risk.js`/`varbacktest.js` en production via `riskModel.js` ; `timeseries.js`/`linalg.js` utilisés par l'expérience de volatilité |
| A2 | Textes de licence MIT / BSD-3 absents du dépôt | **corrigé** — `THIRD_PARTY_NOTICES.md` |
| A3 | `regimeMultiplier` : code mort (régimes inexistants) | **corrigé** — supprimé, test de non-régression |
| A4 | Benchmark sans observations indépendantes ; p-values invalides | **corrigé** — inférence par blocs (`validation/metrics.js`), banc de robustesse |
| A5 | « v2 bat l'ancienne règle » vrai sur un seul DGP | **documenté** — 10/12 graines sous régimes, 3/12 sous GARCH, 5/12 sous sauts |
| A6 | Sous-couverture « en régime calme » = artefact de graine | **documenté** — 77,5 % en moyenne sur 12 graines ; vrai défaut = transition non annoncée |
| A7 | Score composite jamais validé (`compositeScore = 0`) | **ouvert** — taux directionnel réel 45-47 % ; exige des données fondamentales horodatées |
| A8 | Couche 6 « sectorielle » = momentum du titre lui-même | **ouvert** — non validable sans données sectorielles |
| A9 | Moteur LLM actif par défaut (fuite de données vers des tiers) | **corrigé** — `ENABLE_LLM=false` par défaut |
| A10 | `buildMarketFeatures` en O(n² log n) | **corrigé** — 11,41 → 1,66 ms, sortie bit-identique |
| A11 | Contrainte de drawdown inversée (`proposeStrategy`) | **corrigé** — 5 % de drawdown max → plafond 21 % (45,5 % avant) |
| A12 | Corrélation de sélection appariée par indice, pas par date | **corrigé** — `alignedCorrelation` sur dates communes |
| A13 | Plafond de position publié ≠ plafond appliqué | **corrigé** — plafond effectif publié + limitation |
| A14 | Signal macro à période future accepté (anticipation) | **corrigé** — rejet des périodes futures ou non civiles |

## Résultats mesurés (2026-12-03)

### Robustesse — `scripts/benchmark-robustness.js` (12 graines × 3 DGP)
- Régimes : v2 72,07 ± 11,25 % / IS 74,40 ; ancien 63,64 ± 11,63 % / IS 79,55 ;
  v2 gagne 10/12, p(bloc) médiane 0,3696, significatif 1/12.
- GARCH : v2 80,80 ± 4,89 / 42,97 ; ancien 80,90 ± 5,88 / 42,84 ; v2 gagne 3/12.
- Sauts : v2 74,91 ± 7,21 / 60,58 ; ancien 75,73 ± 10,44 / 60,70 ; v2 gagne 5/12.
- Calibré (walk-forward) : stabilise la couverture sous régimes
  (78,70 ± 5,14 %) mais dégrade l'IS sous GARCH (47,38) et sauts (65,19).

### Données réelles — `scripts/benchmark-real-data.js` (498 titres, non chevauchant)
- H30 : v2 82,14 %, IS 28,399 ; ancien IS 30,837 ; ΔIS −2,3984, p 0,001.
- H90 : v2 82,53 %, IS 49,113 ; ancien IS 55,607 ; ΔIS −6,3455, p 0,1459.
- H180 : v2 84,19 %, IS 70,662 ; ancien IS 92,059 ; ΔIS −21,049, p 0,4545.
- Direction P50 : 46,47 / 47,09 / 45,32 % — inférieur au hasard.
- Calibration walk-forward réelle : ΔIS +0,023 (p 0,93) à 30 j ;
  −1,087 (p 0,53) à 90 j ; couverture 80,92 % / 82,14 %.

### Expérience estimateurs de volatilité — `scripts/experiment-volatility.js`
- 8 alternatives testées (EWMA 0,94/0,90, longue 780 j, réversion ρ 0,97/0,98,
  HAR-RV, GARCH, plancher) sur réel (30/180 j) et 3 DGP × 12 graines.
- **Aucun estimateur ne bat v2 de façon robuste** : les gains significatifs
  observés sur un DGP sont contredits sur les autres ou sur données réelles.
- Décision : estimateur v2 conservé. Replis comptés (HAR 653, autres 125-141).

### Modèle de risque — `src/engine/riskModel.js`
- VaR historique glissante (250 j, 95 %) + Kupiec / Christoffersen / couverture
  conditionnelle / zone supervisée ; exposée dans
  `methodology.risk_metrics.var_model_validation`.
- Gaussien iid : 58 dépassements / 1 250 (attendus 62,5), Kupiec p 0,55.
- Volatilité × 5 en cours d'échantillon : 90 / 1 250, Kupiec p 0,0008 → rejet.
- 5 tests, dont un test de non-fuite (un choc en `t` n'entre pas dans la VaR jugée en `t`).

### Performance
- `buildMarketFeatures` : 11,406 → 1,664 ms/appel (600 lignes) ; 35 jeux de
  variables épinglés, SHA-256 `19adeb93…3092` inchangé.
- Benchmark historique : 12,0 s → 3,3 s. Banc réel à configuration identique :
  H30 191,0 → 33,0 s ; H90 61,2 → 10,6 s ; H180 27,6 → 4,7 s (total 279,8 → 48,3 s).
- Le générateur de `validation/synthetic.js` est **identique bit à bit** à celui
  de `scripts/benchmark-algorithm.js` (vérifié par comparaison directe des
  6 titres, 1 072 séances, premier cours SYN1 = 137,481).

### Valeur prédictive du tilt de score composite — `scripts/experiment-signal.js`
- Réel (498 titres) : ΔIS +0,213 (p 0,097) à 30 j, +0,011 (p 0,97) à 90 j,
  +0,316 (p 0,50) à 180 j → aucun effet sur l'intervalle score.
- IC de rang tilt → rendement : +0,001 (p 0,97) / +0,043 (p 0,42) / +0,037
  (p 0,63) → aucun classement.
- Taux directionnel : +5,8 pts (p 0,0075) à 30 j, +11,1 pts (p 0,0039) à 90 j,
  mais l'exactitude équilibrée **s'inverse** sur les dates baissières
  (57,2 → 49,7 %) et la règle « toujours haussier » (59-66 %) domine tous les
  modèles.
- Synthétique sans momentum : IC moyen +0,005 / +0,016 / −0,000 ; exactitude
  équilibrée +1,7 / +2,2 / −2,4 pts → écarts de même ampleur sans signal.
- Conclusion : pas de valeur prédictive démontrée ; `compositeScore = 0` est
  justifié dans le banc ; aucune modification de production.

### Contraintes de risque des stratégies
- A11 : plafond de position demandé 21 / 23,33 / 35 / 45,5 / 45,5 % pour des
  cibles de drawdown de 5 / 10 / 15 / 25 / 35 % (avant : 45,5 / 45,5 / 35 /
  21 / 21 %).
- A12 : corrélation sur dates communes (−1 sur le cas construit) au lieu de
  l'appariement par indice (+1).
- A13 : plafond effectif publié (25 % quand 21 % demandés avec 4 positions) +
  limitation.
- `tests/34-strategy-constraints.test.js` : 3 tests, échouent contre le
  comportement antérieur.

### Suite de tests
- `npm test` : **231 tests, 23 suites, 0 échec** (200 à l'ouverture de session).
- `npm run check:syntax` : OK (107 fichiers JS + `meridien.html`).
- `npm run check:contracts` : OK (11 paires WCAG, 15 docs).

## Décisions

1. **Estimateur de volatilité v2 conservé** — aucune alternative ne gagne sur
   ≥ 2 terrains. Résultat négatif publié.
2. **Calibration non activée par défaut** — stabilise la couverture sous
   régimes, neutre sur données réelles, dégrade l'IS sous GARCH/sauts.
3. **LLM désactivé par défaut** — egress vers des tiers non authentifiés,
   tilt non reproductible, aucun gain mesuré. Réactivation = décision utilisateur.
4. **Code mort supprimé plutôt que réactivé** (A3) — pas de modification de
   modèle sans validation expérimentale.
5. **CSV réel non commité** — `data/external/` ajouté à `.gitignore` ; rapports
   JSON archivés dans `docs/benchmarks/`.
6. **Pas de LICENSE racine** — décision juridique de l'utilisateur.

## Tâches restantes

1. [ ] Resynchroniser `README.md`, `ARCHITECTURE.md`, `TESTS.md`,
       `RESEARCH-SIX-REPOS.md`, `LIMITATIONS-ROADMAP.md` (compteurs de tests,
       nouveaux modules, limites de robustesse).
2. [ ] Finir la lecture d'audit : `strategies.js`, `diagnostics.js`,
       `learning.js`, ingestion, db, scheduler, security, API/web.
3. [x] A7 : valeur prédictive du tilt mesurée (`experiment-signal.js`) —
       **négative** : IC nul, gain directionnel expliqué par la dérive du
       marché. Reste ouvert : un score composite fondé sur des données
       fondamentales et d'actualité horodatées (absentes du dépôt).
4. [ ] A8 : couche 6 — corriger seulement si des données sectorielles
       vérifiables deviennent disponibles.
5. [ ] Vérifier la recherche sur les 6 dépôts (comptages, architectures) et
       compléter `RESEARCH-SIX-REPOS.md`.
6. [ ] `npm run verify:all` complet après resynchronisation documentaire.
7. [ ] Audit final.

---

## Continuation 2026-12-03 — branche `arena/1e360d95-meridian-project`

### Terminé et vérifié

- Harnais de prévision : alignement par date effective, exclusions comptées,
  rejet des séries non chronologiques, contexte borné sans `rows`/`start`,
  direction nulle exclue des paires, régimes causaux ajoutés.
- `scripts/experiment-signal.js` : suppression de la lecture directe du futur ;
  réalisé rattaché depuis les enregistrements notés. Exécution synthétique de
  contrôle réussie.
- Nouveau simulateur événementiel indépendant (`src/engine/simulation/`) :
  exécution différée, coûts/liquidité, cibles/ordres, risque, métriques,
  baselines, walk-forward, OOS, sensibilités, ablation, régimes, bootstrap et
  run cards. Aucun ordre réel.
- Gouvernance : `forecastTracker.js` (registre chaîné, résolution contrôlée,
  évaluation, persistance atomique) et `evidence.js` (preuves non fiables,
  citations, masquage de secrets).
- Banc synthétique reproductible : `scripts/benchmark-simulation.js`, rapport
  `docs/benchmarks/event-simulation-synthetic.json`.
- Documentation : `EVENT-SIMULATION.md`, `FORECAST-GOVERNANCE.md`,
  `AUDIT-ADDENDUM-2026-12-03.md`, ADR-011/012, TESTS/README/MAINTENANCE/
  TARGET-ARCHITECTURE/LIMITATIONS/BENCHMARKS mis à jour.
- `npm run verify:all` : syntaxe 122 fichiers OK, contrats OK, **274 tests,
  23 suites, 0 échec**, build OK, smoke E2E OK.

### Reste à faire (non revendiqué)

- Exécuter le banc réel quand `data/external/all_stocks_5yr.csv` est disponible
  (absent ici) ; ne pas extrapoler les résultats synthétiques.
- Étendre le banc du simulateur à plusieurs DGP/graines et à un test de
  significativité entre stratégies, sans sélectionner le meilleur backtest.
- Alimenter le registre avec des prévisions réelles échues ; décider ensuite,
  sur preuves, d'une intégration au pipeline. Production inchangée.
- Revérifier les révisions/licences des six dépôts si une intégration de code
  est envisagée ; les documents existants restent la référence, mais cette
  session n'a pas recloné les dépôts externes.

---

## Mise à jour de maintenance — 2026-12-14

- `src/engine/research/validation.js` rejette maintenant les barres aux dates
  invalides, dupliquées ou non chronologiques ; test de régression ajouté.
- La couche de score `secteur` a été neutralisée dans le pipeline : le momentum
  individuel n'est plus présenté comme signal sectoriel ni transmis au score.
  Décision et critères de réactivation : `docs/adr/013-neutralisation-momentum-non-valide.md`.
- Un contrôle ESLint ciblé (`no-undef`, variables inutilisées et erreurs
  statiques sélectionnées) a été ajouté avec `eslint` et `globals` en dépendances
  de développement, verrouillées par `package-lock.json`. La CI installe via
  `npm ci` avant `verify:all`.
- Le contrôle a également exposé un export `momentumScore` qui appelait une
  fonction inexistante ; l'implémentation respecte maintenant `lookback` et
  `skip`, avec tests d'historique insuffisant et paramètres invalides.
- Plusieurs imports, variables et fonctions mortes ont été retirés ; le test de
  tenors flottants a été rendu non ambigu, et un test d'intérêts courus a été
  ajouté.
- Licence : le dépôt n'a toujours pas de licence générale à la racine. README
  et analyse des licences le signalent explicitement ; la décision relève du
  propriétaire.
- Vérification : `npm run verify:all` — **330 tests, 0 échec**, syntaxe, lint,
  contrats, build et smoke réussis ; environ 72 s dans cet environnement.
