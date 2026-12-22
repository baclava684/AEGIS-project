# AEGIS — initial audit, architecture and roadmap

## 1. Starting state (2026-12-21, 792 tests passed)

| Finding | Detail |
|---|---|
| Works | Real data collection, P10–P90 forecasts, calibration, research, Obsidian vault, roles, backups, MCP |
| Partial | Historical replay without a durable portfolio; descriptive regime; event simulation outside the interface |
| Absent | Command center, neutral decision, risk policy, simulated orders, model registry, stress tests |
| Misplaced | Computations in the HTTP thread; styles mixed into the HTML template; `/health` recomputed provenance on every call |
| Debt | Two visual identities (terminal and presentation), presentation with fictitious prices |
| Reused | Simulated execution engine, purged validation, block statistics, HRP, exchange calendar |
| Scale limit | One SQLite writer, one scheduler. Sufficient for a private instance |

## 2. Architecture

```
Sources → ingestion → SQLite ─┬→ 12 modules → decision (6 conclusions) → display
                              │                     ↑ read-only check
                              ├→ risk ──────────────┘
                              │     ↓ mandatory
                              └→ simulated order → execution at D+1 → accounting → reconciliation
Walk-forward study → model registry → gates (never automatic activation)
```

A decision does not create an order. Every order goes through `src/risk/engine.js`. See ADR-020.

## 3. Roadmap

| Priority | Work | Condition |
|---|---|---|
| 1 | Historical index composition and delisted securities | Licensed source, to be chosen by the owner |
| 2 | Second price source and consensus mode | A provider key |
| 3 | Measurement of resolved decisions (100 required) | Time: the log fills each trading session evening |
| 4 | Fundamentals on the followed securities | The module is unavailable on 8 securities out of 8 in the control database |
| 5 | Dividends in the study benchmark | Complete dividend history |
| 6 | Other signal families (fundamentals, publications) | Point-in-time data; ten price strategies already rejected |

## 4. Security review of the new scope

| Topic | Control | Evidence |
|---|---|---|
| Writes | Scoped key or session with anti-CSRF; 401 and 403 tested on the 10 routes | `tests/126` |
| Separation of rights | Analyst: orders and stop. Administrator: resume, policy, models | `tests/126` |
| Limits | Bounds in the code, versioned policy with author and reason | `tests/123` |
| Inputs | Strict schema, integer quantities, fixed-format identifiers, parameterized SQL | `tests/123`, `tests/126` |
| Concurrency | Transition conditional on the state read, `BEGIN IMMEDIATE`, uniqueness per order and session | `tests/124` |
| External links | Only http and https are rendered | `tests/127` |
| Served files | Closed list of fonts and images | `tests/127` |
| Real market | No brokerage connector; an SQL constraint rejects any mode other than simulation | `tests/124` |

Remaining: database not encrypted on disk, a single node, no external penetration test.
