# License analysis

- **Date**: 2026-12-02 (Phase 3); **revision**: 2026-12-03 after an audit of the
  `src/engine/quant/` ports and the addition of `THIRD_PARTY_NOTICES.md`.
- **Rule**: no integration of external code without a license check.
- **Repository license**: **MIT** (`LICENSE` file at the root, `license` field in `package.json`). Third-party notices (Vibe-Trading MIT, statsmodels BSD-3 tables) remain in `THIRD_PARTY_NOTICES.md` and are compatible with this permissive license.
- **Status**: zero runtime dependency (`package.json`, `DEPENDENCIES.md`), but
  **ten modules** of `src/engine/quant/` are ports of third-party code under a
  permissive license. The notices required by these licenses are in
  [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md).

## 1. Licenses of the six repositories studied (checked through the GitHub API on 2026-12-03)

| Repository | License | Code status | Decision |
|---|---|---|---|
| Backtrader | **GPL-3.0** | Strong copyleft: any derivative must be GPL | **Excluded** — no copy, no derived code. Conceptual study |
| StockSharp | **Proprietary EULA** ("Other" license on GitHub) | Use under proprietary terms | **Excluded** — no reuse, even partial |
| Zipline | Apache-2.0 | Permissive, attribution required | No code reused — conceptual study |
| QuantConnect LEAN | Apache-2.0 | Permissive, attribution required | No code reused — architectural reference |
| TradingAgents | Apache-2.0 | Permissive | No code reused — conceptual study |
| Vibe-Trading | **MIT** (+ `NOTICE`) | Permissive | **Derived code ported** (§3); zero runtime dependency maintained |

## 2. Compatibility with AEGIS

- **No runtime dependency**: `package.json` declares no package. The
  "licenses before integration" criterion remains satisfied at the source.
- **GPL/proprietary kept at a distance**: Backtrader and StockSharp are not
  cloned into the repository; no risk of contamination by accidental copying.
- **MIT and BSD-3 are compatible** with a proprietary project or one under a
  permissive license, provided the notices are kept — which is now done.

## 3. Derived code actually present (ported)

Nine JavaScript modules are **adapted ports** of Python files from
`agent/src/quantlib/` (Vibe-Trading, MIT). `linalg.js` is original.

| AEGIS file | Upstream file (Vibe-Trading, MIT) |
|---|---|
| `src/engine/quant/credit.js` | `agent/src/quantlib/credit.py` |
| `src/engine/quant/crossvalidation.js` | `agent/src/quantlib/crossvalidation.py` |
| `src/engine/quant/factormodel.js` | `agent/src/quantlib/factormodel.py` |
| `src/engine/quant/fixedincome.js` | `agent/src/quantlib/fixedincome.py` |
| `src/engine/quant/options.js` | `agent/src/quantlib/options.py` |
| `src/engine/quant/performance.js` | `agent/src/quantlib/performance.py` |
| `src/engine/quant/risk.js` | `agent/src/quantlib/risk.py` |
| `src/engine/quant/timeseries.js` | `agent/src/quantlib/timeseries.py` |
| `src/engine/quant/varbacktest.js` | `agent/src/quantlib/var_backtest.py` |

In addition:

- the **MacKinnon tables** from `statsmodels/tsa/adfvalues.py` (**BSD-3-Clause**)
  reused in `timeseries.js`;
- **nine statistical methods** reimplemented after `agent/backtest/` of
  Vibe-Trading (MIT): permutation test, bootstrap CI of the Sharpe ratio,
  walk-forward, turnover, Omega ratio, inverse volatility, ERC, diversification
  ratio, regime hysteresis — in `scripts/benchmark-algorithm.js`,
  `src/engine/statistics.js`, `portfolio.js`, `backtest.js`, `forecasting.js`.

**Correction to the previous version of this document**: it stated
"no file imported, nine methods reimplemented" and pointed to an ephemeral clone
(`/tmp/studies/…`) for the full MIT license. That was insufficient with
respect to the MIT clause ("The above copyright notice and this permission
notice shall be included in all copies or substantial portions") and the
BSD-3 clause (a). `THIRD_PARTY_NOTICES.md` now contains both full
texts and the file-by-file inventory.

## 4. Checks performed

- Vibe-Trading's license, `NOTICE` and MIT text reread from the upstream repository
  (GitHub API, 2026-12-03). Copyright: "Copyright (c) 2026 Vibe-Trading
  Contributors"; `NOTICE`: "Copyright 2026 HKUDS contributors".
- BSD-3 license and `adfvalues.py` header reread from `statsmodels`.
- The nine ported upstream files reference **no** third-party dependency
  (Qlib, etc.): the upstream `NOTICE` mentions Qlib for other modules, not
  ported here.
- Derived files carry in their header the upstream file name, the license
  and the adaptation differences.

## 5. Project license

The root repository now contains a `LICENSE` file (**MIT**, copyright
2026 baclava684) and `package.json` declares `"license": "MIT"`. This choice is
compatible with the incorporated third-party portions (Vibe-Trading MIT,
statsmodels BSD-3, notices kept in `THIRD_PARTY_NOTICES.md`). The
`LICENSE` file explicitly states that third-party components remain under
their respective licenses.
