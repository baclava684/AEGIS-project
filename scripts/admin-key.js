#!/usr/bin/env node
/** Lost administrator key: gives a new one, on this computer only (`npm run admin:key`). The service can stay running. */
import fs from 'node:fs';
import path from 'node:path';
import { runCommand } from '../src/cli/command.js';
import { config } from '../src/config.js';
import { closeDatabase, openDatabase } from '../src/db/database.js';
import { deliverAdminKey, resetAdminKey } from '../src/security/adminKey.js';

await runCommand({ usage: 'Usage: npm run admin:key   (replaces the administrator key; the former one stops working)' }, () => {
  if (!fs.existsSync(config.dbPath)) {
    throw new Error(`No AEGIS database at ${config.dbPath}. Start AEGIS once: it creates the first key.`);
  }
  const db = openDatabase(config.dbPath);
  try {
    const { file } = resetAdminKey(db, { deliver: (key, { reason }) => deliverAdminKey(key, { reason, dir: path.dirname(config.dbPath) }) });
    if (file) console.log(`New administrator key written to ${file}. Copy it, then delete the file.`);
  } finally { closeDatabase(db); }
});
