# Limites restantes et feuille de route

- **Date** : 2026-12-02 (Phase 10 du plan en dix phases)
- **Principe** : tout ce qui n'est pas démontré ici est explicitement hors
  champ ; rien de ce document n'est présenté comme opérationnel.

## 1. Limites démontrées (avec preuve)

| # | Limite | Preuve / mesure | Impact |
|---|---|---|---|
| L1 | **Calibration walk-forward qui n'améliore pas le banc** | 11 configurations testées : toutes dégradent l'interval score vs non-calibré (meilleur : 56,73 vs 56,38 sur l'ancien DGP ; sur le DGP corrigé 78,32 vs 65,79). `BENCHMARKS.md` §3.1 | Les défauts `CAL_*` restent inchangés ; aucune amélioration calibration n'est revendiquée |
| L2 | **Sous-couverture en régime calme** | Couverture par régime v2 : calme 47,2 % / modéré 72,4 % / stress 65,3 % (`BENCHMARKS.md` §3.1) | La bande glisse trop lentement à la transition haussière de volatilité |
| L3 | **Dispersion des contributions de risque plus élevée avec HRP** | 6,98 (EW) → 9,42 (HRP contraint), +34,9 %, alors que RC max et volatilité baissent (`ALGORITHM.md` §10) | Aucun indicateur unique ne suffit ; à surveiller |
| L4 | **Banc historique 100 % synthétique** | `synthetic_data: true` dans chaque sortie de `benchmark-algorithm.js` | **Partiellement levé le 2026-12-03** : `scripts/benchmark-real-data.js` mesure sur 498 titres réels (2013-2018) — voir L10 à L13 |
| L5 | **Une seule publication par ticker dans le seed** | `fundamentalTrend.applicable === false` asserté dans tests/03 | La tendance fondamentale reste non conclusive tant que l'historique `earnings` n'est pas réellement alimenté (≥3 périodes) |
| L6 | **Scorecard production sans MAE/RMSE/stabilité** | `learning.js` inchangé ; le banc mesure ces métriques en premier | Extension à valider séparément (règle : pas de modification de production sans validation expérimentale) |
| L7 | **Pas de LICENSE racine** | `LICENSE-ANALYSIS.md` §3 | Décision juridique de l'utilisateur, pas de l'agent |
| L8 | **Hétérogénéité temporelle de la couverture** | Walk-forward 5 fenêtres (v2) : 50,0 / 56,5 / 85,3 / 39,4 / 92,8 % — consistance 40 % (`BENCHMARKS.md` §3.4) | L'écart de moitiés (8,8 pts) masquait des oscillations bien plus fortes ; aucun des 3 modèles ne dépasse 2 fenêtres/5 au-dessus de 70 % |
| L9 | **Écart de Sharpe non établi face aux règles simples** | IC bootstrap 95 % qui se recouvrent : v2 [−0,157 ; 0,974], inv-vol [−0,200 ; 0,841], ERC [−0,215 ; 0,877] (`BENCHMARKS.md` §3.3) | Sur 41 fenêtres, l'avantage Sharpe de l'HRP face aux règles gratuites n'est pas distinguable du bruit |
| L10 | **Biais de survivance du jeu réel** | `all_stocks_5yr.csv` ne contient que les constituents du S&P 500 présents fin 2018 (`THIRD_PARTY_NOTICES.md` §5) | Les résultats réels (`BENCHMARKS.md` §7.2) sont optimistes et non généralisables ; il faut un univers sans survivance pour une conclusion |
| L11 | **Fenêtre réelle unique, sans marché baissier** | 2013-02-08 → 2018-02-07 : un seul cycle haussier | Aucune preuve de robustesse en crise ; les DGP synthétiques (régimes, GARCH, sauts) ne sont pas des marchés |
| L12 | **Puissance statistique insuffisante à 90 et 180 j** | 11 et 5 blocs indépendants ; p(bloc) 0,146 et 0,455 | Un écart non significatif **ne démontre pas** l'absence d'écart ; allonger l'historique ou regrouper les horizons |
| L13 | **Taux directionnel du P50 inférieur au hasard sur données réelles** | 46,5 % / 47,1 % / 45,3 % à 30 / 90 / 180 j (`BENCHMARKS.md` §7.2) | Le score composite n'est jamais validé (`compositeScore = 0`) ; la dérive neutre produit un biais baissier. Corriger exige des données fondamentales et d'actualité horodatées |
| L15 | **Le tilt de score composite n'a pas de valeur prédictive démontrée** | IC de rang +0,001 / +0,043 / +0,037 (p 0,97 / 0,42 / 0,63) ; le gain directionnel s'inverse quand le marché baisse (`BENCHMARKS.md` §7.8) | **Neutralisé le 2026-12-14** par ADR-013 : la couche secteur est absente du score tant qu'un signal sectoriel relatif n'est pas validé. Réactivation conditionnée aux critères de sortie |
| L16 | **Simulateur événementiel simplifié et non intégré** | `docs/EVENT-SIMULATION.md` : pas de carnet d'ordres, latence, marge, change ni fiscalité ; prix ajustés requis en amont | Les résultats sont des diagnostics de recherche ; aucune intégration production ni revendication de profitabilité |
| L17 | **Registre de prévisions non alimenté par la production** | `forecastTracker.js` est autonome et testé, mais aucune prévision réelle n'y est encore enregistrée | L'utilité du suivi reste à démontrer sur des prévisions réelles échues, sans modifier le modèle de production |
| L14 | **Avantage de v2 spécifique à un DGP** | v2 bat l'ancienne règle 10/12 graines sous régimes, 3/12 sous GARCH, 5/12 sous sauts ; jamais significatif (`BENCHMARKS.md` §7.1) | Ne pas présenter v2 comme supérieur dans l'absolu ; l'écart réel à 30 j (p 0,001) est la seule preuve indépendante |

## 2. Limites structurelles assumées

- **Aucune prédiction de rupture non annoncée** : aucun modèle ne anticipe un
  changement de régime non prévu (`ALGORITHM.md` §10).
- **Backtest rétrospectif** : biais d'anticipation inhérent ; ne remplace ni un
  paper trading prolongé ni une validation OOS réelle.
- **Obsidian comme base de connaissances** : le vault est source *d'historisation*
  pas source *de vérité* ; les blocs `HUMAN` sont la seule partie réellement
  fiablee, le reste est reconstruction (`AGENTS.md` §3).
- **Discord comme evidence** : les prévisions Discord ne sont scorées qu'à
  n ≥ 20 avec attestation — en dessous, aucune statistique n'est produite
  (seuil anti-bruit, pas une garantie de qualité).
- **Zéro dépendance** : tout est écrit à la main (statistiques, calibration,
  HRP) — puissance de maintenance maximale, mais pas de « bibliothèque battle
  testée » derrière chaque formule. Les tests (274 au 2026-12-03) portent cette
  responsabilité.
- **Score composite non validé** (L13) : la qualité prédictive du signal
  directionnel n'est mesurée nulle part, faute de données fondamentales et
  d'actualité horodatées dans le dépôt. Le banc mesure la **distribution**
  (couverture, intervalle score), pas la **direction**.

## 3. Fonctionnalités rejetées (et pourquoi)

| Fonctionnalité | Raison du rejet |
|---|---|
| Ordres réels / connecteur de trading | **Interdit par la mission** — aucune exception |
| Intégration de code Backtrader (GPL-3.0) | Contamination GPL ; zéro dépendance |
| Intégration de code StockSharp | EULA propriétaire |
| Agents LLM multiples type TradingAgents | Dépendance runtime + coût non borné + aucun test de leur part + interdiction de modifier le comportement modèle sans validation |
| Calibration « forcée » pour gonfler le banc | Les données disent le contraire ; forcer serait une fausse démonstration |
| Persistance SQL dédiée des diagnostics | `epistemic_json`/`model_json` suffisent ; migration = risque sans valeur |
| Ensembles de modèles (mean/median blending) | Nécessite des données réelles multiples et une OOS indépendante — pas démontrable ici |
| Estimateurs de volatilité alternatifs (EWMA rapide, HAR-RV, GARCH, réversion, plancher) | **Testés le 2026-12-03** sur données réelles et 3 DGP × 12 graines : aucun ne bat l'estimateur actuel de façon robuste (`BENCHMARKS.md` §7.4) |
| Réactivation du multiplicateur de régime (`crise`/`expansion`) | Code mort supprimé (A3) : les régimes produits par `detectMarketRegime` ne correspondent pas ; réintroduire un effet de régime exige une validation dédiée |
| Moteur LLM keyless actif par défaut | Egress vers des tiers non authentifiés, tilt non reproductible, aucun gain mesuré — `ENABLE_LLM=false` par défaut (A9) |
| Scorecard étendue en même temps que le banc | Étendre un artefact de mesure consommé par 3 tests sans séparer la validation = dette méthodologique |

## 4. Feuille de route priorisée

### Court terme (prochaine itération)

1. ~~**Régler L2**~~ — **REQUALIFIÉ le 2026-12-03** : la sous-couverture en
   régime calme est un artefact de graine unique (77,5 % en moyenne sur 12
   graines). 8 estimateurs de volatilité alternatifs ont été testés
   (`scripts/experiment-volatility.js`) : **aucun ne gagne de façon robuste**,
   l'estimateur actuel est conservé. Le vrai sujet est la transition de régime
   non annoncée, qui relève d'une détection et non d'un estimateur.
2. **Étendre la scorecard** (L6) : MAE/RMSE/hit rate/stabilité dans
   `learning.js` avec migration des assertions tests/05, 16, 20 — démarche
   séparée, testée isolément.
3. **Alimenter l'historique `earnings`** (L5) : importer ≥3 périodes réelles
   attestées par connecteur autorisé pour rendre `fundamentalTrend`
   applicable en production.
4. **Calibration** : soit accepter L1 comme défaut documenté, soit tester
   (expérience dédiée) un shrinkage de `interval_scale` vers 1 quand nEff est
   faible — jamais branché sans chiffres.

### Moyen terme

5. **Validation croisée sur données réelles** : les méthodes
   Vibe-Trading (p-values de permutation, IC bootstrap de Sharpe — MIT)
   sont désormais **codées au banc** (`scripts/benchmark-algorithm.js`,
   voir `BENCHMARKS.md` §3.3) ; resterait à les appliquer sur les
   prévisions réelles accumulées dans la scorecard.
6. ~~**Détection de changement de régime améliorée**~~ — **FAIT** :
   hystérésis de Schmitt (concept Vibe-Trading, MIT) codée dans
   `detectMarketRegime` (`src/engine/forecasting.js`), bande morte 30–38 %,
   testée dans `tests/20-algorithm-core.test.js`.
7. **Ensembles légers** : comparer médiane vs moyenne des scénarios P10/P50/P90
   — seulement si une OOS réelle le justifie.
8. **Paper trading prolongé** : journaliser les prévisions en conditions
   réelles sans exécution, pour une vraie courbe de fiabilité hors synthétique ;
   utiliser les run cards du simulateur et le registre chaîné, sans brancher
   d'ordre réel ni modifier automatiquement le modèle.

### Long terme

9. **Hybride quant/fondamental mesuré** : évaluer l'apport des diagnostics
   fondamentaux (`fundamentalTrend`, `undervaluationSignal`) comme *features*
   d'une expérience dédiée — jamais directement dans le score.
10. **Architecture plugin** (concept LEAN) : rendre les couches de
    l'étage ANALYSE remplaçables par configuration si le besoin apparaît.
11. **LICENSE** : décision de l'utilisateur, `LICENSE-ANALYSIS.md` fournit
    l'analyse de compatibilité.

## 5. Critères de sortie de chaque limite

| Limite | Condition de clôture |
|---|---|
| L1 | Une configuration gagne l'interval score vs non-calibré sur ≥2 DGP, avec OOS — sinon reste ouverte |
| L2 | Couverture régime calme ≥ 60 % sans dégrader l'interval score global de > 5 % |
| L3 | Dispersion RC ≤ celle de l'EW, ou justification documentée |
| L4 | Courbe de fiabilité sur prévisions réelles attestées (n ≥ 100) — **levée partiellement** : banc réel 498 titres, mais avec survivance (L10) |
| L10 | Univers réel sans biais de survivance, ou démonstration que le classement v2/ancien est invariant au retrait des titres déclassés |
| L11 | Période réelle couvrant au moins un marché baissier (2007-2009 ou 2020) avec données sous licence |
| L12 | p(bloc) < 0,05 sur ≥ 20 blocs indépendants à 90 j |
| L13 | Taux directionnel > 50 % avec IC par blocs excluant 50 %, sur données horodatées sans fuite |
| L15 | **Déjà neutralisé** par ADR-013 ; clôture seulement après validation OOS d'un vrai signal sectoriel relatif sur ≥ 2 horizons, stable en marché baissier |
| L14 | Avantage de v2 significatif (p(bloc) < 0,05) sur ≥ 2 familles de DGP |
| L5 | ≥3 périodes `earnings` attestées par ticker en base |
| L6 | Scorecard étendue, 3 suites de tests mises à jour, `verify:all` vert |
| L8 | Couverture dans chaque fenêtre walk-forward entre 60 % et 90 % (consistance ≥ 80 %) sur ≥2 DGP |
| L9 | IC bootstrap des Sharpe non recouvrants, ou abandon documenté du critère Sharpe au profit du couple (dispersion RC, turnover) |

## L18 — Intelligence documentaire V8 (2026-12-14)

Implémentés : insider SEC, catalogue politique HATVP opt-in/import US humain,
classements locaux non fictifs, chronologie croisée et interface du laboratoire.
Les tests ne certifient pas les données financières ni les droits de réutilisation.

Restent non livrés : transactions initiés AMF/FR/UE, scraper PDF/OCR House/Senate,
contenu détaillé XML HATVP, screener exhaustif NASDAQ/Euronext, rapprochement
indépendant d’identités/sources, alertes croisées et validation prédictive.
Les amendements SEC ne sont pas consolidés et l’horodatage exact d’acceptation n’est
pas conservé. Les modules ne forment pas un dataset point-in-time historique.
La production d’ordres de bourse reste hors périmètre : aucune exécution financière.

Voir `docs/V8-DELIVERY.md`, `docs/INSIDER.md`, `docs/POLITICAL-DISCLOSURES.md`,
`docs/MARKET-MOVERS.md`, `docs/CROSS-REFERENCING.md` pour le détail.
