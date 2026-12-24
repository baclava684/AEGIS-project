# Sharing the computer

| Rule | Setting |
|---|---|
| One request to the model at a time; 8 at most wait, then the answer is "busy" | — |
| A person who asks goes before the background work | — |
| The background work stops while the processor is used above a limit | `LOCAL_AI_MAX_CPU_PERCENT` (70) |
| … or while the free memory is below a limit | `LOCAL_AI_MIN_FREE_MEMORY_MB` (1024) |
| A request that lasts too long is dropped | `LOCAL_AI_TIMEOUT_SECONDS` (180) |
| After 3 failures of the server in a row, a pause of one minute | — |
| The service has a lower priority than your programs | `src/operations/serviceFiles.js` |

The load is read before each step, when the model is not working: it is yours, not that of AEGIS. A request already started is not interrupted.

**Not covered**: the memory taken by the model belongs to its server (Ollama frees it after 5 minutes without a request). The load of the graphics card is not read, and only NVIDIA and Apple are recognised.
On macOS the free memory is not used: the system reports it too low. A computer that is always busy never gets its summaries: the queue shows it.
