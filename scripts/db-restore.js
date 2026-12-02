import { config } from '../src/config.js';
import { restoreDatabase } from '../src/db/backup.js';

const args = process.argv.slice(2);
const force = args.includes('--force');
const snapshots = args.filter((arg) => arg !== '--force');
if (snapshots.length !== 1) {
  console.error('Usage : npm run db:restore -- <snapshot.sqlite> [--force]  (service impérativement arrêté)');
  process.exitCode = 1;
} else {
  console.log(JSON.stringify(restoreDatabase(snapshots[0], config.dbPath, { overwrite: force }), null, 2));
}
