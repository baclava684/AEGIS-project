import { runCommand } from '../src/cli/command.js';
import { config } from '../src/config.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';

await runCommand({ usage: 'Usage: npm run seed   (demo data, never in production)' }, () => {
  if (config.appEnv === 'production') throw new Error('The demo dataset is forbidden in production.');
  const db = openDatabase(config.dbPath);
  try {
    migrateUp(db);
    seedDatabase(db, { adminApiKey: config.defaultAdminApiKey });
    console.log('Database initialized successfully:', config.dbPath);
  } finally {
    closeDatabase(db);
  }
});
