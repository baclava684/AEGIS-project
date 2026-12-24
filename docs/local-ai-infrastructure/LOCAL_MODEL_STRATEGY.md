# Choosing and replacing the model

## Server

| Server | Fits | Limits | AEGIS |
|---|---|---|---|
| [Ollama](https://github.com/ollama/ollama) | One computer, Windows, macOS or Linux. Installs and updates models by name | Gives 4,096 tokens of context by default under 24 GiB of video memory (AEGIS asks for more). Some models run online (AEGIS refuses them) | `ollama`, advised first |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) | Full control, small footprint | One model per server, context chosen at its start | `openai` |
| [LocalAI](https://github.com/mudler/LocalAI) | Several types of models behind one API, containers | More to install and to follow | `openai` |
| [vLLM](https://github.com/vllm-project/vllm) | Many simultaneous requests on a recent graphics card | Linux; no native Windows. AEGIS sends one request at a time, so its strength is unused | `openai`, not advised here |
| [Transformers](https://github.com/huggingface/transformers) | Python research | A library, not a server | No |

Sources: official documentation read on 2026-12-24. No server was installed or compared by us.

## Model

The size comes from the computer, the quality from your own questions. A published ranking says nothing about French filings.

1. `hardware.largest_model_gb` gives the largest file: `gpu` is comfortable, `cpu` works slowly.
2. Memory needed ≈ size of the file × 1.1 + 0.12 MB per token of context. An estimate: the real use is shown by the server.
3. Take two or three models below that size, ask them the same questions, and keep the one that is wrong least often. A smaller model that answers "I do not know" is better than a larger one that invents.
4. An embedding model is separate, and small. Read on its page whether it expects a prefix (`LOCAL_AI_EMBED_QUERY_PREFIX`, `LOCAL_AI_EMBED_DOCUMENT_PREFIX`).

The computer where this was written (4 threads, 15 GB, no graphics card) is a temporary server. It is not yours, so no model is recommended here.

## Interface

A connector has four members: `kind`, `listModels`, `chat` and `embed` (`src/ai/providers/`). The runtime adds everything else: local address, one request at a time, a person before the background,
timeout, breaker, form of the answer, journal. `ai_models` keeps every version seen, so an old text can always be linked to the model that wrote it.
