# Avis de licences tierces — AEGIS

AEGIS n'a **aucune dépendance runtime** (`package.json` : `dependencies: {}`).
Certaines portions de code sont néanmoins **dérivées** de projets tiers sous
licence permissive. Ces licences exigent que l'avis de copyright et l'avis de
permission accompagnent toute copie ou portion substantielle : ce fichier est
cet avis.

## 1. Inventaire des portions dérivées

| Fichier AEGIS | Œuvre amont | Licence amont | Nature |
|---|---|---|---|
| `src/engine/quant/credit.js` | `agent/src/quantlib/credit.py` | MIT (Vibe-Trading) | Port adaptatif JavaScript |
| `src/engine/quant/crossvalidation.js` | `agent/src/quantlib/crossvalidation.py` | MIT (Vibe-Trading) | Port adaptatif JavaScript |
| `src/engine/quant/factormodel.js` | `agent/src/quantlib/factormodel.py` | MIT (Vibe-Trading) | Port adaptatif JavaScript |
| `src/engine/quant/fixedincome.js` | `agent/src/quantlib/fixedincome.py` | MIT (Vibe-Trading) | Port adaptatif JavaScript |
| `src/engine/quant/options.js` | `agent/src/quantlib/options.py` | MIT (Vibe-Trading) | Port adaptatif JavaScript |
| `src/engine/quant/performance.js` | `agent/src/quantlib/performance.py` | MIT (Vibe-Trading) | Port adaptatif JavaScript |
| `src/engine/quant/risk.js` | `agent/src/quantlib/risk.py` | MIT (Vibe-Trading) | Port adaptatif JavaScript |
| `src/engine/quant/timeseries.js` | `agent/src/quantlib/timeseries.py` | MIT (Vibe-Trading) | Port adaptatif JavaScript |
| `src/engine/quant/varbacktest.js` | `agent/src/quantlib/var_backtest.py` | MIT (Vibe-Trading) | Port adaptatif JavaScript |
| `src/engine/quant/timeseries.js` (tables de MacKinnon) | `statsmodels/tsa/adfvalues.py` | BSD-3-Clause (statsmodels) | Tables de valeurs critiques et surfaces de p-values |
| `src/engine/statistics.js`, `portfolio.js`, `backtest.js`, `forecasting.js`, `scripts/benchmark-algorithm.js` | `agent/backtest/*.py` (Vibe-Trading) | MIT (Vibe-Trading) | Méthodes statistiques réimplémentées (Omega, inverse-volatilité, ERC, taux de diversification, hystérésis de régime, permutation, bootstrap, walk-forward, turnover) |
| `src/engine/quant/portfolioStats.js` | `Common/Statistics/PortfolioStatistics.cs`, `Statistics.cs`, `TradeStatistics.cs` (Lean) | Apache-2.0 (QuantConnect) | Port adaptatif JavaScript (§6) |
| `src/ingestion/historyQuality.js`, `live.js`, `quoteHistory.js` (date de séance, détections) | `yfinance/scrapers/history.py` | Apache-2.0 (yfinance) | Heuristiques réimplémentées (§7) |
| `src/engine/research/alpha158.js`, `factorAnalytics.js` | `qlib/contrib/data/loader.py`, `qlib/data/ops.py`, `qlib/contrib/eva/alpha.py` (Qlib) | MIT (Microsoft) | Expressions copiées, opérateurs et analytique portés (§8) |
| `vendor/lightweight-charts/lightweight-charts.standalone.production.js` | `lightweight-charts` 5.4.0 (TradingView) | Apache-2.0 | Fichier distribué tel quel (§9) |

`src/engine/research/biasAudit.js` est une œuvre originale d’AEGIS : il réimplémente
les *protocoles* `lookahead-analysis` et `recursive-analysis` décrits dans la documentation
publique de freqtrade (GPL-3.0), sans reprise de code (voir ADR-018). Aucune obligation de
licence freqtrade ne s'applique donc à AEGIS.

