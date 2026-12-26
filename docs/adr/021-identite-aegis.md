# ADR-021 — One name: AEGIS

- **Date**: 2026-12-22
- **Status**: accepted; the visual identity is described in ADR-023

## Decision

The project has a single name, **AEGIS** (Autonomous Financial Intelligence & Risk Management System), in public texts and in
technical identifiers alike. English is the default language of the interface, the CLI, API messages, reports, notes and
documentation. French remains selectable in the interface settings. Since 26 December 2026, that includes the weekly report: it is
written and kept in English, and the page gives it in French when the interface is in French (`src/engine/weeklyReportReading.js`).

| Item | Identifier |
|---|---|
| Package and command | `aegis` (`node bin/aegis.js`, `npm run cli --`) |
| Environment variables | `AEGIS_*` |
| Default database and vault | `data/aegis.db`, `AEGIS-Vault/` |
| Landing page | `/aegis.html` |
| Browser write header | `X-Requested-With: aegis-spa` |
| Webhook signature header | `X-Aegis-Signature` |
| Model, schema and engine identifiers | `aegis-*` |

No alias is kept, and no setting changes the displayed name: a `BRAND_NAME` line left in an old `.env` is ignored.

## Values frozen for data compatibility

Two constants were fixed before this decision and must not change without a migration:

1. **Key-derivation label** in `src/security/secretBox.js`. Provider secrets stored in SQLite are encrypted with keys derived
   from it. To replace it: decrypt every row with the current label, encrypt it again with the new one in a single transaction,
   and increment the key version. Without that step, operators would have to enter every provider key again.
2. **First link of the track-record chain** (`GENESIS_HEAD` in `src/engine/trackRecord.js`). Replacing it would change every
   published fingerprint and look like a rewrite of past forecasts. To replace it: publish the last fingerprint of the current
   chain, then start a new chain that cites it.

The `mrd_` prefix of API keys and of the session cookie is an opaque format marker. It stays because issued keys carry it and
`npm run check:secrets` uses it to detect a leaked key.

## Consequences for an existing installation

Stop the service, make a backup, then:

- rename the variables of `.env` to `AEGIS_*`, and check `DB_PATH`, `OBSIDIAN_VAULT_PATH` and `PRIMARY_LOCALE`.
  Explicit paths keep working; an installation that relied on the default paths must rename its database file to `aegis.db` and its
  vault folder to `AEGIS-Vault`. As long as the database is not renamed, AEGIS refuses to start and names the file it found
  (`src/db/strayDatabase.js`): it never creates an empty database beside existing data;
- update webhook receivers to the new signature header, and scripts to the new write header and command;
- desktop application: same renaming, in its data folder; the launch screen shows the same message;
- reinstall the browser shortcut, if you use it, and remove the previous one by hand;
- expect browser preferences (theme, accent, language, consent) to return to their defaults once. An exported preferences file
  can still be imported.

Migration 039 renames the forecast model in the registry. Snapshots taken under another file prefix are still listed, restorable
and rotated. Vault folder names, web routes and stored enum values keep their French spelling: they are data and links, not text.
