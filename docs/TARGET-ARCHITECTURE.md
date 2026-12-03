# Architecture cible

- **Date** : 2026-12-02 (Phase 4 du plan en dix phases)
- **État** : l'architecture cible est **atteinte progressivement** ; ce document
  décrit l'état visé et ce qui est déjà en place au terme des phases 5–6.

## 1. Vue d'ensemble

Le pipeline 5 étages existant reste la colonne vertébrale ; l'architecture
cible l'enrichit de trois invariants transversaux : diagnostics descriptifs
séparés du scoring, validation chronologique mesurée, et boucle d'apprentissage
auditable.

```
┌─────────────────────────────────────────────────────────────────┐
│ 1 INGEST    ingestion/validation/historisation/anomalies        │
│    quotes_daily (volume inclus) → marketQuotes → validator      │
├─────────────────────────────────────────────────────────────────┤
│ 2 CONTEXTE  vault Obsidian (leçons HUMAN) + contexte société    │
├─────────────────────────────────────────────────────────────────┤
│ 3 ANALYSE   7 couches pondérées → composite_score [-1,1]        │
│    + DIAGNOSTICS DESCRIPTIFS (ADR-010) — jamais dans le score   │
│    volume · rendements · contradiction · divergence ·           │
│    tendance fondamentale (8 publications) · sous-valorisation   │
├─────────────────────────────────────────────────────────────────┤
│ 4 FORECAST  Student-t + EWMA λ0,965 + calibration rétrospective │
│    P10/P50/P90 · scénarios · épistémique (faits/estimations/    │
│    hypotheses + diagnostics) · invalidations                   │
├─────────────────────────────────────────────────────────────────┤
│ 5 DÉCISION  recommandation validée + garde-fou Discord n≥20     │
└─────────────────────────────────────────────────────────────────┘
         │                                    │
         ▼                                    ▼
   scorecard (learning.js)            banc de mesure (benchmark)
   couverture/Brier/pinball            + MAE/RMSE/hit rate/stabilité
                                       + Sharpe/Sortino/Calmar
                                       + couverture par régime
```

## 2. Séparations de responsabilités (cible vs réel)

| Bloc | Cible | État |
|---|---|---|
| Ingestion / normalisation / validation / historisation | Couche 1 + `marketQuotes` + `validator` | ✅ en place |
| Anomalies statistiques (volume, rendements) | `diagnostics.js`, descriptif | ✅ ajouté (Phase 6) |
| Analyse quantitative | 7 couches, composite borné | ✅ en place |
| Analyse fondamentale | couche `fondamentaux` + `fundamentalTrend` (8 publications) | ✅ étendu (Phase 6) |
| Analyse « multi-agent » (hypothèses indépendantes, contradiction, synthèse tracée) | bloc `epistemic` (faits/estimations/hypotheses) + `signalContradiction` | ✅ étendu (Phase 6) |
| Prévision probabiliste (horizons, hypothèses, incertitude, limites) | `forecasting.js` + `ALGORITHM.md` §3–4 | ✅ en place |
| Backtest sans exécution réelle | `backtest.js` + banc synthétique ; simulateur événementiel `simulation/` (recherche) | ✅ en place ; simulateur 🧪 expérimental |
| Risque (volatilité, drawdown, exposition, concentration, corrélation) | `portfolio.js` (HRP contraint) + métriques du banc | ✅ enrichi (Sharpe/Sortino/Calmar) |
| Validation chronologique / walk-forward / OOS | profil reconstruit sur résultats résolus antérieurs + stabilité demi-échantillon + couverture par régime ; `simulation/validation.js` pour les stratégies | ✅ mesuré ; protocoles de stratégie 🧪 expérimentaux |
| Détection de changement de régime | `detectMarketRegime` (descriptif) + régimes du banc | ✅ en place / mesuré |
| Boucle d'apprentissage auditable (prévisions → issues → erreurs → réévaluation) | `learning.js` + `recalibration.js` + vault | ✅ en place |
| Gouvernance des prévisions et preuves | `forecastTracker.js` + `evidence.js` : registre chaîné, citations non fiables, évaluation | 🧪 expérimental, non branché à la production |
| Ensemble / hybrides quant-fundamental | — | ⏳ roadmap (`LIMITATIONS-ROADMAP.md`) |

## 3. Règles invariantes maintenues

1. `null` = donnée absente, jamais 0 (y compris dans les nouveaux diagnostics).
2. URLs relatives côté navigateur, aucune dépendance CDN.
3. Blocs vault `HUMAN`, seuil Discord n≥20, pénalité de leçons bornée.
4. Calibration strictement rétrospective (aucun résultat postérieur à l'émission).
5. Diagnostics descriptifs **jamais** dans le score (ADR-010, test statique).
6. Aucun ordre financier réel possible : backtest et paper trading uniquement.
   Le simulateur événementiel et le registre de prévisions sont des modules de
   recherche isolés ; leur intégration au pipeline exige une validation dédiée.
7. `npm run verify:all` vert avant tout commit.

## 4. Dette résiduelle assumée

- La scorecard production (`learning.js`) n'a pas encore MAE/RMSE/stabilité —
  le banc les mesure en premier (démontré avant extension).
- Les diagnostics ne sont pas persistés en colonnes SQL dédiées (JSON dans
  `epistemic_json` / `model_json` suffisent, pas de migration).
- Aucun ensemble de modèles (mean/median stacking) : voir roadmap.
