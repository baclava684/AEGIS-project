# ADR-045 — In the simulated portfolio, a dividend counts once

- **Date**: 2026-12-24
- **Status**: proposed; in force once the pull request that brings it is merged

## Context

The simulated portfolio credited every row of the table of dividends. Three cases gave a wrong amount of cash, and the reconciliation, which adds up the same rows, found
nothing to say:

| Case (50 shares, 2 EUR a share) | Credited before | Now |
|---|---:|---:|
| Same dividend from Yahoo and from Twelve Data, or from an own feed | 200 EUR | 100 EUR |
| Dividend cancelled, or only estimated, in an own feed | 100 EUR | 0 |
| 40 shares, 2 EUR, then a split of 4 for 1 while AEGIS was off | 20 EUR | 80 EUR |

The last one comes from the provider. Checked on a real case: NVIDIA paid 0.04 dollar in March 2024; since the split of 10 for 1 in June, Yahoo gives 0.004.

## Decision

The portfolio follows the rules that the page Dividends already had (`consolidatePayments`):

1. The payments of one source for one day are added together. Several sources that agree count once.
2. **When the sources disagree, nothing is credited**, and the page of the portfolio says so with each amount. It is credited, on the shares held before the ex-dividend
   day, as soon as they agree.
3. Cancelled and estimated dividends are not credited.
4. Once a source has been credited for a day, another one that arrives later adds nothing. A further payment from the same source (an exceptional dividend) does.
5. An amount that Yahoo gave after a split is brought back to the shares of the ex-dividend day.
6. A dividend in another currency is still not credited, since nothing is converted, but the page now says so.

## Alternatives

- **The smallest or the largest amount, or a source that always wins**: a silent choice, which the page Dividends refuses for the same reason.
- **Correcting what was already credited**: no. The past of a simulation is not rewritten; a dividend counted twice before this version stays in the cash.

## Limits

- Amounts of other sources than Yahoo are taken as they are after a split: what they do is not known.
- If a provider corrects the ex-dividend day itself, the payment of the new day is another one.
