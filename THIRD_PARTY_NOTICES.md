# Avis de licences tierces — Méridien

Méridien n'a **aucune dépendance runtime** (`package.json` : `dependencies: {}`).
Certaines portions de code sont néanmoins **dérivées** de projets tiers sous
licence permissive. Ces licences exigent que l'avis de copyright et l'avis de
permission accompagnent toute copie ou portion substantielle : ce fichier est
cet avis.

## 1. Inventaire des portions dérivées

| Fichier Méridien | Œuvre amont | Licence amont | Nature |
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

`src/engine/quant/linalg.js` est une œuvre originale de Méridien (aucune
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
