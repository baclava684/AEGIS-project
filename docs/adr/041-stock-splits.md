# ADR-041 — Stock splits: prices, simulated portfolio and forecasts change together

- **Date**: 2026-12-24
- **Status**: accepted, in force since 2026-12-24 (PR 120)

## Context

After a split, the provider divides all the past prices of the stock. Checked on a real case: for Nvidia (10 for 1 on 10 June 2024), Yahoo now gives 120.89 for
7 June, a day that closed near 1,209.

AEGIS read the last month again each day and kept the older prices. Simulated through the real code, for a split of 4 for 1 on a position of 10 shares:

| | Before | After this decision |
|---|---|---|
| Portfolio on the day of the split | 99,806 → 97,236 EUR (false loss) | 99,806 → 99,832 EUR |
| Stored prices | a false fall of 75 %, one month before the split | no false fall |
| Band of the next forecasts | −64 % to +83 % | −10 % to +9 % |
| Forecasts made before the split | compared with a price four times too small | compared in their own shares |

A protection existed (`history_revised`): it suspends the simulation when the price of a purchase no longer matches the history. It could only see a split within a
month of the purchase, and offered no way out but a new portfolio.

## Decision

1. **Recognise.** The three oldest days in common between the answer and the stored prices decide: if they all moved by the same factor, the past was changed.
   The whole history is then read again. AEGIS never computes a price itself.
2. **Confirm.** A split is recorded (`stock_splits`) only when the provider announces it **and** its ratio explains the measured factor, within 1 %. Otherwise only the
   prices change, and the existing protection stops the simulation.
3. **Apply, in the same transaction as the prices.** Shares multiplied; fraction of a share paid in cash; amount paid unchanged; waiting orders cancelled, because their
   quantity and price no longer mean anything. That holds for every order still waiting when the split is applied, those of the day of the split included: until then,
   the position and the prices on screen were in the old shares.
4. **Make the price alerts follow.** "Below 300" on a stock that is now worth 90 would never ring again, without a word. The level is divided by the ratio; the page shows
   the level that the user had typed. (Added after the first version, which said by mistake that a split could trigger these alerts: they are evaluated the next morning, on
   prices that are already divided.)
5. **Never rewrite what was recorded.** Fills and published forecasts keep their figures. Positions are proved from the fills and the splits (`paper_splits`). The price that
   judges a forecast is brought back to the shares of its day. Precision of 25 December 2026: a
   forecast made after the split was recorded needs no conversion, one made before the day on which it takes effect
   always does. Between the two, its reference price tells whether it started from a live price, already in the new
   shares. The judgement of the forecasts, the alert of an exit from the band and the decision center share this rule.
6. **Remember the splits that came before the stock was followed** (added on 25 December 2026). The first history already contains them, but the
   accounts published before them do not: for NVIDIA followed in August 2024, 11.93 dollars for one share of February, against a price divided by ten in June. They
   are recorded with a source that starts with `earlier:`, serve only for the amounts per share of the accounts, and touch nothing else.

## Rejected

- **Multiplying the stored prices**: a wrong ratio would damage the whole history, and nobody would see it (principle of HISTORY-QUALITY.md: detect, never rewrite).
- **Dividing the figures of open forecasts**: a published forecast would no longer be the one that was published.
- **Applying on the date of the split**: on that evening the prices may not be known yet, and the portfolio would be wrong in between.

## Limits

- On the day of the split, between the opening and the collection of 18:45, the figures on screen mix old shares and new prices.
- Prices older than ten years are not read again.
- A split that took place before this version, and more than a month ago, is not corrected.
- Spin-offs and other operations are not treated: the protection stops the simulation, as before.
