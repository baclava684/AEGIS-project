# Audit initial du système Méridien

- **Date** : 2026-12-02 (Phase 1 du plan en dix phases)
- **Périmètre** : `src/` (11 567 lignes JS), `tests/` (4 361 lignes), `scripts/`, `migrations/`, documentation
- **Méthode** : lecture intégrale des modules moteur, grep de cross-références, exécution du benchmark et de la suite de tests en l'état, historique Git

## 1. État des lieux

| Axe | Constat |
|---|---|
| Tests | 82/82 verts, `npm run verify:all` complet (lint, contrats, tests, build, smoke) |
| Dépendances | Zéro dépendance runtime (`DEPENDENCIES.md`) — atout maintenance confirmé |
| Architecture | Pipeline 5 étages (ingest → contexte → analyse → forecast → décision) propre et testé |
| Benchmark | Reproducible (seed 20261202), 846 prévisions + 41 fenêtres d'allocation |

L'audit ne relève donc **pas** de défauts bloquants de fonctionnement : le
système tourne, se teste et se documente. Les défauts sont de rigueur
statistique, de modularité et d'observabilité.

## 2. Défauts identifiés (classés par criticité)

### D1 — DGP du benchmark : volatilité de régime morte (critique, corrigé)

`scripts/benchmark-algorithm.js` construisait un `volatilityPath` à trois
régimes (0,010 / 0,016 / 0,024) **jamais utilisé** : le choc marché était
multiplié par un `factorVolatility` indépendant du régime. Le banc ne mesurait
donc jamais la capacité du modèle à traverser des régimes de volatilité — le
cas d'usage central du projet. *Corrigé : `marketShock = volatilityPath[dayIndex] × t5`.*

### D2 — Volume stocké, jamais analysé (critique, corrigé)

`quotes_daily.volume` est lu par le pipeline (`SELECT … volume …`) mais aucun
module du moteur ne le référence : ni anomalie, ni tendance, ni régime de
liquidité. La mission impose la détection d'anomalies statistiques. *Corrigé :
`detectVolumeAnomalies()` en z robuste (MAD).*

### D3 — `earnings` en LIMIT 1 : tendance fondamentale impossible (critique, corrigé)

La requête du pipeline ne récupérait que la dernière publication
(`LIMIT 1 .get()`), rendant structurellement impossible toute détection de
« fondamentaux en amélioration » ou de divergence prix/fonds. *Corrigé :
`LIMIT 8 .all()` avec les mêmes prédicats point-in-time, `latestEarn = history[0]`.*

### D4 — EWMA dupliqué, exports morts (majeur, corrigé)

Le calcul EWMA λ=0,965 était codé en dur dans `forecasting.js` alors que
`statistics.js` expose `ewmaVariance` (source de vérité unique). Cinq exports
n'avaient aucune référence : `weightedVariance`, `ewmaSeries`, `geometricMean`
(statistics), `finiteOrNull`, `meanFinite` (calibration). *Corrigé : dédoublonnage
bit-à-bit prouvé par test d'épinglage, exports morts supprimés.*

### D5 — Scorecard sans MAE/RMSE ni stabilité (majeur, corrigé)

`computeCalibrationScorecard` ne produisait ni erreur absolue/quadratique sur
P50, ni taux directionnel exploitable, ni mesure de stabilité entre moitiés
chronologiques — alors que la mission impose ces métriques. *Corrigé côté banc
(`summarize` : MAE, RMSE, hit rate, stabilité demi-échantillon, couverture par
régime) ; la scorecard production conserve son périmètre (voir LIMITATIONS).*

### D6 — Aucun détecteur de divergence/contradiction (majeur, corrigé)

Ni divergence prix/fondamentaux, ni signes contradictoires entre couches, ni
sous-valorisation possible, ni réaction d'événement — alors que la mission les
exige explicitement. *Corrigé : `src/engine/diagnostics.js` (six diagnostics,
ADR-010, strictement descriptifs).*

### D7 — Métriques d'allocation incomplètes (majeur, corrigé)

Le banc ne mesurait que volatilité, drawdown et dispersion : aucun rendement,
Sharpe, Sortino ou Calmar, alors que la mission liste ces métriques et interdit
la sélection sur le rendement historique seul. *Corrigé : les quatre métriques
ajoutées aux quatre stratégies comparées.*

### D8 — Calibration qui n'améliore pas le banc (mineur, documenté)

Toutes les variantes `CAL_TARGET`/`CAL_LOCATION_MULT`/`CAL_SCALE_MULT` testées
(11 configurations) produisent un interval score **supérieur** au modèle non
calibré. Les défauts sont inchangés et le compromis est documenté plutôt que
masqué (voir `docs/BENCHMARKS.md`).

### D9 — Pas de LICENSE racine (mineur, documenté)

Aucun fichier LICENSE à la racine alors que le projet est distribué. Analyse
des licences des six dépôts étudiés dans `docs/LICENSE-ANALYSIS.md` ; aucune
compatibilité requise puisque zéro dépendance runtime.

## 3. Risques non Défauts (confirmés sains)

- **Fuite temporelle** : prédicats `date_publication <= ?` et
  `julianday(created) <= julianday(?)` partout, calibration rétrospective
  stricte — vérifié sur les requêtes du pipeline.
- **Survivorship** : le banc synthétique ne filtre aucune entreprise.
- **Validation** : walk-forward dans le banc (profil reconstruit tous les 10
  lots sur résultats résolus antérieurs à la date d'évaluation).
- **Sécurité** : scopes MCP, clés hashées, honeypot, consentement — hors périmètre
  des corrections, non touchés.

## 4. Mesures avant (baseline figée)

- Benchmark seed 20261202, avant correction D1 : `/tmp/baseline-bench.json`
  (couverture 91,7 % ancienne vs 82,5 % v2 sur l'ancien DGP — voir
  `docs/BENCHMARKS.md` pour la comparaison après).
- Tests : 82/82 (`/tmp/baseline-test.log`).
- Timing : benchmark 12,2 s ; `npm test` 41,1 s.

## 5. Verdict de phase

Aucun défaut critique bloquant ne subsiste en fin de phase : D1–D7 sont
corrigés et testés, D8–D9 sont documentés. La phase suivante (implémentation
progressive) peut avancer sans dette critique non résolue.
