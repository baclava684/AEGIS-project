# Third-party license notices — AEGIS

AEGIS has **no runtime dependency** (`package.json`: `dependencies: {}`).
Some portions of code are nevertheless **derived** from third-party projects under a
permissive license. These licenses require the copyright notice and the permission
notice to accompany any copy or substantial portion: this file is
that notice.

## 1. Inventory of derived portions

| AEGIS file | Upstream work | Upstream license | Nature |
|---|---|---|---|
| `src/engine/quant/credit.js` | `agent/src/quantlib/credit.py` | MIT (Vibe-Trading) | Adapted JavaScript port |
| `src/engine/quant/crossvalidation.js` | `agent/src/quantlib/crossvalidation.py` | MIT (Vibe-Trading) | Adapted JavaScript port |
| `src/engine/quant/factormodel.js` | `agent/src/quantlib/factormodel.py` | MIT (Vibe-Trading) | Adapted JavaScript port |
| `src/engine/quant/fixedincome.js` | `agent/src/quantlib/fixedincome.py` | MIT (Vibe-Trading) | Adapted JavaScript port |
| `src/engine/quant/options.js` | `agent/src/quantlib/options.py` | MIT (Vibe-Trading) | Adapted JavaScript port |
| `src/engine/quant/performance.js` | `agent/src/quantlib/performance.py` | MIT (Vibe-Trading) | Adapted JavaScript port |
| `src/engine/quant/risk.js` | `agent/src/quantlib/risk.py` | MIT (Vibe-Trading) | Adapted JavaScript port |
| `src/engine/quant/timeseries.js` | `agent/src/quantlib/timeseries.py` | MIT (Vibe-Trading) | Adapted JavaScript port |
| `src/engine/quant/varbacktest.js` | `agent/src/quantlib/var_backtest.py` | MIT (Vibe-Trading) | Adapted JavaScript port |
| `src/engine/quant/timeseries.js` (MacKinnon tables) | `statsmodels/tsa/adfvalues.py` | BSD-3-Clause (statsmodels) | Critical value tables and p-value surfaces |
| `src/engine/statistics.js`, `portfolio.js`, `backtest.js`, `forecasting.js`, `scripts/benchmark-algorithm.js` | `agent/backtest/*.py` (Vibe-Trading) | MIT (Vibe-Trading) | Reimplemented statistical methods (Omega, inverse volatility, ERC, diversification ratio, regime hysteresis, permutation, bootstrap, walk-forward, turnover) |
| `src/engine/quant/portfolioStats.js` | `Common/Statistics/PortfolioStatistics.cs`, `Statistics.cs`, `TradeStatistics.cs` (Lean) | Apache-2.0 (QuantConnect) | Adapted JavaScript port (§6) |
| `src/ingestion/historyQuality.js`, `live.js`, `quoteHistory.js` (session date, detections) | `yfinance/scrapers/history.py` | Apache-2.0 (yfinance) | Reimplemented heuristics (§7) |
| `src/engine/research/alpha158.js`, `factorAnalytics.js` | `qlib/contrib/data/loader.py`, `qlib/data/ops.py`, `qlib/contrib/eva/alpha.py` (Qlib) | MIT (Microsoft) | Expressions copied, operators and analytics ported (§8) |
| `vendor/lightweight-charts/lightweight-charts.standalone.production.js` | `lightweight-charts` 5.4.0 (TradingView) | Apache-2.0 | File distributed as is (§9) |

`src/engine/research/biasAudit.js` is an original AEGIS work: it reimplements
the `lookahead-analysis` and `recursive-analysis` *protocols* described in the public
documentation of freqtrade (GPL-3.0), without reusing any code (see ADR-018). No freqtrade
license obligation therefore applies to AEGIS.

`src/engine/quant/linalg.js` is an original AEGIS work (not
derived from any upstream file).

Each derived file carries in its header the upstream file name, the license and
the adaptation differences. Check of 2026-12-03: the nine ported upstream files
contain no reference to Qlib or to any other third-party dependency
(Vibe-Trading's `NOTICE` mentions Qlib for other modules, not ported
here).

## 2. Vibe-Trading — MIT License

