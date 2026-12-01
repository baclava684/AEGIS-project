import { config } from '../src/config.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp, migrateDown } from '../src/db/migrator.js';

const direction = process.argv[2] || 'up';
const db = openDatabase(config.dbPath);
try {
  if (direction === 'down') {
    const rev = migrateDown(db, Number(process.argv[3] || 1));
    console.log('Migrations annulées :', rev);
  } else {
    const app = migrateUp(db);
    console.log('Migrations appliquées :', app);
  }
} finally {
  closeDatabase(db);
}
