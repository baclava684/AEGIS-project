#!/usr/bin/env node
/**
 * Essai de restauration d'une sauvegarde SQLite existante (lecture seule de la sauvegarde, restauration dans un
 * répertoire temporaire supprimé ensuite). La base active n'est jamais touchée.
 *
 * Usage : npm run db:verify-backup -- <sauvegarde.sqlite>
 */
import { verifyRestore } from '../src/db/backup.js';

const args = process.argv.slice(2);
if (args.length !== 1) {
  console.error('Usage : npm run db:verify-backup -- <sauvegarde.sqlite>');
  process.exitCode = 1;
} else {
  try {
    console.log(JSON.stringify(verifyRestore(args[0]), null, 2));
  } catch (err) {
    console.error(`Erreur : ${err.message}`);
    process.exitCode = 1;
  }
}
