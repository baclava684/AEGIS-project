# Comparatif des 8 projets open source — 2026-12-22

Méthode : licence lue dans chaque dépôt, activité relevée par l'API GitHub le 2026-12-22, code lu au commit indiqué.
Aucun de ces projets n'a été exécuté ici : la colonne Performance décrit l'architecture, ce n'est pas une mesure.

| Projet | Licence | Dernière activité | Commit lu | Décision |
|---|---|---|---|---|
| QuantConnect LEAN | Apache-2.0 | 2026-12-22 | `aac96bd` | Formules portées, moteur non intégré |
| NautilusTrader | LGPL-3.0 | 2026-12-22 | `012cfaf` | Idées : états, limiteur de cadence |
| Microsoft Qlib | MIT | 2026-12-09 | `8a16503` | Alpha158, modèle linéaire et TopkDropout portés |
| FinRL | MIT | 2026-12-15 | `f99a934` | Turbulence portée et testée, apprentissage écarté |
| vectorbt | Apache-2.0 + Commons Clause | 2026-11-28 | `16eae93` | Idées seulement |
| backtesting.py | AGPL-3.0 | 2026-08-05 | `ca2e261` | Idées seulement |
| Riskfolio-Lib | BSD-3-Clause | 2026-11-04 | `344b899` | CDaR portée et testée |
| PyPortfolioOpt | MIT | 2026-07-07 | `a6638d2` | Ledoit-Wolf et variance minimale portés et testés |

## Fiches

### QuantConnect LEAN
- **Architecture** : moteur événementiel C#, algorithmes C# ou Python, nombreux connecteurs de courtage.
- **Exigences** : .NET, données au format LEAN, image Docker conseillée. **Intégration** : lourde.
- **Performance** : conçu pour l'intrajournalier multi-actifs, bien au-delà d'un besoin quotidien.
- **Sécurité** : les connecteurs réels élargissent la surface d'attaque. **Valeur** : ses statistiques, déjà portées
  dans `src/engine/quant/portfolioStats.js`.

### NautilusTrader
- **Architecture** : cœur Rust en une trentaine de crates, interface Python. Machine à états d'ordres explicite
  (`OrderStatus::transition`), moteur de risque séparé avec états `Active`, `Halted`, `Reducing`, module de rapprochement.
- **Exigences** : chaîne Rust récente ou paquet Python binaire. **Intégration** : lourde. La LGPL autorise l'usage comme
  bibliothèque, pas la copie de code dans un projet MIT.
- **Performance** : la meilleure du lot par conception. **Sécurité** : projet outillé (`deny.toml`, `osv-scanner.toml`),
  mais adaptateurs réels à désactiver.
- **Valeur** : confirme trois choix d'AEGIS, écrits indépendamment : transitions fermées, risque avant exécution,
  mode où seules les ventes restent possibles.

### Microsoft Qlib
- **Architecture** : chaîne de recherche Python : données, facteurs, modèles, évaluation.
- **Exigences** : pandas, Cython, cvxpy, PyTorch selon les modèles. **Intégration** : lourde en bloc, simple par morceaux.
- **Performance** : bonne sur grands panneaux grâce à son format binaire. **Sécurité** : modèles sérialisés, à ne jamais
  charger depuis une source inconnue. **Valeur** : 157 facteurs portés (`docs/ALPHA158.md`).

### FinRL
- **Architecture** : environnements d'apprentissage par renforcement au-dessus de Gym, Stable-Baselines3 et Ray.
- **Exigences** : PyTorch, Ray, GPU utile. **Intégration** : lourde. **Performance** : entraînement coûteux.
- **Sécurité** : grand arbre de dépendances. **Valeur** : faible ici, résultats instables et difficiles à valider.

### vectorbt
- **Architecture** : simulation vectorisée numpy et numba, moteur Rust facultatif.
- **Exigences** : Python ≥ 3.11, pandas 3. **Intégration** : moyenne. **Performance** : très bonne pour balayer des paramètres.
- **Sécurité** : rien de particulier. La **Commons Clause** interdit de vendre le logiciel : ce n'est pas une licence
  libre au sens de l'OSI. **Valeur** : balayage déjà couvert, avec correction des tests multiples.

### backtesting.py
- **Architecture** : une classe `Strategy`, un moteur barre par barre, graphiques Bokeh. Un seul titre à la fois.
- **Exigences** : numpy, pandas, Bokeh. **Intégration** : simple. **Performance** : suffisante sur un titre.
- **Sécurité** : l'**AGPL** imposerait sa licence au service. **Valeur** : pas de portefeuille, donc insuffisant.

### Riskfolio-Lib
- **Architecture** : optimisation convexe cvxpy, plus de vingt mesures de risque, HRP et HERC, cœur C++.
- **Exigences** : Python ≥ 3.10, cvxpy ≥ 1.7, scipy, vectorbt. **Intégration** : moyenne, par un processus Python à part.
- **Performance** : dépend du solveur ; lente sur les programmes coniques. **Sécurité** : extensions compilées.
- **Valeur** : la CDaR est portée comme mesure et comme allocation. L'allocation échoue à la validation.

### PyPortfolioOpt
- **Architecture** : 3 500 lignes claires : covariance rétrécie, frontière efficiente, Black-Litterman, HRP, CLA.
- **Exigences** : Python ≥ 3.10, cvxpy, scipy. **Intégration** : moyenne. **Performance** : bonne à cette échelle.
- **Sécurité** : rien de particulier. **Valeur** : estimateur Ledoit-Wolf exact et variance minimale portés. La volatilité baisse, pas le rendement par unité de risque.

## Conclusion

Les méthodes portées ont été testées hors échantillon : aucune ne passe la validation (ADR-022).

Aucune dépendance ajoutée. AEGIS traite des barres quotidiennes sur quelques centaines de titres dans un seul processus.
Un second environnement (.NET, Rust ou Python scientifique) coûterait plus en exploitation et en sécurité qu'il n'apporterait.
Le premier manque réel est la donnée (composition historique, titres radiés), pas le moteur.
