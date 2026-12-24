# From the source to the note

| Step | Where | Uses a model |
|---|---|---|
| Collect, validate, normalise, remove duplicates | `src/ingestion/` | No |
| Store | SQLite, `migrations/` | No |
| Index | job `knowledge_index`, `src/knowledge/` | No |
| Decide what deserves a model | `planBriefs` in `src/ai/brief.js` | No |
| Vectors, summaries | job `local_ai_worker`, `src/ai/service.js` | Yes, when the computer is free |
| Check | `src/ai/grounding.js` | No |
| Keep and publish | `ai_outputs`, then the vault | No |

**What deserves a model.** A followed stock, at least 3 documents in 30 days, and something new since the last summary, at most once in 20 hours. Regulated publications come before the press.

**Nothing is done twice.** The index compares fingerprints. A vector is made once per passage and per model. A work item is known by its subject and the fingerprint of its documents.

**A stop loses nothing.** A pass cut short is finished by the next one, and only a complete pass removes documents. A work item given to a process that disappeared comes back after an hour. One that
stops AEGIS each time is set aside after 4 attempts.

**Limits.** 1,000 items waiting, 16 texts per group of vectors, 9 minutes per run. Pauses after a failure: 1, 4 and 16 minutes, with some randomness.
