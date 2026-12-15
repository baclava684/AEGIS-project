# Plan priorisé

- **Date** : 2026-12-02 (Phase 5 du plan en dix phases)
- **Critère** : criticité du défaut × valeur métier × risque ; qualité > vitesse,
  petite amélioration démontrée > transformation superficielle.

## P0 — Défauts critiques (faussent les mesures ou les décisions)

| # | Défaut | Action | Statut |
|---|---|---|---|
| P0-1 | DGP du banc : `volatilityPath` mort, régimes jamais injectés | Câbler `marketShock = volatilityPath[dayIndex] × t5`, supprimer `factorVolatility` | ✅ fait, testé |
| P0-2 | `earnings LIMIT 1` : aucune tendance fondamentale possible | `LIMIT 8` point-in-time, `latestEarn = history[0]` | ✅ fait, testé |
| P0-3 | Volume jamais analysé | `detectVolumeAnomalies()` (z robuste MAD) | ✅ fait, testé |

## P1 — Métriques exigées par la mission (avant/après objectivable)

| # | Manque | Action | Statut |
|---|---|---|---|
| P1-1 | Pas de MAE/RMSE sur P50 | `scoreInterval` + `summarize` : `mae_pct`, `rmse_pct` | ✅ fait |
| P1-2 | Pas de taux directionnel | `direction_correct` (null si P50 = référence) + `hit_rate_pct` | ✅ fait |
| P1-3 | Pas de stabilité temporelle | Stabilité demi-échantillon (couverture 1ʳᵉ/2ᵉ moitié, écart) | ✅ fait |
| P1-4 | Pas de Sharpe/Sortino/Calmar | `realized()` + `summarizeAllocation` : 4 métriques × 4 stratégies | ✅ fait |
| P1-5 | Pas de mesure par régime | `regimeOf()` → `by_regime` (calme/modéré/stress) | ✅ fait |

## P2 — Détection d'intelligence (mission explicite)

| # | Manque | Action | Statut |
|---|---|---|---|
| P2-1 | Aucun détecteur (anomalies, divergences, contradictions) | `src/engine/diagnostics.js` : 6 diagnostics, strictement descriptifs (ADR-010) | ✅ fait, 9 tests |
| P2-2 | Exposition des diagnostics | artifacts + `epistemic` + `model_json.diagnostic_flags` | ✅ fait, testé |
| P2-3 | EWMA dupliqué + 5 exports morts | Dédoublonnage (épinglage bit-à-bit) + suppression | ✅ fait |
| P2-4 | Cible de calibration non réglable | Option `targetCoverage` (bornée 0,5–0,98) + `intervalOptions` | ✅ fait, testé |

## P3 — Documentation et vérification (livrables de mission)

| # | Livrable | Statut |
|---|---|---|
| P3-1 | Audit initial | ✅ `docs/AUDIT-INITIAL.md` |
| P3-2 | Étude six dépôts | ✅ `docs/RESEARCH-SIX-REPOS.md` |
| P3-3 | Analyse de licences | ✅ `docs/LICENSE-ANALYSIS.md` |
| P3-4 | Architecture cible | ✅ `docs/TARGET-ARCHITECTURE.md` |
| P3-5 | Benchmarks avant/après | ✅ `docs/BENCHMARKS.md` |
| P3-6 | Guide de maintenance | ✅ `docs/MAINTENANCE.md` |
| P3-7 | Limites + roadmap | ✅ `docs/LIMITATIONS-ROADMAP.md` |
| P3-8 | ADR diagnostics + refresh ALGORITHM §9 | ✅ `adr/010`, `ALGORITHM.md` |
| P3-9 | `verify:all` vert + commit | ✅ 91/91 tests |

## Écarté (volontairement) et raisons

