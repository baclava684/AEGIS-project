# ADR-043 — The macro layer of the forecasts reads the latest figure of each indicator

- **Date**: 2026-12-24
- **Status**: accepted, in force since 2026-12-24 (PR 136): it changes the result of every forecast

## Context

Each collection adds one row to `macro_signals` per indicator and per period, every working day for interest rates. No row is ever removed. The macro layer, one of the
seven of a forecast (15 % by default), averaged **all** the rows: their direction, their severity and their age, on which the decay of the layer depends.

The longer AEGIS is used, the more this average describes the past. Measured on the data of a real installation, by repeating the same economic situation every day:

| Days of use | Rows averaged for Airbus | Average age | Decay | Contribution of the layer |
|---:|---:|---:|---:|---:|
| 0 | 21 | 0 days | 1.00 | +0.0044 |
| 30 | 216 | 16 days | 0.83 | -0.0003 |
| 90 | 606 | 47 days | 0.58 | -0.0004 |
| 180 | 1,191 | 94 days | 0.34 | -0.0002 |
| 365 | 2,391 | 191 days | 0.11 | -0.0001 |

Nothing had changed in the economy. After a year, the layer had almost disappeared, with figures of the day in the database.

## Decision

The layer reads the latest observation of each series, with the selection that the Market page, the calendar and the weekly report already share (`latestMacros` in
`src/engine/macroSnapshot.js`). Its formula does not change. An old period recorded late does not replace a recent one, a series whose label changed counts once, the
projections of the IMF are not observations, and nothing recorded after the moment of the analysis is read.

With the same data the contribution is now -0.0052 for Airbus, whatever the number of days.

## Consequences

- Forecasts change from the first day. On the eight stocks followed by default, the central forecast at three months moves by 0.2 to 0.3 percentage points. The sign of the
  contribution changes too: five months of inflation figures no longer count as five signals.
- Forecasts already made are not touched.
- An indicator that is no longer published keeps its last figure, which ages: the decay then does what it is meant for.
- This does not say that the macro layer improves the forecasts. That can only be measured on resolved ones; until now, its weight depended on the age of the installation.

## Rejected

- **Keep every row and weigh it by its age.** A daily rate would still count twenty times more than a monthly figure.
- **Remove old rows.** They are the history shown elsewhere, and data of the user.
