# Étude comparée de six dépôts de référence

- **Date** : 2026-12-02 (Phase 3 du plan en dix phases)
- **Méthode** : clones profondeur 50 dans `/tmp/studies/`, lecture des sources
  (pas seulement des README), comptage de commits/fichiers/tests, dates de
  dernier commit, licences vérifiées dans les dépôts.

## 1. Matrice comparative

| Dépôt | Licence | Activité | Architecture | Forces | Faiblesses | Réutilisable pour Méridien |
|---|---|---|---|---|---|---|
| **Backtrader** | GPL-3.0 | Dormant (2023-04) | Event-driven, lignes (*lines*), 345 py, 49 indicators, 83 fichiers de tests | Analyzers (Sharpe, SQN, TimeReturn), broker simulé intégré, écosystème éprouvé | Contagion GPL forte ; gelé depuis 2023 ; couplage historique des *lines* ; pas de support IA | **Aucun code** (GPL incompatible avec zéro dépendance). Référence conceptuelle : analyzers comme couches de mesure découplées |
| **Vibe-Trading** | MIT (+NOTICE) | Très actif (2026-12-02) | 2625 py + 267 ts, `agent/backtest/` (regime, validation, metrics, correlation), 1167 tests py | Walk-forward CSV, replays figés (*frozen*), docstrings OOS honnêtes, `validation.py` (p-values de permutation, IC bootstrap de Sharpe), `regime.py` (hystérésis de densité d'arêtes), run_card, evals | Python + TS (pas Node) ; architecture agent lourde pour un moteur zéro-dépendance | **Adaptable sous MIT avec attribution** : méthodes de validation (permutation, bootstrap), détection de régime par hystérésis, discipline de documentation OOS |
| **TradingAgents** | Apache-2.0 + OFL | Actif (2026-11-25, v1.0.1) | 156 ts dans `src/`, **0 fichier `*.test.ts`** | Multi-agent (bull/bear researchers, analystes indépendants, débat), *Caps* + élagage de budget, *wrap-up* de synthèse, chaîne d'opinions tracée | **Aucun test automatisé** ; TypeScript avec dépendances (LLM SDK) ; coût de tokens non borné par défaut | **Adaptable sous Apache-2.0** : structure d'hypothèses indépendantes puis contradiction puis synthèse tracée — directement transposable en `epistemic` (faits/estimations/hypotheses) |
| **Zipline** | Apache-2.0 | Dormant (2020-10-14) | Event-driven, 288 py, horloge BAR/SESSION, slippage/commission modulaires, ledger, CLI/Quandl | Séparation nette clock/exécution/ledger, backtest réaliste (coûts, slippage), grande base de tests (82) | Abandonné (Quantopian mort) ; API lourde ; pas de ML/IA | **Adaptable sous Apache-2.0** : modèle de coûts (fees/slippage) et séparation horloge/portion de simulation — déjà partiellement présent dans `backtest.js` |
| **StockSharp** | **EULA propriétaire** (pas open source) | Actif (2026-11-29) | 1911 cs, 255 tests cs, 190 indicators, `Algo.Testing` émulateur piloté par messages | Émulateur de backtest par messages très complet, 190 indicateurs, architecture de connecteurs boursiers | **Licence restrictive** : usage étudié uniquement, aucune réutilisation de code ; .NET ; EULA | **Étude seule** (aucun code) : pattern « émulateur = réduction de messages » comme inspiration documentaire pour la journalisation |
| **QuantConnect LEAN** | Apache-2.0 | Très actif (2026-12-02) | 4574 cs + 540 py, 845 tests cs, architecture en plugins (`Documentation/readme.md`) | **Architecture plugin** : datafeed, transaction processing, result processing, realtime events, setup handlers — chaque brique remplaçable ; séparation algorithm/container | C# + Python, très volumineux (4574 cs) ; lourdeur d'un framework complet | **Adaptable sous Apache-2.0** : valeur architecturale maximale — handlers remplaçables pour ingestion/exécution/résultats, ce que Méridien applique déjà en couches de pipeline |

## 2. Choix techniques retenus

1. **Validation walk-forward + robustesse (Vibe-Trading, MIT)** — p-values de
   permutation et IC bootstrap de Sharpe adaptées au banc Méridien ; docstrings
   OOS honnêtes comme discipline de documentation. *Implémenté : le banc
   rejoue strictement des résultats résolus antérieurs à chaque date
   d'évaluation ; la stabilité par moitié chronologique est mesurée.*
2. **Hypothèses indépendantes puis contradiction puis synthèse
   (TradingAgents, Apache-2.0)** — le bloc `epistemic` (faits / estimations /
   hypotheses) et le nouveau diagnostic de contradiction entre couches
   reprennent ce flux, sans agent LLM coûteux ni dépendance.
3. **Architecture plugin (LEAN, Apache-2.0)** — confirmation que la séparation
   ingestion / analyse / prévision / décision de Méridien est la bonne
   granularité ; les diagnostics ajoutés en couche descriptive pure s'alignent
   sur le pattern « handler remplaçable qui n'alimente pas le scoring ».
4. **Coûts de transaction (Zipline, Apache-2.0)** — fees/slippage déjà
   présents dans `backtest.js` ; confirmés comme standard minimal.
5. **Analyzers découplés (Backtrader, GPL-3.0)** — *concept uniquement* : les
   métriques (Sharpe, Sortino, Calmar) vivent dans le banc de mesure, jamais
   dans le code de décision. Aucun code GPL n'est intégré.

## 3. Choix rejetés et raisons

| Élément | Dépôt | Raison du rejet |
|---|---|---|
| Framework event-driven complet | Backtrader, Zipline | Redondant avec le pipeline 5 étages existant ; réimplémentation inutile (critère de la mission) |
| Code StockSharp | StockSharp | EULA propriétaire — aucune réutilisation possible |
| Agents LLM multiples | TradingAgents | Dépendance LLM runtime, coût non borné, zéro test de leur part — incompatible avec « zéro dépendance » et « pas de modification modèle sans validation » |
| Horloge/ledger LEAN complète | LEAN | 4574 lignes C# pour un besoin déjà couvert par `backtest.js` + scheduler |
| Émulateur par messages | StockSharp | Inspiration documentaire uniquement (licensure) |

## 4. Compatibilité et licence

Voir `docs/LICENSE-ANALYSIS.md` : aucun code des six dépôts n'est copié ;
les adaptations sont conceptuelles et documentées, les méthodes réutilisables
le sont sous licence permissive (MIT/Apache-2.0) avec attribution.
