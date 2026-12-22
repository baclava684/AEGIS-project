# Confirmation test — hypothesis and criterion written before the computation

Written on 2026-12-22, after study 2.0.0 (liquidity ranks 1 to 40) and **before** any reading of ranks 41 to 120.

- **Origin**: in study 2.0.0, the six methods taken from the projects studied are rejected. `min_volatility` and `min_cdar`
  show lower volatility there. This observation was made after the fact: it does not count as evidence.
- **Hypothesis**: at equal average exposure, they reduce the volatility of the equal-weight basket, without lower return
  per unit of risk. No hypothesis of higher return or of smaller drawdown.
- **Data**: two universes disjoint from the study and from each other, ranks 41–80 and 81–120. Same period, same fees,
  same parameters, no tuning.
- **Criterion**, to be met on **each** of the two universes:
  1. upper bound of the annual volatility gap < 0, at 98.75% (two methods × two universes), 20-session blocks;
  2. Sharpe ratio at least equal to that of the benchmark;
  3. smaller maximum drawdown, at equal exposure, in at least 60% of periods.
- **Known limit**: same period as the original study, hence the same crises. This is not a test on the future.