Source: <https://github.com/HKUDS/Vibe-Trading> (`LICENSE` file, checked
through the GitHub API on 2026-12-03). Upstream `NOTICE`: "Copyright 2026 HKUDS
contributors. This product includes software developed at HKUDS
(https://github.com/HKUDS). "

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

Source: <https://github.com/statsmodels/statsmodels> (`LICENSE.txt` file,
checked through the GitHub API on 2026-12-03). Portion reused: the tables
`tau_star`, `tau_min`, `tau_max` and `smallp` of `statsmodels/tsa/adfvalues.py`
(copyright MacKinnon 1994, 2010), used by `mackinnonP` and `mackinnonCrit`
in `src/engine/quant/timeseries.js`.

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

## 4. Repositories studied without code reuse

| Repository | License | Status |
|---|---|---|
| Backtrader | GPL-3.0 | **No code** reused or derived — conceptual study |
| StockSharp | Proprietary EULA | **No code** reused — documentary study |
| Zipline | Apache-2.0 | No code reused — conceptual study |
| QuantConnect LEAN | Apache-2.0 | No code reused — architectural reference |
| TradingAgents | Apache-2.0 | No code reused — conceptual study |
| arch (Kevin Sheppard) | NCSA | No code reused — reference p-values of tests 162, computed with version 9.0.0 |

## 5. Validation data

The real-data benchmark (`scripts/benchmark-real-data.js`) reads a CSV
file **not distributed** in this repository:
`plotly/datasets` — `all_stocks_5yr.csv` (repository MIT license, daily
S&P 500 closes 2013-2018). The file is neither committed nor redistributed
here; only its SHA-256 fingerprint appears in the benchmark reports.

