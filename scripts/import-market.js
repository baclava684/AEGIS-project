import fs from 'node:fs';
import { runCommand } from '../src/cli/command.js';
import { config } from '../src/config.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { initializeLayerWeights } from '../src/db/seed.js';
import { importMarketData } from '../src/db/importMarketData.js';

await runCommand({ usage: 'Usage: npm run import:market -- <authorized-json-file>  (format in RUNBOOK.md)', words: [1, 1] }, (_values, [file]) => {
  let input;
  try { input = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { throw new Error(err.code === 'ENOENT' ? `No file at ${file}.` : `${file} cannot be read: ${err.message}`, { cause: err }); }
  const db = openDatabase(config.dbPath);
  try {
    migrateUp(db);
    initializeLayerWeights(db);
    console.log(JSON.stringify(importMarketData(db, input, { timezone: config.timezone }), null, 2));
  } finally {
    closeDatabase(db);
  }
});