`src/engine/quant/linalg.js` est une œuvre originale d’AEGIS (aucune
dérive d'un fichier amont).

Chaque fichier dérivé porte en en-tête le nom du fichier amont, la licence et
les écarts d'adaptation. Vérification du 2026-12-03 : les neuf fichiers amont
portés ne contiennent aucune référence à Qlib ni à une autre dépendance tierce
(le `NOTICE` de Vibe-Trading mentionne Qlib pour d'autres modules, non portés
ici).

## 2. Vibe-Trading — MIT License

Source : <https://github.com/HKUDS/Vibe-Trading> (fichier `LICENSE`, vérifié
via l'API GitHub le 2026-12-03). `NOTICE` amont : « Copyright 2026 HKUDS
contributors. This product includes software developed at HKUDS
(https://github.com/HKUDS). »

```
MIT License

Copyright (c) 2026 Vibe-Trading Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 3. statsmodels — BSD 3-Clause License

Source : <https://github.com/statsmodels/statsmodels> (fichier `LICENSE.txt`,
vérifié via l'API GitHub le 2026-12-03). Portion reprise : les tables
`tau_star`, `tau_min`, `tau_max` et `smallp` de `statsmodels/tsa/adfvalues.py`
(copyright MacKinnon 1994, 2010), utilisées par `mackinnonP` et `mackinnonCrit`
dans `src/engine/quant/timeseries.js`.

```
Copyright (C) 2006, Jonathan E. Taylor
All rights reserved.

Copyright (c) 2006-2008 Scipy Developers.
All rights reserved.

Copyright (c) 2009-2018 statsmodels Developers.
All rights reserved.


Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

  a. Redistributions of source code must retain the above copyright notice,
     this list of conditions and the following disclaimer.
  b. Redistributions in binary form must reproduce the above copyright
     notice, this list of conditions and the following disclaimer in the
     documentation and/or other materials provided with the distribution.
  c. Neither the name of statsmodels nor the names of its contributors
     may be used to endorse or promote products derived from this software
     without specific prior written permission.


THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED. IN NO EVENT SHALL STATSMODELS OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT
LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY
OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH
DAMAGE.
```

## 4. Dépôts étudiés sans réutilisation de code

| Dépôt | Licence | Statut |
|---|---|---|
| Backtrader | GPL-3.0 | **Aucun code** repris ni dérivé — étude conceptuelle |
| StockSharp | EULA propriétaire | **Aucun code** repris — étude documentaire |
| Zipline | Apache-2.0 | Aucun code repris — étude conceptuelle |
| QuantConnect LEAN | Apache-2.0 | Aucun code repris — référence architecturale |
| TradingAgents | Apache-2.0 | Aucun code repris — étude conceptuelle |

## 5. Données de validation

Le banc sur données réelles (`scripts/benchmark-real-data.js`) lit un fichier
CSV **non distribué** dans ce dépôt :
`plotly/datasets` — `all_stocks_5yr.csv` (licence MIT du dépôt, clôtures
journalières S&P 500 2013-2018). Le fichier n'est ni commité ni redistribué
ici ; seule son empreinte SHA-256 figure dans les rapports de benchmark.

## 6. QuantConnect LEAN — statistiques de portefeuille (Apache-2.0)

`src/engine/quant/portfolioStats.js` est un port adaptatif en JavaScript de
définitions et formules issues de **QuantConnect LEAN** (dépôt
`QuantConnect/Lean`), « Copyright 2014 QuantConnect Corporation », sous
**licence Apache, version 2.0** (<http://www.apache.org/licenses/LICENSE-2.0>) :

- `Common/Statistics/PortfolioStatistics.cs` (bêta, alpha, tracking error,
  information ratio, Treynor) ;
- `Common/Statistics/Statistics.cs` (performance annualisée, tracking error) ;
- `Common/Statistics/TradeStatistics.cs` (taux de gain, payoff, profit
  factor, espérance, drawdown de trades clos, séries consécutives).

Modifications apportées (Apache-2.0 §4(b)) : réécriture en JavaScript sans
dépendance ; valeurs indéfinies renvoyées sous forme de `null` au lieu de `0` ;
suppression du plafond à 10 du profit factor et du ratio profit/drawdown ;
écart-type d'échantillon (ddof = 1) pour le Sharpe et le Sortino de trades ;
ajout de statistiques absentes de LEAN (ratios de Martin, Pain, tail ratio,
Common Sense Ratio, SQN, Kelly, statistiques glissantes). Le texte intégral de
la licence Apache-2.0 est disponible à l'adresse ci-dessus ; aucune mention
« NOTICE » de LEAN n'est requise pour les fichiers portés.

Les dépôts `backtesting.py` (AGPL-3.0) et `vectorbt` (Apache-2.0 avec clause
Commons Clause) n'ont été consultés que pour des formules mathématiques
publiques ; **aucun code** n'en a été repris.

## 7. yfinance — qualité des barres journalières (Apache-2.0)

`src/ingestion/historyQuality.js` (et son câblage dans `src/ingestion/live.js` et
`src/ingestion/quoteHistory.js`) est un port adaptatif en JavaScript de
**heuristiques de détection** issues de **yfinance** (dépôt `ranaroussi/yfinance`,
auteur « Ran Aroussi » et contributeurs), sous **licence Apache, version 2.0**
(<http://www.apache.org/licenses/LICENSE-2.0>), fichier amont
`yfinance/scrapers/history.py` (révision `76a5107`) :

- `_fix_zeroes` (cellules nulles/absentes, clôture ou ouverture hors [bas, haut],
  volume nul avec amplitude ou avec variation de clôture > 5 %) ;
- `_fix_unit_random_mixups` (erreurs d'unité ×100 / ÷100 repérées par le ratio à la
  médiane des voisins arrondi au multiple de 20) ;
- `_fix_bad_stock_splits` (saut de prix voisin de l'inverse du ratio du split) ;
- `history()` (dates journalières dans le fuseau de la place, doublons de date
  éliminés en gardant la première occurrence).

Modifications apportées (Apache-2.0 §4(b)) : réécriture en JavaScript sans
dépendance (ni pandas, numpy ni scipy) ; **détection seule** — aucune des
réparations de yfinance (reconstruction par données intraday, mise à l'échelle,
ré-ajustement des splits) n'est reprise : les anomalies sont signalées par des
drapeaux `quality_flags` et un facteur suggéré, jamais corrigées ; médiane des
voisins temporels sur la clôture (et non filtre médian 3×3 sur toutes les colonnes) ;
détection ajoutée d'un changement d'unité durable (≥ 5 barres) et du double
ajustement de split (signalé, non corrigé) ; valeurs inconnues renvoyées sous forme
de `null` au lieu de `0`. Le texte intégral de la licence Apache-2.0 est disponible
à l'adresse ci-dessus ; yfinance ne fournit pas de fichier `NOTICE` à reproduire.
Voir aussi `docs/HISTORY-QUALITY.md`.

## 8. Qlib — MIT License (Alpha158 et analytique de facteurs)

Source : <https://github.com/microsoft/qlib> (commit `8a16503`, fichier `LICENSE`).
Copyright (c) Microsoft Corporation.

| Fichier AEGIS | Œuvre amont | Nature |
|---|---|---|
| `src/engine/research/alpha158.js` | `qlib/contrib/data/loader.py` (`Alpha158DL.get_feature_config`), `qlib/data/ops.py`, `qlib/data/_libs/rolling.pyx` | Port JavaScript : les chaînes d'expressions des facteurs (`meta[NOM].expression`) sont **recopiées telles quelles** de `loader.py` ; la sémantique des opérateurs glissants est réimplémentée |
| `src/engine/research/factorAnalytics.js` | `qlib/contrib/eva/alpha.py`, `qlib/contrib/report/analysis_model/analysis_model_performance.py` | Réimplémentation des mesures IC, rank IC, long-short, précision, groupes, autocorrélation et turnover |

Écarts d'adaptation : voir `docs/ALPHA158.md`. Aucun fichier de Qlib n'est
distribué dans ce dépôt ; Qlib n'est pas une dépendance (`dependencies: {}`).

```
MIT License

Copyright (c) Microsoft Corporation.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 9. TradingView Lightweight Charts™ — Apache-2.0 (bibliothèque vendorisée)

- Version 5.4.0, copiée telle quelle dans `vendor/lightweight-charts/` depuis le paquet npm officiel
  (`https://registry.npmjs.org/lightweight-charts/-/lightweight-charts-5.4.0.tgz`, intégrité
  `sha512-DElrN5H4…MCKw==` consignée dans `vendor/lightweight-charts/manifest.json`). Aucune modification.
- Texte de licence : `vendor/lightweight-charts/LICENSE` (Apache License 2.0).
- Avis d'attribution (fichier `vendor/lightweight-charts/NOTICE`) :

  > TradingView Lightweight Charts™
  > Copyright (с) 2025 TradingView, Inc. https://www.tradingview.com/

- Conformément à la licence, chaque graphique affiche le lien d'attribution vers tradingview.com
  (option `attributionLogo`), et la légende du graphique mentionne « TradingView Lightweight Charts™ ».

## 10. IBM Plex — SIL Open Font License 1.1 (police vendorisée)

- Fichiers WOFF2 non modifiés dans `vendor/ibm-plex/` (Sans, Sans Condensed, Mono). Provenance et empreintes : `manifest.json`.
- Copyright © 2017 IBM Corp., nom réservé « Plex ». Texte complet : `vendor/ibm-plex/LICENSE`.
- Le nom AEGIS des logos est vectorisé depuis IBM Plex Sans Condensed, usage permis par la licence.

## 11. FinRL, PyPortfolioOpt et Riskfolio-Lib — méthodes portées

| Projet | Commit | Portion | Fichier AEGIS |
|---|---|---|---|
| FinRL (MIT) | `f99a934` | `calculate_turbulence`, seuil au 90e centile | `src/engine/research/ossStrategies.js` |
| PyPortfolioOpt (MIT) | `a6638d2` | `_ledoit_wolf_constant_correlation`, `min_volatility` | `src/engine/quant/allocation.js` |
| Riskfolio-Lib (BSD-3-Clause) | `344b899` | `CDaR_Abs`, portefeuille à CDaR minimale | `src/engine/quant/allocation.js` |

Le modèle linéaire et TopkDropout viennent de Qlib (licence en section 8). NautilusTrader (LGPL) : principe de limitation seulement, aucun code copié.

FinRL :

```
The MIT License (MIT)

Copyright (c) 2024 AI4Finance Foundation Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

PyPortfolioOpt :

```
MIT License

Copyright (c) 2018 Robert Andrew Martin

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Riskfolio-Lib :

```
Copyright (c) 2020-2026, Dany Cajas
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

* Neither the name of Riskfolio-Lib nor the names of its
  contributors may be used to endorse or promote products derived from
  this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## 12. Electron et Chromium — application de bureau

Les paquets installables contiennent Electron (MIT, © Electron contributors, © GitHub Inc.) et Chromium. Leurs avis complets sont livrés
avec l'application : `LICENSE.electron.txt` et `LICENSES.chromium.html`.
