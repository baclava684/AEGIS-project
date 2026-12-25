# ADR-053: a forecast asks for a review when there is something to look at

- **Status**: accepted, 25 December 2026. Amends the review flag of [ADR-007](007-api-hardening-sessions-and-admin.md)
- **Scope**: `src/engine/pipeline/persist.js` (`reviewReasons`), page of a company

## Context

A forecast was flagged for a human review as soon as one layer of information was missing. With free sources one always is, mostly the accounts of the company. All the 2,368 forecasts looked at were
flagged: a simulated year of 8 stocks, and two databases filled by the real sources. The page also showed "Degraded" on each of them. A warning that is always on warns of nothing.

## Decision

A forecast is flagged for one of four reasons, and says which one:

| Reason | When |
|---|---|
| `data` | The price is not verified, is more than a week old, or the sources disagree on it; the history is too short or its volatility cannot be measured; demo data, or a source to be checked (`UNRELIABLE_DATA`) |
| `coverage` | Less than half of the weight of the layers is available, the limit below which no decision is given either |
| `confidence` | Below 0.45, as before |
| `discord` | The safeguard on the share of Discord was set off, as before |

The page of a company shows the reasons in words, and the layers that are missing ("Made without: fundamentals, news") in place of "Degraded". The field `degraded` keeps its meaning in the database, in the
API and in the notes.

A source of prices that does not answer is not a reason, when another one gives a verified close: the first version of this decision took it for one, and every forecast was flagged wherever Stooq
is out of reach.

## Why not drop the flag

It leads a person to the forecasts that deserve it, and `POST /api/v1/forecasts/{id}/review` lets them clear it or set it by hand. Only its automatic use was wrong.

## Consequences

- In the simulated year, 52 % of the forecasts keep the flag, for their confidence: none from December to February, 88 % in May.
- Forecasts made before keep their flag, without a reason. The next one of each stock follows the new rule.
- No figure of a forecast changes, nor any decision: the flag was only shown.
