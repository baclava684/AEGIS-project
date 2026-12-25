# ADR-051 — In the simulated portfolio, an order belongs to its session once it has opened, and waiting purchases share the liquidity limit

- **Date**: 2026-12-25
- **Status**: accepted; the owner left the choice to the session that proposed it

## Context

An audit of the simulated portfolio left two rules to choose.

1. **Cancelling.** An order runs at the opening of the next session, but the simulation only reads the prices in the evening, when they are final. Between the two, the prices of the day can be
   seen, and the order could still be cancelled. Whoever keeps the orders that turn out well and cancels the others gets a result that no real account would have.
2. **Liquidity.** A purchase may not exceed a share of what is traded on the stock in a day. The other limits (position, exposure, sector, cash) count the purchases that wait; this one did
   not. One order of 60 shares was refused, and three of 36 went through, though they run in the same session.

## Decision

- An order can be cancelled until the opening of its next session, in the time of the exchange of the stock (9:00 in Paris, 9:30 in New York). After that, the answer is 409,
  `PAPER_SESSION_OPENED`, and the page says so in the place of the button. An order that waits for several sessions can be cancelled again once a session has been processed, until the next opening.
- The limit of liquidity counts the waiting purchases of the same stock that can run in the same session. An order of the day whose session has opened runs in that one, and not with an order
  given during the session, which waits for the next.

## Alternatives

- **Running the orders at the opening with the live price**: no free source gives a sure opening price in time; the simulation would depend on it.
- **Allowing it, with a mark on the order**: the total return would still hold the choice.

## Review

An independent review ran 12,000 comparisons between the session announced and the one that really runs the order, and 200,000 random cases of the risk engine before and after: no gap. It found
four faults, corrected before the merge: a test left behind, orders of the demonstration that could never be cancelled, a code of the API that was announced and not sent, and orders of two
sessions counted together.

## Limits

- A suspension, an emergency stop and the closing of the portfolio still cancel the waiting orders at any time. They are recorded with their reason: they are there to stop, not to choose.
- A change of the risk policy after the opening still applies in the evening: a smaller share of the volume, for example, fills less. It needs an administrator, is recorded, and touches every
  order of the session, not a chosen one.
- A stock that has stopped trading has no session, and the day of the demonstration never moves: these orders can be cancelled at any time.
- For an exchange whose hours AEGIS does not know, the opening of Paris is used.
- Sales have no limit of liquidity, on purpose: the risk must always be able to go down. The share of the volume of each session still bounds what they fill.
