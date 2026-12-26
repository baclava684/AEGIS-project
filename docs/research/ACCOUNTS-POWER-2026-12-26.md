# Could a study tell whether the accounts of companies help? (26 December 2026)

**Short answer: not with the reports that exist.** The module that reads the accounts of companies weighs a quarter of a decision and has never been tested out of sample. The next action on the list was to read some
1,500 annual reports, 30 GB, and test it. Before asking a public service for them, what such a study could see was measured. It could not see an effect of the usual size.

## What was measured

`node scripts/benchmark-accounts-power.js --db data/aegis.db`. The tagged reports of French companies begin in 2021, most of them in spring 2022: 18 periods of 63 sessions, not overlapping, from June 2022
to November 2026, on the 300 most traded stocks of Paris.

Made-up scores with the shape of the real ones (known in spring, kept for a year, partly alike among similar companies) are ranked against the real changes of price. What they seem to say is chance. A real score
has to beat how much that chance varies, plus the swings of what accounts resemble: prices that have risen, prices that move little.

| How much the score resembles each of these two styles | Seen four times in five from | Years needed for 0.03 | For 0.02 |
|---|---|---|---|
| Not at all | 0.038 | 7 | 16 |
| 0.2 | 0.041 | 9 | 19 |
| 0.3 | 0.045 | 10 | 23 |
| 0.4 | 0.049 | 12 | 28 |

The unit is the rank correlation between the score and the change of price that follows (information coefficient). There are four and a half years.

**What size is usual?** Over thirty years of American stocks, the signals drawn from accounts had an average between 0.009 and 0.033: book value, cash flow, earnings or sales compared with the price
([Zhang, Guo and Cao, 2020, table 5](https://arxiv.org/abs/2010.08601)). All of them are below the smallest effect that the study could see.

## Consequence

- The study is not run. It would most likely answer "not shown", which would say nothing of the accounts, for 30 GB asked of a public service.
- **The weight of the accounts stays a choice, not a result**, and is written down as such (TD-021 in [Current state](../STATUS.md)).
- What would make it possible: more companies (the whole of Europe), or the half-year reports, which would add dates of publication but no independent period of prices. Or time: from 2029
  for an effect of 0.03 in the best case.

## Limits of this measure

- The scores are made up. Real ones may be more alike among companies, which makes an effect harder to see, not easier.
- The stocks are those most traded today: the choice is made with hindsight. It changes the averages of the two styles (0.084 and 0.161 here, not to be taken as results), less their swings, which are what is used.
- "Four times in five" uses the usual rule of 2.8 standard errors, which supposes that the periods do not depend on one another.
