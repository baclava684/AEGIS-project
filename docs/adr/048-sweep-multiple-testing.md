# ADR-048 — In the sweep of configurations, "beats buy-and-hold" is judged against chance over all the trials

- **Date**: 2026-12-25
- **Status**: accepted, merged from the account of the owner on 2026-12-24 (PR 180)

## Context

The sweep of the page Strategies compares 12 configurations (rebalancing × cost) with two simple rules, and says "Beats buy-and-hold (distinguishable)", "after multiple-testing
correction". The correction was the deflated Sharpe ratio of the best configuration. That ratio answers another question: is its Sharpe above **zero**? In a market that rises, every
configuration passes, the ones that are no better than buying and holding included. In a flat market, none does, even a better one.

Measured on random walks of three years where the four stocks behave alike (120 simulations for each line). The last line is an exact case, where no configuration is better (400):

| Wrongly "beats buy-and-hold" | No correction | Before | Now |
|---|---:|---:|---:|
| Market with a Sharpe of 2.5 | 17.5 % | 11.7 % (180 other simulations) | 7.5 % |
| Flat market | 16.7 % | 0 % (180 other simulations) | 6.7 % |
| No configuration better, by construction | 9.8 % | — | 3.5 % |

The announced level is 2.5 %. The first two lines stay above it because rebalancing has a small real advantage there: it keeps the four stocks at equal weights.

## Decision

Each gap is compared with the largest gap that chance gives over all the configurations, in the same draws (White 2000; Romano and Wolf 2005, with gaps in units of their own spread).
A configuration beats a rule when this probability is 2.5 % or less. The page shows it for both rules. The deflated Sharpe and the probability of overfitting stay as information, and the
page says what they mean.

## Alternatives

- **Bonferroni** (dividing the level by 12): too severe, since the configurations are almost the same series.
- **Keeping the deflated Sharpe as a second condition**: it would still refuse a real advantage in a flat market.

## Limits

- The block bootstrap is approximate with three years of data: 3.5 % instead of 2.5 % in the exact case.
- The label of each line of the table ("distinguishable") is about this line alone, without correction, as its interval shows.
