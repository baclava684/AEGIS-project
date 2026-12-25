# ADR-049 — The verdict on the bands counts what the forecasts really say, not how many there are

- **Date**: 2026-12-25
- **Status**: accepted, merged from the account of the owner on 2026-12-24 (PR 182)

## Context

The Registry says whether the P10–P90 band holds 80 % of the results: "Calibrated", "Too narrow" or "Too wide". Its interval counted every forecast as independent. They are not: the
stocks of a same day move together, and maturities that overlap share part of their future. The page Forecasts gave an "effective size", but it only allowed for the maturities.

Measured on bands that are exactly right, with 48 stocks, one forecast a month for three months ahead, over eight years (800 simulations for each line):

| Correlation between stocks | Wrong verdict before | Now | Effective size before | Now (median) | True |
|---|---:|---:|---:|---:|---:|
| 0.3 | 46 % (300 simulations) | 8.7 % | 1536 | 755 | 566 |
| 0 | 13 % (1000 simulations) | 4.5 % | 1536 | 3069 | 2636 |

About 5 % is expected.

## Decision

- The variance is measured on the days of issue. Two days count together, the less so the further apart they are, up to twice the horizon (Bartlett kernel, Newey and West 1987).
- The interval is Wilson's, with the size that gives this variance, and Student's quantile for the number of independent periods.
- Forecasts issued over less than four times the horizon give no interval, and the verdict is "Too early to tell".
- The same holds for the rate of right directions, and for the effective size of the page Forecasts.

## Alternatives, measured on the same cases

- **A kernel or blocks of one horizon**: 7 to 12 % of wrong verdicts in most cases.
- **Blocks of twice the horizon**: close to the kernel, a little worse with few periods.
- **Bootstrap by dates**: same idea, slower, and random.

## Consequences and limits

- A real installation of 527 stocks keeps its verdict, "Too wide", with a wider interval: 83.8 to 89.4 % instead of 86.5 to 87.1 %.
- Forecasts for three months need a year of issues before their verdict. One was shown before, but it was wrong almost one time in two.
- With eight years of data, the verdict is still wrong a little more often than announced: 9 % instead of 5 %.
