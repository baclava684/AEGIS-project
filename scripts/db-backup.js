import fs from 'node:fs';
import path from 'node:path';
import { runCommand } from '../src/cli/command.js';
import { config } from '../src/config.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { backupDatabase } from '../src/db/backup.js';

await runCommand({ usage: 'Usage: npm run db:backup' }, async () => {
  if (!fs.existsSync(config.dbPath)) throw new Error('SQLite database not found; no empty database will be created.');
  const db = openDatabase(config.dbPath);
  try {
    const result = await backupDatabase(db, path.join(config.vaultBackupDir, 'sqlite'));
    console.log(JSON.stringify(result, null, 2));
  } finally {
    closeDatabase(db);
  }
});
