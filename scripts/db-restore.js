import { runCommand } from '../src/cli/command.js';
import { config } from '../src/config.js';
import { restoreDatabase } from '../src/db/backup.js';
import { withPlainCopy } from '../src/db/compressedCopy.js';
import { locateSnapshot } from '../src/db/pendingRestore.js';

await runCommand({ usage: 'Usage: npm run db:restore -- <snapshot.sqlite or .sqlite.gz> [--force]  (the service must be stopped; the name alone is enough for a file of the backup folder; --force keeps a copy of the present database beside it)', options: { force: { type: 'boolean' } }, words: [1, 1] }, async ({ force }, [snapshot]) => {
  console.log(JSON.stringify(await withPlainCopy(locateSnapshot(snapshot, config), (file) => restoreDatabase(file, config.dbPath, { overwrite: Boolean(force) })), null, 2));
});
