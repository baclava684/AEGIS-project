# ADR-047 — A model on this computer, and an index to find the documents again

- **Date**: 2026-12-24
- **Status**: accepted. Off by default. Completes [ADR-001](001-storage-sqlite-and-vault-split.md) and [ADR-012](012-forecast-ledger-untrusted-evidence.md)

## Context

AEGIS already collects, schedules, stores and writes notes. It could not find a document again by its content, and its only use of language models (`src/engine/llm.js`) sends texts to online
services. A model on the computer is planned. It must be replaceable, it will sometimes be absent, and it will sometimes be wrong.

## Decision

1. **One interface, two connectors.** `src/ai/runtime.js` is the only door. Ollama is used through its own API, because the compatible one cannot set the context and Ollama defaults to 4,096 tokens
   under 24 GiB of video memory. Everything else (llama.cpp, LocalAI, vLLM, LM Studio) goes through the OpenAI-compatible API. No model name in the code.
2. **Local is checked, not assumed.** The address must be this computer, or a private network on request. Redirections are refused, and so are the models of Ollama that run on its servers.
3. **The index is a separate, rebuildable file** (`knowledge-index.sqlite`), with the full-text search of SQLite and exact vectors. It is not backed up, and a damaged file is replaced.
4. **Work that can wait is a table** (`work_items`): priorities, retries, set aside after too many failures, resumed after a stop.
5. **A generated text is checked, marked and kept apart.** Each statement cites a document. An unknown source, a figure absent from the source, or advice removes it. The text never enters the
   index, a forecast, a decision or the risk engine.

## Rejected

| Option | Why |
|---|---|
| Qdrant, Chroma, LanceDB, FAISS | A second service or a native dependency. Exact search takes about 0.2 s on 30,000 passages. To be reviewed above 100,000 |
| The index in the main database | Virtual tables cannot carry the write fence of the jobs, and an earlier version of AEGIS could no longer open the database after a rollback |
| Transformers, or a model inside the process of AEGIS | Python or native code, and a crash of the model would stop the collection |
| Plugging the local model into the seven layers of the forecast | A forecast would no longer be reproducible, and no gain has been measured (see [LLM router](../LLM-ROUTER.md)) |
| Letting the model call tools | It reads texts written by strangers. Without a tool, a trap in a text can at worst produce a wrong sentence |
| Kafka, Celery, Redis | See [ADR-045](045-background-service.md) |
| Polars, DuckDB, Parquet, Arrow | No measured need: see `DEPENDENCIES.md`. The volume fits in SQLite |
| Prometheus, Grafana, OpenTelemetry | One computer, one process. `/health` and the administration API already give the values; an exporter can read them |

## Consequences

- No new dependency. Turned off, no file, no job and no request.
- The checks catch inventions, not misreadings: a statement can cite the right document and say it wrong.
- The search by meaning always returns the nearest passages, even when none is relevant.
- Invariant 12 of `AGENTS.md`.
