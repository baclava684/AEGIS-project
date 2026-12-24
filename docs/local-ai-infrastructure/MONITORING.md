# Watching the system

| Where | What |
|---|---|
| Operations → Local AI and knowledge | State of the model, work waiting and set aside, size of the index, computer, measured speed |
| `GET /api/v1/admin/local-ai` | The same, with the latency (median and 95%), the errors per task over 7 days, and the last measured load |
| `GET /health` | `local_ai.state` and `knowledge.state`, public, without address or model name |
| Administration → Jobs | `knowledge_index` and `local_ai_worker`: last run, duration, reason of a stop |
| [Provider registry](../PROVIDER-REGISTRY.md) | Sources, quotas, freshness |

**A model that is absent does not make AEGIS "degraded"**: nothing depends on it. Work set aside after its failures does, for the run where it happens.

| State | Meaning |
|---|---|
| `disabled` | Turned off |
| `misconfigured` | Address or provider refused: the reason is on the page |
| `unreachable` | The server does not answer: is it started? |
| `model_missing` | The server answers, without the models chosen |
| `failing` | Three failures in a row: a pause of one minute |
| `ready` | At least one of the two models can be used |
