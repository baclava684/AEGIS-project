# Alpha158 and factor analytics (Qlib-compatible)

Two dependency-free modules, ported from [Qlib](https://github.com/microsoft/qlib)
(Microsoft, MIT license, commit `8a16503`):

| Module | Role |
|---|---|
| `src/engine/research/alpha158.js` | Rolling operators and computation of the Alpha158 factors from daily bars |
| `src/engine/research/factorAnalytics.js` | Cross-sectional evaluation of a factor: IC, rank IC, ICIR, long-short, precision, groups, autocorrelation, turnover |

Tests: `tests/100-alpha158.test.js` (hand-checked vectors, pandas reference values, safeguards).

## 1. What was ported

### Factors (`alpha158.js`)

`computeAlpha158(bars, { windows })` returns `{ names, columns, meta, dates, length }`:

- `columns[NOM]` (`NOM` = factor name): `Float64Array` aligned with the bars, `NaN` = unknown value (never `0`);
- `meta[NOM]`: `{ family, window, expression }`; `expression` is the Qlib string **copied from
  `Alpha158DL.get_feature_config`** (`qlib/contrib/data/loader.py`);
- order and names identical to Qlib's.

| Group | Factors | Count |
|---|---|---|
| KBAR | `KMID KLEN KMID2 KUP KUP2 KLOW KLOW2 KSFT KSFT2` | 9 |
| Price ratios | `OPEN0 HIGH0 LOW0` (`$open/$close`, `$high/$close`, `$low/$close`) | 3 |
| Rolling families (per window) | `ROC MA STD BETA RSQR RESI MAX MIN QTLU QTLD RANK RSV IMAX IMIN IMXD CORR CORD CNTP CNTN CNTD SUMP SUMN SUMD VMA VSTD WVMA VSUMP VSUMN VSUMD` | 29 × windows |

With the default windows `[5, 10, 20, 30, 60]`: 9 + 3 + 29 × 5 = **157 factors**.
Qlib's full set has **158** because it includes `VWAP0` (see §2).

Exported operators (all take arrays or `Float64Array` as input and return a `Float64Array`):
`rollingMean`, `rollingSum`, `rollingStd` (ddof = 1), `rollingMax`, `rollingMin`,
`rollingQuantile(q)` (linear interpolation, position `q × (N − 1)`), `rollingRank`
(percentile rank of the last value, itself included, ties at average rank:
`(n_below + (n_equal + 1) / 2) / N`), `rollingIdxMax` / `rollingIdxMin`
(1-based position from the oldest bar, first occurrence), `rollingSlope`,
`rollingRsquare`, `rollingResi` (OLS of y on x = 1..N, last bar x = N; the residual is
`y_N − fit(N)`), `rollingCorr` (Pearson), `ref(series, d)`.

### Analytics (`factorAnalytics.js`)

Common input: `panel = [{ date, items: [{ id, pred, label }] }]`, `pred` = factor score,
`label` = raw realized return.

| Function | Qlib equivalent | Main output |
|---|---|---|
| `calcIc(panel)` | `calc_ic` | `ic[]`, `rankIc[]` per date; `icMean`, `icStd`, `icir`, `rankIcir` (ICIR = mean / standard deviation, ddof = 1) |
| `calcLongShort(panel, { quantile = 0.2 })` | `calc_long_short_return` | per date: `longReturn`, `shortReturn`, `qlibLongShort` = (top − bottom) / 2, `rawSpread` = top − bottom, `longAverage` |
| `longShortPrecision(panel, { quantile, isAlpha })` | `calc_long_short_prec` | `long[]` (share of returns > 0 in the top), `short[]` (share < 0 in the bottom) |
| `groupReturns(panel, { buckets = 5 })` | `_group_return` | `groups.Group1..GroupG` (sort by decreasing score, `len // G` stocks per group), `longShort`, `longAverage`, cumulative sum |
| `predRankAutocorr(panel, { lag = 1 })` | `_pred_autocorr` | correlation of the percentile ranks of the score between t and t − lag |
| `turnover(panel, { buckets = 5, lag = 1 })` | `_pred_turnover` | `top[]`, `bottom[]`: 1 − overlap / N |
| `analyzeFactor(panel, options)` | — | JSON report grouping all measures |

`qlibLongShort` (divided by 2) and the raw spread `rawSpread` are **two distinct fields**:
do not compare them without reading their names.

Dates that are too small are skipped and listed in `skipped` / `skippedCount`
(N = ⌊m × quantile⌋; skipped if N < 1 or m < 2 × N; `calcIc`: fewer than 3 stocks).
Items whose `pred` or `label` is not a finite number are discarded, never read as 0.
An undefined statistic is `null`.

## 2. Exact deviations from Qlib

1. **Full window required (`min_periods`).** Qlib calls pandas with `min_periods=1`: on the first
   N − 1 bars it returns values computed on a *partial* window (for example, `Rank` of a
   1-value window is 1.0). AEGIS returns `NaN` until N valid values are available. A window
   containing a missing value also gives `NaN`. The values obtained on a full window are
   identical to pandas' (relative difference ≤ 2 × 10⁻⁹ on the 157 factors, 400 random bars).
2. **Relative tolerance on zero variance.** `rollingRsquare` and `rollingCorr` (and the IC) return
   `NaN` when the standard deviation of a series in the window is ≤ 10⁻¹² × |mean| (zero dispersion
   up to rounding), instead of a floating-point `0/0` whose result depends on rounding. The
   tolerance is relative so as not to mistake a series of scale 10⁻⁶ for a constant series.
   `rollingSlope` and `rollingResi` of a constant series are 0 (as in Qlib).
3. **`VWAP0` omitted.** AEGIS bars (`open, high, low, close, volume`) have no `vwap` field; the
   `$vwap/$close` factor is not computed (157 instead of 158).
4. **No infinite value.** Any division by zero (e.g. `Log($volume/Ref($volume,1)+1)` when the
   previous day's volume is zero) gives `NaN`, never ±Infinity; Qlib would produce `inf`. Prices ≤ 0
   or non-finite and volumes < 0 are treated as missing. The comparisons
   `$close>Ref($close,1)` are `NaN` (and not `False`) when one of the two closes is missing.
5. **Analytics.** Turnover and autocorrelation of the **first date** are `null` (Qlib returns a
   turnover of 1 for lack of a previous score). The "previous score" is that of the previous date
   in `panel` (Qlib shifts by row of each instrument, which differs if a stock is missing on some
   days). On a dense panel without ties, the outputs match the Qlib/pandas code to within 10⁻¹⁶
   (IC, rank IC, long-short, precision, groups, autocorrelation, turnover).
6. **Rank IC and ties.** Rank IC is the Pearson correlation of **average ranks** (pandas /
   scipy `spearmanr`, hence Qlib). On the test vector (`pred = [.9,.8,.7,.4,.3,.2,.1,0,−.1,−.2]`,
   `label = [.05,.01,.03,0,.02,−.01,−.02,.01,−.03,−.04]`, the label 0.01 appears twice) this
   gives **0.820672**; the value 0.781818 corresponds to ordinal ranks (ties broken by order of
   appearance), which are only reached when there are no ties.
7. **Score ties.** Stocks with the same score are ordered by their input order in `items` (stable
   sort, like `nlargest(keep="first")`). pandas' `sort_values` is not stable: with many ties,
   Qlib's groups may differ slightly.

## 3. Usage

```js
import { computeAlpha158 } from '../src/engine/research/alpha158.js';
import { analyzeFactor } from '../src/engine/research/factorAnalytics.js';

// 1. Factors of one stock (bars sorted by increasing date)
const { names, columns, meta } = computeAlpha158(bars, { windows: [5, 10, 20, 30, 60] });
columns.MA20[bars.length - 1];   // NaN until 20 valid closes are available
meta.RSQR20.expression;          // 'Rsquare($close, 20)'

// 2. Evaluate a factor on the universe (one panel per date)
const panel = dates.map((date, t) => ({
  date,
  items: tickers.map((id) => ({ id, pred: facteur[id][t], label: rendementFutur[id][t] })),
}));
const rapport = analyzeFactor(panel, { quantile: 0.2, buckets: 5, lag: 1 });
rapport.ic.icir;                  // ICIR (null if undefined)
rapport.longShort.qlibLongShortMean; // (top − bottom) / 2
rapport.longShort.rawSpreadMean;     // top − bottom
```

Guidelines:

- bars must be **sorted by increasing date** (the order is not checked);
- `label` must be a return **after** the factor date (no look-ahead bias: each factor at bar t
  uses only bars ≤ t);
- windows are integers ≥ 2, without duplicates;
- cost: about 0.1 s for 2,500 bars × 157 factors (test < 1 s).

The Alpha158 factors are **research candidates**, not a validated signal: a high in-sample IC is
not proof. They must go through the research engine's out-of-sample validation (walk-forward,
multiple testing correction) before any use. This module is connected neither to the score nor to
the forecasts.

## 4. License and attribution

Adaptive port of Qlib, **MIT License, Copyright (c) Microsoft Corporation**, commit `8a16503`.
The factor expression strings are copied from `qlib/contrib/data/loader.py`; the operator
semantics come from `qlib/data/ops.py` and `qlib/data/_libs/rolling.pyx`; the analysis measures
come from `qlib/contrib/eva/alpha.py` and
`qlib/contrib/report/analysis_model/analysis_model_performance.py`.
The full notice appears in `THIRD_PARTY_NOTICES.md` (§8). No Qlib code is distributed and Qlib is
not a dependency.
