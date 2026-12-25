#!/usr/bin/env node
/**
 * Essai de restauration d'une sauvegarde SQLite existante (lecture seule de la sauvegarde, restauration dans un
 * répertoire temporaire supprimé ensuite). La base active n'est jamais touchée.
 *
 * Usage : npm run db:verify-backup -- <sauvegarde.sqlite ou .sqlite.gz>
 */
import { runCommand } from '../src/cli/command.js';
import { config } from '../src/config.js';
import { verifyRestore } from '../src/db/backup.js';
import { withPlainCopy } from '../src/db/compressedCopy.js';
import { locateSnapshot } from '../src/db/pendingRestore.js';

await runCommand({ usage: 'Usage: npm run db:verify-backup -- <backup.sqlite or .sqlite.gz>', words: [1, 1] }, async (_values, [backup]) => {
  console.log(JSON.stringify(await withPlainCopy(locateSnapshot(backup, config), (file) => verifyRestore(file)), null, 2));
});
