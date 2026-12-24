# ADR-044 — The band is calibrated on all stocks together, and the median is not shifted

- **Date**: 2026-12-24
- **Status**: accepted, in force since 2026-12-24 (PR 155): it changes the result of every forecast

## Context

Before publishing a forecast, AEGIS corrected it with its past errors: the width of the band, and the position of the median by up to 5 %. It used the replays of the
model on ten years of prices, until a stock had 20 forecasts of its own resolved. From then on, about four months after the installation, it used only those.

A forecast is made every working day for three months ahead. Twenty of them, made on twenty days in a row, share almost the same three months: they count as about one
observation, and the correction treated them as twenty. It learned the last move of the stock and expected it again.

Found by living eight months of 2026 through on real prices: in 570 of 896 wrong forecasts, what had pushed the median the wrong way most was this correction, not a layer
of information.

## Measure

One forecast per session, at each date only what was resolved before. Layers of information are left out: their past is not recorded. The pinball loss judges the three
published prices together (lower is better), and the band should contain 80 % of the outcomes.

| Rule | 48 stocks, 2022–2026 (52,998 forecasts) | 48 other stocks, 2019–2026 (17,573) |
|---|---:|---:|
| **Until now** | 5.565 · band 86.2 % | 6.388 · band 85.6 % |
| Until now, without the shift of the median | 5.467 · 86.6 % | 6.279 · 86.0 % |
| Replays of the stock only | 5.372 · 86.8 % | 5.965 · 86.0 % |
| No correction | 5.287 · 88.1 % | 5.934 · 86.9 % |
| All stocks together, median shifted | 5.234 · 80.2 % | 5.874 · 79.5 % |
| **All stocks together, median not shifted** | **5.188 · 80.6 %** | **5.832 · 80.0 %** |

The rule was chosen on the first sample and confirmed on the second, which has no stock in common with it. There it is better than the rule until now in each of the
eight years. The mean error of the median goes from 15.66 to 15.35 %, and from 17.52 to 17.35 %; "the price will not move" gives 15.62 and 17.51 %.

With only the eight default stocks in the database: 3.719 → 3.557, band 88.9 → 84.8 %.

Are small stocks fair to large ones? With the replays of the 513 stocks of Paris, 6,269 forecasts: band of 83.2 % for the default stocks, 81.9 % for the other large ones,
79.0 % for the small ones, each better than with the large stocks only.

## Decision

- The width comes from the replays of all stocks, with the existing formula and its weighting by volatility. When there are more than 1,500, an even share of 1,500 among
  those of the last four years.
- The median is not shifted. This is consistent with ADR-019: its direction is not validated.
- With fewer than 50 replays, nothing is corrected.
- The confidence keeps its own correction, from the forecasts published by this installation.

## Consequences

- Every forecast changes. On the eight default stocks of a real installation the median moves by 0.4 to 4.2 points, and the band becomes 17 % narrower on average (measured without the layers of information).
- Forecasts already made are not touched. The figures of the replays on the Forecasts page do not change; the gap of the median is shown as measured, not corrected.
- This does not make the median a good forecast. Over these ten years it does hardly better than "the price will not move".
- The same overlap exists in the correction of the confidence. It was not measured here.

## Rejected

- **Count the overlapping forecasts for what they are worth and keep the rest.** A stock would need five years of use for twenty independent results: the same as this
  decision, with one more rule.
- **Separate large and small stocks.** Not better for either group.