| Élément | Raison |
|---|---|
| MAE/RMSE dans la scorecard production (`learning.js`) | Étendre la scorecard change un artefact de mesure déjà consommé par3 tests ; le banc démontre d'abord les métriques, l'extension fera l'objet d'une validation séparée (règle : pas de modification de production sans validation) |
| Migration SQL dédiée pour les diagnostics | `epistemic_json` + `model_json` suffisent ; une migration ajouterait du risque sans valeur |
| Calibration « forcée » pour améliorer le banc | Les 11 configurations testées dégradent toutes l'interval score vs non-calibré — forcer serait mentir ; défauts inchangés, compromis documenté |
| Intégration de code des 6 dépôts | Licences (GPL/EULA) ou zéro-dépendance imposée ; adaptations conceptuelles uniquement — **exception ultérieure** : neuf méthodes MIT de Vibe-Trading réimplémentées et attribuées (2026-12-03, `LICENSE-ANALYSIS.md` §4), zéro dépendance runtime maintenu |
| Ensembles de modèles / stacking | Nécessite des données réelles multiples et une validation OOS indépendante — roadmap, pas de fausse démonstration |
| Ordres réels / connecteurs de trading | Interdit par la mission |

## P4 — Plateforme de découverte (phase du 2026-12-03)

| # | Manque | Action | Statut |
|---|---|---|---|
| P4-1 | Aucune génération massive de variables | Registre scellé de 93 variables causales + transformations cross-sectionnelles | ✅ fait, testé (non-anticipation) |
| P4-2 | Pas de criblage statistique | IC par date, Newey-West HAC, FDR BH/BY, redondance, stabilité | ✅ fait, testé |
| P4-3 | Pas de séparation recherche / validation | Walk-forward purgé/embargoé, holdout scellé à usage unique, PBO, reality check | ✅ fait, testé |
| P4-4 | Pas de recherche multi-objectif | Successive halving, NSGA-II, déduplication, checkpoints, Pareto | ✅ fait, testé |
| P4-5 | Pas de traçabilité des essais | Base SQLite (runs, expériences, événements, artefacts SHA-256), échecs conservés | ✅ fait, testé |
| P4-6 | Pas de simulation d'exécution réaliste | Poids cibles contraints, lag d'exécution, commission/slippage/impact, scénarios de coûts | ✅ fait, testé |
| P4-7 | Agents sans cadre de permissions | Proposition/analyse uniquement ; validation et holdout interdits (testé) | ✅ fait, testé |
| P4-8 | Performance insuffisante | Fenêtres O(n), arbres par histogrammes, caches séparés — mesuré (§8 des benchmarks) | ✅ fait, mesuré |
| P4-9 | Échelle million d'expériences | Parallélisation workers + criblage par lots + campagne sur données réelles | 🟡 partiel : évaluation parallèle déterministe livrée (`search.workers`), ×1,20 (2 workers) et ×1,30 (3 workers) mesurés sur 4 cœurs (série précédente non enregistrée : ×1,23 / ×1,43) (`docs/experiments/P4-9-parallel-search.json`) ; ordre des expériences rendu indépendant de l'horloge ; criblage par lots et campagne sur données réelles ouverts |
| P4-10 | Taux de faux positifs avec IC | 300 runs nuls par configuration : défaut 5/300 = 1,67 % [0,54 % ; 3,85 %], « matched » 9/300 = 3,00 % [1,38 % ; 5,62 %] puis 23/1 000 = 2,30 % [1,46 % ; 3,43 %] (IC 95 % Clopper-Pearson) ; validation stricte sans effet mesurable sur 1 300 runs appariés — `docs/experiments/P4-10-null-fpr.md` | ✅ mesuré (synthétique) |
| P4-11 | Reprise après interruption en cours de run | Test SIGKILL réel en pleine recherche puis reprise : aucune duplication, aucune réévaluation (`started_at` inchangé), résultat identique au run ininterrompu (`tests/60-discovery-resume.test.js`, 3/3 répétitions) | ✅ fait, testé |
| P4-12 | Duplication `engine/research/` (main) ↔ `engine/discovery/` | Comparer FDR/DSR/PBO sur les mêmes séries, faire de `discovery/` le noyau statistique et de `research/` la façade API | 🟡 statistiques faites : comparaison mesurée (`scripts/compare-statistics.js`, `docs/experiments/P4-12-statistics-comparison.json`), FDR/HAC/PSR/DSR/PBO/Φ/Pearson de `research/` délèguent au noyau, PBO du noyau corrigé (toutes les C(S,S/2) combinaisons), test 65 ; restent les helpers `mean`/`sampleVariance` de `research/` (coercition null→0) et la fusion walk-forward/recherche |

Détail : `docs/DISCOVERY-PLATFORM.md` et `docs/DISCOVERY-REPORT.md`.
