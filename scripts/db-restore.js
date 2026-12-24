import { config } from '../src/config.js';
import { restoreDatabase } from '../src/db/backup.js';
import { withPlainCopy } from '../src/db/compressedCopy.js';

const args = process.argv.slice(2);
const force = args.includes('--force');
const snapshots = args.filter((arg) => arg !== '--force');
if (snapshots.length !== 1) {
  console.error('Usage: npm run db:restore -- <snapshot.sqlite or .sqlite.gz> [--force]  (the service must be stopped)');
  process.exitCode = 1;
} else {
  console.log(JSON.stringify(await withPlainCopy(snapshots[0], (file) => restoreDatabase(file, config.dbPath, { overwrite: force })), null, 2));
}
