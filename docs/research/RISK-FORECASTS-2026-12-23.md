# Does the Risk page underestimate the risk? — 23 December 2026

**On average, no. During a shock, yes: about twice.** And the calmest weights deliver about two thirds of the reduction they promise.

Code: `src/engine/validation/riskForecasts.js`. Command: `node scripts/benchmark-risk-forecasts.js --data <file>`. Complete results: [risk-forecasts-2026-12-23.json](../benchmarks/risk-forecasts-2026-12-23.json).

## Protocol

- Real prices: `plotly/datasets`, `all_stocks_5yr.csv` (MIT), sha256 `6aea253c…`. 470 stocks of the S&P 500 with a complete history, 2013-02-08 to 2018-02-07.
- 36 windows of 21 sessions that do not overlap. The first 500 sessions are used for warm-up.
- At each window, 40 portfolios drawn at random for each size (5, 10 and 20 stocks), at most 12.5% per stock (20% with 5 stocks).
- The figures are computed by the functions of the Risk page, on the past only, then compared with the following 21 sessions at constant weights.
- Intervals at 95% by resampling blocks of 3 windows. The portfolios of a window share the same market: they are never counted as independent.
- Rule fixed before the computation: a bias is declared only if the whole interval is on one side of the right value.

## Volatility and loss shown by the page

Realised volatility divided by predicted volatility: 1 is right, above 1 the risk was underestimated.

| Stocks | Volatility: realised / predicted | Sessions beyond the 95% VaR (5% expected) | Verdict |
|---:|---|---|---|
| 5 | 1.00 [0.87 ; 1.14] | 4.7% [2.6 ; 7.2] | No bias shown |
| 10 | 1.00 [0.85 ; 1.16] | 4.6% [2.3 ; 7.2] | No bias shown |
| 20 | 1.00 [0.84 ; 1.18] | 4.4% [2.0 ; 7.4] | No bias shown |

This average hides two situations (20 stocks):

- **Quiet months, the most frequent**: the page overestimates. The median ratio is 0.81, and it is above 1 in 9 windows of 36 only.
- **Shocks**: the page follows with a delay. Realised volatility was 2.2 times the predicted one in the window of 6 August 2015, 2.0 times in that of 5 January 2018 and 1.6 times in that of 6 January 2016.

The figures of the page describe the past year. The stress tests of the same page are there for the rest.

## Would another formula be better?

Difference of QLIKE loss with the page: negative is better.

| Formula | 5 stocks | 10 stocks | 20 stocks |
|---|---|---|---|
| Exponential weights, λ = 0.97 | 0.002 [−0.044 ; 0.044] | −0.010 [−0.073 ; 0.052] | −0.010 [−0.085 ; 0.066] |
| Exponential weights, λ = 0.94 | 0.046 [−0.017 ; 0.108] | 0.034 [−0.049 ; 0.116] | 0.038 [−0.064 ; 0.134] |
| Ledoit-Wolf covariance, 500 sessions | 0.047 [−0.022 ; 0.111] | 0.061 [−0.031 ; 0.145] | 0.068 [−0.050 ; 0.175] |

No difference is demonstrated. **The formula of the page does not change.** With λ = 0.94 the risk is underestimated at the three sizes (ratio 1.11 to 1.13).

## The calmest weights

The panel "Who carries the risk" gives the volatility that the calmest weights would have, at equal exposure. These weights are chosen on the same data that measure them, which flatters them.

| Stocks | Volatility promised | Volatility delivered | Difference |
|---:|---|---|---|
| 10 | −9.1% | −7.1% [−8.5 ; −5.8] | 2.0 points [0.5 ; 3.4] |
| 20 | −18.0% | −12.0% [−15.2 ; −9.1] | 6.0 points [2.3 ; 9.4] |

The reduction is real, but smaller than announced. The text of the page now says so. With 5 stocks the limit per stock imposes equal weights: there is nothing to choose.

This comparison was added after the first results were read. It is therefore a finding to confirm on other data, not a planned test.

## Second computation

The main figures were computed again with a separate program (Python, NumPy, SLSQP solver of SciPy, other random portfolios), which shares no code with AEGIS:

| Stocks | Volatility ratio | VaR exceeded | Reduction promised | Reduction delivered |
|---:|---:|---:|---:|---:|
| 10 | 0.99 (here 1.00) | 4.4% (4.6%) | 8.6% (9.1%) | 6.7% (7.1%) |
| 20 | 1.00 (1.00) | 4.5% (4.4%) | 18.1% (18.0%) | 11.5% (12.0%) |

## Limits

- One market and one five-year period, mostly rising. Neither 2008 nor 2020 is in it.
- Only stocks still in the index at the end of the period: the survivors, whose risk is probably lower (TD-004).
- Random portfolios. A portfolio concentrated on one sector may behave differently.
- 36 windows: the intervals are about 15% wide on each side. A smaller bias would not be seen.
