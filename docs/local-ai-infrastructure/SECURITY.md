# Security of the local AI

| Risk | Protection |
|---|---|
| Texts leave the computer | Address checked before any request, redirections refused, online models of Ollama refused (`src/ai/endpoint.js`, `src/ai/providers/ollama.js`) |
| A document gives orders to the model | No tool, a fixed form of answer, documents apart from the instructions with a marker that changes each time |
| An invented source or figure | Each statement is checked against the documents it cites, and removed otherwise (`src/ai/grounding.js`) |
| Advice to buy or sell | Forbidden in the instructions; the common wordings are removed |
| A generated text is taken for a fact | Marked in the note, in the API (`origin.generated`) and in the database. Never indexed, never read by an analysis |
| Private notes shown to the wrong person | A key is always required. Notes and journal need `read:vault`, in the search as in the question sent to the model |
| Secrets in the logs | The journal holds the model, the duration and the number of tokens. Never a text, an address or a key |
| A name of a note leaves the vault | Paths go through the existing storage, which refuses them |

**What remains.** A trap in a document can still make a sentence wrong, with a real source and real figures. The list of advice wordings is short: another wording can pass. With
`LOCAL_AI_ALLOW_PRIVATE_NETWORK=true`, the texts cross your network, in clear with `http`. The index file holds the text of your notes: protect it like the vault.
