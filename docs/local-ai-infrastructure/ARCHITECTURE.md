# Local AI infrastructure

What was already there, what was added, and what is not proven. Decisions: [ADR-045](../adr/045-background-service.md) and [ADR-047](../adr/047-local-ai-and-knowledge-index.md).

```
 authorized sources ─► collectors ─► validation, deduplication ─► SQLite (truth) ─► forecasts, decisions, risk, simulation
                       (quotas, breakers)                            │  │                        ▲
                                                                     │  └─► Obsidian notes       ╳  nothing generated goes there
                                                                     ▼          │                │
                                       knowledge-index.sqlite ◄─────────────────┘                │
                                          │         ▲                                            │
                                          ▼         │ vectors                                    │
                       search, API, MCP ◄─┴─► local AI runtime ─► check of the statements ─► ai_outputs + generated note
                                                    │
                                          Ollama · llama.cpp · LocalAI · vLLM   (absent: everything else goes on)
```

## Audit of 2026-12-24

| Need | Before | Now |
|---|---|---|
| Collection by free sources, quotas, cache, breakers | Present | Reused as it is: [connectors](API_CONNECTORS.md) |
| Scheduler, leases, retries, recovery, missed jobs | Present | Reused; accepts optional jobs |
| Server separate from the window | Present | A real service: [background services](BACKGROUND_SERVICES.md) |
| Obsidian: stable names, conflicts, atomic writes, backups | Present | Reused: [Obsidian](OBSIDIAN_INTEGRATION.md) |
| Language models | Online services only, off | Interface for a local model: [model](LOCAL_MODEL_STRATEGY.md) |
| Find a document by its content | Missing | Index and search: [retrieval](KNOWLEDGE_RETRIEVAL.md) |
| Durable queue for slow work | One for the SEC, one for the notes | A general one: [pipeline](DATA_PIPELINE.md) |
| Limits on the load of the computer | Missing | [Resources](RESOURCE_MANAGEMENT.md) |

## State of each part

| Part | State |
|---|---|
| Interface, two connectors, queue, index, search by words, grounded answers, generated note | Implemented, and tested with a **simulated** model server |
| Search by meaning | Implemented. Tested with simulated vectors: its real quality is **not measured** |
| Classification, extraction of fields | Prepared: tested functions that no job uses yet |
| A real model, on real hardware | **Not validated**: none was installed, on purpose |
| Tools for the model, reading of the filings, re-ranking | Not started: [roadmap](../ROADMAP.md) |
