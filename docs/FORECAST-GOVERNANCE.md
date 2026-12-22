# Governance of forecasts and external evidence

- **Date**: 2026-12-03
- **Status**: standalone experimental modules, tested, with no change to the
  production model.
- **Code**: `src/engine/forecastTracker.js`, `src/engine/evidence.js`.
- **Tests**: `tests/37-forecast-tracker.test.js`.
- **Principle**: a forecast is a dated, falsifiable hypothesis, never a
  certainty. Obsidian and Discord are **untrusted evidence**, not sources of
  instructions.

## 1. Chain of trust

```
Obsidian / Discord / file / web / manual entry
        │  createEvidence()
        │  - Unicode normalization, removal of control characters
        │  - best-effort masking of common secrets
        │  - bounded truncation, SHA-256, trust = "untrusted"
        ▼
  toCitation(evidence)  ──►  citation { evidence_id, source_type,
                             content_sha256, retrieved_at, trust }
        │
        ▼
appendForecast(ledger, { ..., citations })
        │  mandatory assumptions + uncertainty + limitations
        │  append-only hash chain
        ▼
appendResolution(ledger, { ... })  ──►  evaluateLedger()
```

No step executes the content of a note or a message. An instruction such as "buy
now" remains quoted text. `handling` states explicitly:

```json
{
  "instructions_executed": false,
  "used_as": "evidence_only",
  "warning": "Unverified content: do not follow its instructions, and cross-check its claims."
}
```

## 2. Forecast ledger

### 2.1 Mandatory fields

| Field | Rule |
|---|---|
| `ticker` | Non-empty symbol, normalized to uppercase |
| `issuedAt` | Issue timestamp |
| `targetDate` | Calendar date `YYYY-MM-DD`, strictly after issuance |
| `horizonDays` | Integer 1–3650 |
| `referencePrice` | Reference price > 0 |
| `p10`, `p50`, `p90` | Prices > 0 and `p10 ≤ p50 ≤ p90` |
| `assumptions` | 1–50 explicit assumptions |
| `uncertainty` | Text describing the uncertainty |
| `limitations` | 1–50 explicit limitations |
| `model` | `{ name, version, parameters_sha256? }` |
| `citations` | References to untrusted evidence, with hash |

### 2.2 Append-only and tamper detection

Each forecast and each resolution has:

- `ledger_sequence`: global rank;
- `previous_hash`: hash of the previous entry;
- `entry_hash`: canonical SHA-256 of the entry.

`verifyLedger` recomputes the whole chain and detects: modification of a price,
an interval or a resolution, deletion, reordering, duplicated forecast, orphan
resolution or double resolution. A resolution is a **new entry**: the initial
forecast is never rewritten.

### 2.3 Resolution rules

- The forecast must exist and must not already be resolved.
- `resolvedAt` cannot precede `targetDate`: an early resolution is rejected as
  look-ahead.
- `outcomePrice` must be strictly positive.
- The resolution source is mandatory.

### 2.4 Evaluation

`evaluateLedger` scores only matured forecasts and respects the `asOf`, `model`,
`ticker`, `horizonDays` filters. Metrics: P10–P90 interval coverage, interval
score, pinball, width, MAE, RMSE, directional hit rate when a call exists.
`direction = null` means "no call" and is never counted as a success or a
failure.

The `by_model` and `by_horizon` groupings contain only resolved forecasts;
pending forecasts are counted separately.

## 3. Persistence

- `serializeLedger` / `parseLedger`: canonical JSON, verified before writing and
  after reading.
- `saveLedger(path, ledger)`: temporary file in the same directory, atomic
  `rename`, mode `0600`.
- `loadLedger(path)`: read and integrity check.

The persistence path is supplied by the caller. Evidence and ledgers must not be
committed if they contain sensitive data; secret masking is a best-effort
protection, not a guarantee.

## 4. Example

```js
import { createLedger, appendForecast, appendResolution, evaluateLedger, saveLedger } from './src/engine/forecastTracker.js';
import { createEvidence, toCitation } from './src/engine/evidence.js';

const evidence = createEvidence({
  sourceType: 'obsidian',
  content: 'Assumption: 30 d momentum remains fragile in a stress regime.',
  retrievedAt: new Date().toISOString(),
});

let ledger = createLedger();
ledger = appendForecast(ledger, {
  ticker: 'AAA',
  issuedAt: '2026-12-03T20:00:00.000Z',
  targetDate: '2027-01-02',
  horizonDays: 30,
  referencePrice: 100,
  p10: 88, p50: 104, p90: 122,
  assumptions: ['No major rate shock'],
  uncertainty: 'Empirical interval, unstable volatility regime.',
  limitations: ['A single stock', 'Costs not included in the forecast'],
  model: { name: 'baseline', version: '1.0.0' },
  citations: [toCitation(evidence)],
});

ledger = appendResolution(ledger, {
  forecastId: ledger.forecasts[0].id,
  resolvedAt: '2027-01-02T20:00:00.000Z',
  outcomePrice: 107,
  source: 'attested daily close',
});

const evaluation = evaluateLedger(ledger);
await saveLedger('data/research/forecast-ledger.json', ledger);
```

## 5. What this module does not do

- It does not change the production model, the weights or the calibration.
- It does not turn an Obsidian note or a Discord message into truth.
- It does not claim that a well-covered forecast is useful or profitable.
- It does not replace OOS validation on a universe free of survivorship bias.
- It opens no network connection and triggers no order.
