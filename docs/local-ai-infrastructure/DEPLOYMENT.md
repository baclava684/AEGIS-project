# Deployment

## Background service

Needs the source and Node 22.16 or later. Run as your own user, never as administrator.

```bash
npm run service -- print       # shows the file and the commands, changes nothing
npm run service -- install     # installs and starts it
npm run service -- status
npm run service -- uninstall   # the data stays
```

- **Data of the desktop application**: add `--home <folder>`, the folder given by Settings → Application. The window then uses the service.
- **Linux, without an open session**: `loginctl enable-linger`. Log: `journalctl --user -u aegis -f`.
- **Update**: `git pull`, then `npm run service -- install` again. The database is saved before each change of structure.
- **Server or NAS**: the container of the [runbook](../../RUNBOOK.md), with `--restart unless-stopped`.

## Search index and local AI

In `.env`, then restart AEGIS. Every setting is explained in `.env.example`.

```bash
ENABLE_KNOWLEDGE_INDEX=true      # search only, no model needed

ENABLE_LOCAL_AI=true             # model, and index
LOCAL_AI_CHAT_MODEL=<name>       # as shown by `ollama list`
LOCAL_AI_EMBED_MODEL=<name>      # optional: search by meaning
```

1. Read "Largest advised model" in Operations → Local AI and knowledge (or `hardware.largest_model_gb`).
2. Install a local server and a model below that size: [choosing a model](LOCAL_MODEL_STRATEGY.md).
3. Run the job `knowledge_index`, then `local_ai_worker` (Administration → Jobs), or wait for them: every 30 and 10 minutes.
4. The state must say "Ready". Otherwise it says why.

Another server than Ollama: `LOCAL_AI_PROVIDER=openai` and its address in `LOCAL_AI_BASE_URL`. AEGIS in a container with the model on the host: `LOCAL_AI_BASE_URL=http://host.docker.internal:11434` and `LOCAL_AI_ALLOW_PRIVATE_NETWORK=true`.

**To change the model**, change its name and restart. The vectors are made again on their own; the old summaries keep the name of the model that wrote them.
**To turn everything off**, set both to `false`. The file `knowledge-index.sqlite`, next to the database, can then be deleted.

## One AEGIS per database

Never run two AEGIS on the same data with two different ports: only the port prevents a second scheduler.
