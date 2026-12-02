import { config } from '../src/config.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';

if (config.appEnv === 'production') throw new Error('Le jeu de démonstration est interdit en production.');
const db = openDatabase(config.dbPath);
try {
  migrateUp(db);
  seedDatabase(db, { adminApiKey: config.defaultAdminApiKey });
  console.log('Base de données initialisée avec succès :', config.dbPath);
} finally {
  closeDatabase(db);
}
