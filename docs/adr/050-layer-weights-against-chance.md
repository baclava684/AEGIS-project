# ADR-050 — A layer gains weight when it does better than chance, and each result counts once

- **Date**: 2026-12-25
- **Status**: accepted, merged from the account of the owner on 2026-12-25 (PR 183)

## Context

Each Monday, the weights of the seven layers move a little with their results. Three faults came out of an audit:

1. A layer was compared with the share of stocks that rose. In a market that falls, a layer that always says "down" was rewarded, and so was a coin flip. In a market that rises, "always up"
   was not.
2. The same results were applied again each Monday, so the weights kept moving without anything new.
3. The bounds of 0.05 and 0.35 were applied before the normalization, which could push a weight above them.

Measured with 200 resolved forecasts and seven layers without any skill, all starting at 0.143 (20 simulations):

| Market that rises 30 % of the time | Before | Now |
|---|---:|---:|
| First change of a coin flip | +0.010 | −0.006 |
| First change of "always down" | +0.029 | 0.000 |
| Weight of "always down" after 26 Mondays, nothing new | 0.31 | 0.149 |

In a market that rises 70 % of the time, "always up" reached 0.38, above its bound; it is now at 0.149.

## Decision

- A layer is compared with what chance gives to a layer that says "up" as often as it does (Pesaran and Timmermann 1992). One that always says the same thing has no skill, whatever the
  market.
- The change is multiplied by the share of the results that are newer than the last recalibration. Without any new result, nothing moves.
- The normalization keeps each weight within its bounds.
- Weights that the earlier rule moved start again from their default, then all the results are applied once with the new rule.

## Alternatives

- **Balanced accuracy**: not defined for a layer that always says the same thing.
- **Only the new results, without the earlier ones**: a week brings a few forecasts of the same day, which say little; the weights would follow noise.

## Limits

- The Brier score still counts for a small part. A layer that is sure of itself and wrong loses a little, so that a constant layer gains 0.006 on the others, once.
- The results of a same week go together (ADR-049). The bound of ±0.03 stays the main protection.
