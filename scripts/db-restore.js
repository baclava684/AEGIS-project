import { runCommand } from '../src/cli/command.js';
import { config } from '../src/config.js';
import { restoreDatabase } from '../src/db/backup.js';
import { withPlainCopy } from '../src/db/compressedCopy.js';

await runCommand({ usage: 'Usage: npm run db:restore -- <snapshot.sqlite or .sqlite.gz> [--force]  (the service must be stopped)', options: { force: { type: 'boolean' } }, words: [1, 1] }, async ({ force }, [snapshot]) => {
  console.log(JSON.stringify(await withPlainCopy(snapshot, (file) => restoreDatabase(file, config.dbPath, { overwrite: Boolean(force) })), null, 2));
});
