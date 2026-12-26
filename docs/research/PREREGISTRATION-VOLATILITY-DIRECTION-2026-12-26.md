# Does the volatility of a stock say how often it rises? Written before the computation

Written on 26 December 2026, before any look at the period 2017-2022 with this question. The commit that adds this page holds no result.

- **Origin.** While measuring what a study of company accounts could detect, one figure stood out: on the 300 stocks of Paris most traded today, from June 2022 to November 2026, those whose
  price moved least over the last 120 sessions did better over the next 63 than the others, in rank, in 16 periods of 18. It was seen after the fact and does not count as evidence.
- **Why it could be true.** Two stocks with the same average gain do not rise equally often. The one that moves more owes its average to a few large gains, and ends lower than it started more
  often: its median is lower by about half its variance. The forecasts of AEGIS already place their median that way, but their direction is read against one threshold, and says "down" 94 times
  in 100 ([direction report](DIRECTION-REPORT-2026-12-21.md)): what they know about which stocks rise more often is lost.
- **Hypothesis.** The probability that a stock closes higher 63 sessions later than today falls when its volatility over the last 120 sessions is higher.

## Data

- `quotes_daily`, real closes of the stocks of Paris in the database, demonstration prices excluded. Raw closes: dividends are not counted.
- **Confirmation period**: dates 63 sessions apart, not overlapping, the first one with 120 sessions of history (June 2017), the last window ending before 1 June 2022, where the period already seen
  begins.
- A stock counts at a date when it has at least 100 returns over the last 120 sessions, a median traded value of at least 10,000 euros a day over them, a close on that day and one 63
  sessions later. A window with a move of more than ×2.5 or less than ÷2.5 in one session is left out: it is a corporate action or an error, the rule of production.

## Measures and thresholds

1. **Main one.** At each date, the area under the curve (AUC) of the opposite of the volatility against "closes higher": 0.5 is chance. Mean over the dates; interval at 95 % by drawing blocks of
   two dates, 2,000 times. **The hypothesis holds if the lower bound is above 0.5.**
2. **Is it worth anything?** A probability of rise given before the fact: the stocks of all the earlier dates are cut in five groups of volatility, of equal size; the probability of a group is the
   share of rises in it so far, brought halfway to the general share when it holds fewer than 200 observations. The reference is the general share of rises so far. The first forecast is made after
   four dates. **It is useful if its Brier skill score is at least 1 %, the threshold that AEGIS already asks of its forecasts, with the lower bound of the same interval above 0.**

Horizons of 21 and 126 sessions are computed too, as information: they decide nothing.

## What follows

| Result | Consequence |
|---|---|
| 1 and 2 hold | A decision record proposes to publish a probability of rise. It changes nothing by itself, and the buy and sell calls stay withdrawn |
| 1 only | A known fact, too small to be used. Written down |
| Neither | The lead is closed |

## Limits known beforehand

- Only companies still listed today. Those that failed moved a lot and fell: their absence hides part of the effect, if there is one, rather than making it.
- A higher probability of rise is **not a higher gain**: the few large gains of the stocks that move are what this measure ignores. Nothing here says what to buy.
- Same market, one country, five years, of which 2020.
