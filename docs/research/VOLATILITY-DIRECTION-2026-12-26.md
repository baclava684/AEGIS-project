# Does the volatility of a stock say how often it rises? (26 December 2026)

**Short answer: yes, a little, and not enough to be used.** On a period that had not been looked at, the stocks of Paris that move least rise more often than the others. The probability that can
be drawn from it before the fact is worse than the plain average. The question, the data and the thresholds were [written first](PREREGISTRATION-VOLATILITY-DIRECTION-2026-12-26.md), in a commit of
their own (`1a2a621`).

## Result

`node scripts/experiment-volatility-direction.js --db data/aegis.db --before 2022-06-01`: 526 stocks in the database, about 308 at each date, 20 dates 63 sessions apart from June 2017 to
May 2022.

| Measure | Value | 95 % interval | Threshold | |
|---|---|---|---|---|
| 1. AUC of a low volatility against "closes higher 63 sessions later" | **0.561** | [0.507 ; 0.606] | lower bound above 0.5 | **holds** |
| 2. Brier skill of the probability learnt from earlier dates | **−1.12 %** | [−2.88 ; 0.20] | at least 1 %, lower bound above 0 | **does not hold** |

Above chance on 16 dates of 20. The registered consequence of "1 only": *a known fact, too small to be used. Written down.* Nothing changes in AEGIS.

## Why the second one fails

- **The effect turns round in a crisis.** From March to June 2020 the AUC was 0.295: the stocks that had moved most rose most often in the rebound. It stayed under 0.5 on two of the three next dates.
- **The probability was learnt from the volatility itself**, which rises for every stock at once in a crisis. The five groups then compare months more than stocks: their shares of rises are 48.9, 45.9,
  46.4, 49.2 and 44.7 %, almost flat.

Comparing the stocks of a same day with each other, rather than their volatility with that of other years, is an obvious remedy. **It comes after the result**: it needs its own registration, and dates that nobody
has seen. Those that remain are in the future.

## Announced as information

| Horizon | Dates | AUC | Brier skill |
|---|---|---|---|
| 21 sessions, 2017-2022 | 60 | 0.551 [0.532 ; 0.572] | −0.23 % [−0.90 ; 0.26] |
| 126 sessions, 2017-2022 | 10 | 0.556 [0.476 ; 0.608] | −2.25 % [−3.93 ; −2.06] |
| 63 sessions, June 2022 to November 2026, where the idea was found | 18 | 0.589 [0.563 ; 0.624] | 1.24 % [−0.81 ; 3.07] |

## The calculation was checked first

On 40 made-up markets where calm and lively stocks rise as often, it finds something once: 2.5 % were expected. The same markets show its limit: with 20 dates, an effect that would come from the median alone
(same average gain, median lower by half the variance) is seldom seen. `tests/324-volatility-direction.test.js` keeps both, and checks that a probability never uses what is not over yet.

The 20 values, their mean and the skill were computed again from the raw prices with pandas and SciPy (`mannwhitneyu`): the same to the last digit shown.

## Limits

- Companies still listed today only. Those that failed moved a lot and fell: their absence hides part of the effect.
- **Rising more often is not gaining more.** The large gains of the stocks that move are what this measure ignores, and the strategies built on a low volatility do not beat equal parts in the
  [validation study](AEGIS-VALIDATION-2026-12.md).
- Raw closes, without dividends. One country, five years.