`tests/fixtures/exchange-calendars-reference.json` holds closed days and closing times computed with
`exchange_calendars` 4.13.4 (Apache-2.0, https://github.com/gerrymanoim/exchange_calendars), used as an independent
reference by tests 160. No code of this library is copied or shipped.

## 6. QuantConnect LEAN — portfolio statistics (Apache-2.0)

`src/engine/quant/portfolioStats.js` is an adapted JavaScript port of
definitions and formulas from **QuantConnect LEAN** (repository
`QuantConnect/Lean`), "Copyright 2014 QuantConnect Corporation", under the
**Apache License, Version 2.0** (<http://www.apache.org/licenses/LICENSE-2.0>):

- `Common/Statistics/PortfolioStatistics.cs` (beta, alpha, tracking error,
  information ratio, Treynor);
- `Common/Statistics/Statistics.cs` (annualized performance, tracking error);
- `Common/Statistics/TradeStatistics.cs` (win rate, payoff, profit
  factor, expectancy, closed-trade drawdown, consecutive streaks).

Changes made (Apache-2.0 §4(b)): rewrite in dependency-free
JavaScript; undefined values returned as `null` instead of `0`;
removal of the cap at 10 on profit factor and profit/drawdown ratio;
sample standard deviation (ddof = 1) for the trade Sharpe and Sortino;
addition of statistics absent from LEAN (Martin, Pain, tail ratio,
Common Sense Ratio, SQN, Kelly, rolling statistics). The full text of
the Apache-2.0 license is available at the address above; no LEAN
"NOTICE" statement is required for the ported files.

The `backtesting.py` (AGPL-3.0) and `vectorbt` (Apache-2.0 with a
Commons Clause) repositories were consulted only for public mathematical
formulas; **no code** was reused from them.

## 7. yfinance — daily bar quality (Apache-2.0)

`src/ingestion/historyQuality.js` (and its wiring in `src/ingestion/live.js` and
`src/ingestion/quoteHistory.js`) is an adapted JavaScript port of
**detection heuristics** from **yfinance** (repository `ranaroussi/yfinance`,
author "Ran Aroussi" and contributors), under the **Apache License, Version 2.0**
(<http://www.apache.org/licenses/LICENSE-2.0>), upstream file
`yfinance/scrapers/history.py` (revision `76a5107`):

- `_fix_zeroes` (null/missing cells, close or open outside [low, high],
  zero volume with a price range or with a close change > 5%);
- `_fix_unit_random_mixups` (×100 / ÷100 unit errors spotted by the ratio to the
  median of neighbors rounded to a multiple of 20);
- `_fix_bad_stock_splits` (price jump close to the inverse of the split ratio);
- `history()` (daily dates in the exchange's time zone, duplicate dates
  removed by keeping the first occurrence).

Changes made (Apache-2.0 §4(b)): rewrite in dependency-free JavaScript
(no pandas, numpy or scipy); **detection only** — none of yfinance's
repairs (reconstruction from intraday data, rescaling,
split re-adjustment) is reused: anomalies are reported by
`quality_flags` flags and a suggested factor, never corrected; median of
temporal neighbors on the close (not a 3×3 median filter over all columns);
added detection of a lasting unit change (≥ 5 bars) and of double
split adjustment (reported, not corrected); unknown values returned as
`null` instead of `0`. The full text of the Apache-2.0 license is available
at the address above; yfinance provides no `NOTICE` file to reproduce.
See also `docs/HISTORY-QUALITY.md`.

## 8. Qlib — MIT License (Alpha158 and factor analytics)

Source: <https://github.com/microsoft/qlib> (commit `8a16503`, `LICENSE` file).
Copyright (c) Microsoft Corporation.

| AEGIS file | Upstream work | Nature |
|---|---|---|
| `src/engine/research/alpha158.js` | `qlib/contrib/data/loader.py` (`Alpha158DL.get_feature_config`), `qlib/data/ops.py`, `qlib/data/_libs/rolling.pyx` | JavaScript port: the factor expression strings (`meta[NOM].expression`) are **copied verbatim** from `loader.py`; the semantics of the rolling operators are reimplemented |
| `src/engine/research/factorAnalytics.js` | `qlib/contrib/eva/alpha.py`, `qlib/contrib/report/analysis_model/analysis_model_performance.py` | Reimplementation of the IC, rank IC, long-short, precision, group, autocorrelation and turnover measures |

Adaptation differences: see `docs/ALPHA158.md`. No Qlib file is
distributed in this repository; Qlib is not a dependency (`dependencies: {}`).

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

## 9. TradingView Lightweight Charts™ — Apache-2.0 (vendored library)

- Version 5.4.0, copied as is into `vendor/lightweight-charts/` from the official npm package
  (`https://registry.npmjs.org/lightweight-charts/-/lightweight-charts-5.4.0.tgz`, integrity
  `sha512-DElrN5H4…MCKw==` recorded in `vendor/lightweight-charts/manifest.json`). No modification.
- License text: `vendor/lightweight-charts/LICENSE` (Apache License 2.0).
- Attribution notice (file `vendor/lightweight-charts/NOTICE`):

  > TradingView Lightweight Charts™
  > Copyright (с) 2025 TradingView, Inc. https://www.tradingview.com/

- In accordance with the license, each chart displays the attribution link to tradingview.com
  (`attributionLogo` option), and the chart legend mentions "TradingView Lightweight Charts™".

## 10. IBM Plex — SIL Open Font License 1.1 (vendored font)

- Unmodified WOFF2 files in `vendor/ibm-plex/` (Sans, Sans Condensed, Mono). Provenance and fingerprints: `manifest.json`.
- Copyright © 2017 IBM Corp., reserved name "Plex". Full text: `vendor/ibm-plex/LICENSE`.
- The AEGIS name in the logos is converted to vector paths from IBM Plex Sans Condensed, a use permitted by the license.

## 11. FinRL, PyPortfolioOpt and Riskfolio-Lib — ported methods

| Project | Commit | Portion | AEGIS file |
|---|---|---|---|
| FinRL (MIT) | `f99a934` | `calculate_turbulence`, threshold at the 90th percentile | `src/engine/research/ossStrategies.js` |
| PyPortfolioOpt (MIT) | `a6638d2` | `_ledoit_wolf_constant_correlation`, `min_volatility` | `src/engine/quant/allocation.js` |
| Riskfolio-Lib (BSD-3-Clause) | `344b899` | `CDaR_Abs`, minimum CDaR portfolio | `src/engine/quant/allocation.js` |

The linear model and TopkDropout come from Qlib (license in section 8). NautilusTrader (LGPL): limitation principle only, no code copied.

FinRL:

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

PyPortfolioOpt:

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

Riskfolio-Lib:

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

## 13. Promo video — music (CC BY 4.0)

"Beauty Flow" by Kevin MacLeod (incompetech.com), licensed under Creative Commons: By Attribution 4.0,
<https://creativecommons.org/licenses/by/4.0/>. Source: <https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1900008>,
license read on the track page on 2026-12-22. Changes: excerpt, fades, adjusted volume. Files: `assets/promo.mp4`,
`promo/public/music/beauty-flow-excerpt.m4a`. They are not covered by the MIT License of AEGIS.
