# Finding documents again

| Step | Choice |
|---|---|
| Documents | News, regulated publications, weekly reports, journal, notes. Demo data and generated texts are left out |
| Passages | By title, paragraph, then sentence: about 900 characters, 1,400 at most |
| Words | SQLite FTS5, without accents, plurals included. The title counts four times |
| Meaning | Vectors of the local model, compared one by one. Only vectors of the same model and version |
| Merge | By rank (reciprocal rank fusion), 2 passages per document at most |
| Filters | Stock, kind, dates; private documents need `read:vault` |

A regulated publication is known by its **title only**: AEGIS does not collect its content, and the passage says so.

## Measured

On 30,000 passages with vectors of 768 numbers, on a server with 4 threads, medians of 9: words 4 ms, meaning 213 ms, meaning for one stock 4 ms. Writing: 0.4 ms per document. File: 170 MB.
The search by meaning blocks the process while it compares. Above 100,000 passages, review the choice of [ADR-047](../adr/047-local-ai-and-knowledge-index.md).

These are synthetic texts: they measure the speed. The relevance is **not measured**: it needs real questions with known answers ([roadmap](../ROADMAP.md)).

## Use

- `GET /api/v1/knowledge/search?q=…&ticker=AIR.PA&from=2026-12-01`
- `POST /api/v1/knowledge/ask` with `{ "question": "…" }`: statements with their sources, or `answered: false`
- `search_knowledge` through MCP
- `POST /api/v1/admin/knowledge/rebuild` empties the index; the job `knowledge_index` fills it again
