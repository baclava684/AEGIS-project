import fs from 'node:fs';
import { config } from '../src/config.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { initializeLayerWeights } from '../src/db/seed.js';
import { importMarketData } from '../src/db/importMarketData.js';

if (process.argv.length !== 3) throw new Error('Usage : npm run import:market -- <fichier-json-autorisé>');
const input = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const db = openDatabase(config.dbPath);
try {
  migrateUp(db);
  initializeLayerWeights(db);
  console.log(JSON.stringify(importMarketData(db, input, { timezone: config.timezone }), null, 2));
} finally {
  closeDatabase(db);
}
