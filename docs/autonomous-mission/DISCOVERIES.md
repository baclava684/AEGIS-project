# Discoveries

| Finding | Evidence | Outcome |
|---|---|---|
| A correlation that cannot be measured was ignored | `marketFacts.js` dropped `null`, `engine.js` skipped the check | PR 83 |
| A pending purchase was not compared for the correlation limit | Two correlated purchases accepted the same day | PR 83 |
| `ARCHITECTURE.md` says five quant modules serve the validation scripts | Only their own tests import them | To correct |
| `ARCHITECTURE.md` says there is no calendar of holidays | `exchangeCalendar.js` covers six markets | To correct |
| Seven different link checkers in the client | `35`, `40`, `45` (two), `55` (two), `70` | To do (TD-A1) |

## Checked and refuted

| Suspicion | Why it is not a problem |
|---|---|
| A news feed could put a `javascript:` link in the market page | `routes/command.js` only returns `http(s)` addresses, and the desktop shell only opens `https`, `http` and `obsidian` |
