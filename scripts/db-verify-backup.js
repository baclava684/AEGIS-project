#!/usr/bin/env node
/**
 * Essai de restauration d'une sauvegarde SQLite existante (lecture seule de la sauvegarde, restauration dans un
 * répertoire temporaire supprimé ensuite). La base active n'est jamais touchée.
 *
 * Usage : npm run db:verify-backup -- <sauvegarde.sqlite ou .sqlite.gz>
 */
import { verifyRestore } from '../src/db/backup.js';
import { withPlainCopy } from '../src/db/compressedCopy.js';

const args = process.argv.slice(2);
if (args.length !== 1) {
  console.error('Usage: npm run db:verify-backup -- <backup.sqlite or .sqlite.gz>');
  process.exitCode = 1;
} else {
  try {
    console.log(JSON.stringify(await withPlainCopy(args[0], (file) => verifyRestore(file)), null, 2));
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exitCode = 1;
  }
}
