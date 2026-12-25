import { UsageError, runCommand } from '../src/cli/command.js';
import { config } from '../src/config.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp, migrateDown } from '../src/db/migrator.js';

await runCommand({ usage: 'Usage: npm run migrate            applies the migrations left\n       npm run migrate -- down 1   rolls back the last one (or the number given), and the data it had added', words: [0, 2] }, (_values, [direction = 'up', count = '1']) => {
  if (!['up', 'down'].includes(direction)) throw new UsageError(`Not understood: ${direction}`);
  if (!/^[1-9]\d*$/.test(count)) throw new UsageError(`Not a number of migrations: ${count}`);
  const db = openDatabase(config.dbPath);
  try {
    if (direction === 'down') console.log('Migrations rolled back:', migrateDown(db, Number(count)));
    else console.log('Migrations applied:', migrateUp(db));
  } finally { closeDatabase(db); }
});
