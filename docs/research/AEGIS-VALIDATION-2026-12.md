# AEGIS validation study — December 2026

First part: version `aegis-study-1.0.0`, whose figures remain identical in version 2.0.0. Replay engine: `src/engine/simulation/`.

> Added on 2026-12-23: the Sharpe ratios of this report use the formula of that time, (annual return − rate) / volatility. AEGIS now uses the arithmetic
> mean, which gives values about 0.1 higher without any strategy being better. No verdict depends on it: see [ADR-027](../adr/027-one-definition-of-sharpe-and-sortino.md).

## Protocol

- 40 liquid stocks, 2,561 trading sessions from 2016-12-19 to 2026-12-18. The first 504 are used for warm-up.
- Test from 2018-12-14 to 2026-12-16, in 5 successive periods. Decision at the close, execution at the next session.
- Fees 0.10%, slippage 0.08%, at most 5% of the day's volume. Risk-free rate 2.452%.
- Benchmark: the same stocks in equal weights, rebalanced monthly.
- Gap to the benchmark by block bootstrap with 20-session blocks. Four strategies tested, hence a 98.75% interval.
- Bar to pass: lower bound of the gap above 0, 60% of periods won, drawdown at most 1.1 times that of the benchmark.

## Results (simulated)

| Strategy | Annual return | Volatility | Sharpe | Worst drawdown | Annual gap [98.75%] | Verdict |
|---|---:|---:|---:|---:|---|---|
| Equal-weight benchmark | 7.41% | 19.7% | 0.25 | −41.6% | — | — |
| Inverse volatility | 7.39% | 18.2% | 0.27 | −40.1% | −0.31 [−2.71 ; 2.09] | Rejected |
| Momentum 12-1, 10 stocks | 3.99% | 20.9% | 0.07 | −40.0% | −2.94 [−11.35 ; 5.27] | Rejected |
| Absolute momentum, 10 stocks | 4.24% | 21.1% | 0.08 | −40.0% | −2.66 [−11.71 ; 6.05] | Rejected |
| Regime filter | 3.45% | 13.8% | 0.07 | −21.9% | −4.70 [−17.83 ; 9.32] | Rejected |

Market regime, 107 months, persistence 0.61:

- **Trend**: 21-session gap between bullish and bearish −1.28 point [−4.95 ; 2.31]. Not predictive, rejected.
- **Volatility**: gap between high state and low state +10.6 points [5.55 ; 16.72]. Predictive, validated.

P10–P90 forecast: Brier gain of 0.0022 against 0.01 required. Rejected as a signal; its ranges remain published.

## Limits

- **Survivorship bias**: only stocks still listed are in the database. Absolute returns are overestimated.
- The universe is chosen among current stocks; there is no local historical composition.
- Dividends excluded everywhere. Stocks with a broken series are set aside (list in `data.excluded`).
- Execution on daily bars: no order book and no intraday impact.
- A wide interval means "not demonstrated", not "demonstrated to be zero".

## Study 2.0.0 — methods taken from open source projects (2026-12-22)

Same protocol, same data and same benchmark as above (7.41% per year, volatility 19.7%, Sharpe 0.25, worst drawdown −41.6%).
Six methods added, for ten comparisons: intervals are at 99.5%. Parameters taken from the original projects or set
before the computation (`src/engine/research/ossStrategies.js`). Duration: about 40 s.

The protection methods are judged on losses from a peak (CDaR 95%), against the benchmark **scaled to the same
average exposure**: holding cash is therefore not enough to pass.

| Method | Annual return | Volatility | Sharpe | Worst drawdown | Bar metric (points) | Verdict |
|---|---:|---:|---:|---:|---|---|
| Linear model on Alpha158, TopkDropout (Qlib) | 5.76% | 20.3% | 0.16 | −34.2% | return gap −1.4 [−8.7 ; 6.0] | Rejected |
| Turbulence exit (FinRL) | 1.55% | 16.7% | −0.05 | −32.3% | CDaR gap 3.0 [−25.6 ; 50.6] | Rejected |
| 15% target volatility | 3.91% | 14.2% | 0.10 | −25.5% | CDaR gap −2.6 [−23.5 ; 20.2] | Rejected |
| Minimum variance (PyPortfolioOpt) | 6.27% | 13.9% | 0.28 | −34.2% | CDaR gap −3.5 [−49.2 ; 10.8] | Rejected |
| Hierarchical risk parity | 1.77% | 14.9% | −0.05 | −37.0% | CDaR gap 2.9 [−40.9 ; 44.6] | Rejected |
| Minimum CDaR (Riskfolio-Lib) | 6.57% | 14.8% | 0.28 | −32.3% | CDaR gap −6.9 [−52.9 ; 10.5] | Rejected |

**No method is validated.** Qlib's learned model does not beat the benchmark. The FinRL exit costs more than it
protects: it keeps selling and buying back.

### Confirmation test

Minimum variance and minimum CDaR showed lower volatility. The hypothesis was written before the computation
(`PREENREGISTREMENT-CONFIRMATION-2026-12-22.md`), then tested on 80 stocks never used before.

| Universe | Method | Volatility | Benchmark at same exposure | Gap [98.75%] | Sharpe gain |
|---|---|---:|---:|---|---:|
| Ranks 41–80 | Minimum variance | 14.7% | 18.7% | [−5.5 ; −2.7] | −0.02 |
| Ranks 41–80 | Minimum CDaR | 14.8% | 18.6% | [−5.1 ; −2.7] | −0.07 |
| Ranks 81–120 | Minimum variance | 14.4% | 16.9% | [−3.3 ; −1.5] | −0.16 |
| Ranks 81–120 | Minimum CDaR | 15.3% | 16.2% | [−2.1 ; +0.3] | −0.01 |

- **Confirmed**: minimum variance reduces volatility, on both new universes.
- **Not confirmed**: return per unit of risk is slightly lower everywhere. The full criterion fails, so the
  method remains rejected and cannot be enabled.
- **Retained use**: the Risk page shows each position's share of risk and the calmest weights, as a reference point.

Reproduce: `npm run research:validate -- --confirm`.
