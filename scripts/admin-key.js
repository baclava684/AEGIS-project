#!/usr/bin/env node
/** Lost administrator key: gives a new one, on this computer only (`npm run admin:key`). The service can stay running. */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config.js';
import { closeDatabase, openDatabase } from '../src/db/database.js';
import { deliverAdminKey, resetAdminKey } from '../src/security/adminKey.js';

if (!fs.existsSync(config.dbPath)) {
  console.error(`No AEGIS database at ${config.dbPath}. Start AEGIS once: it creates the first key.`);
  process.exit(1);
}
const db = openDatabase(config.dbPath);
try {
  const { file } = resetAdminKey(db, { deliver: (key, { reason }) => deliverAdminKey(key, { reason, dir: path.dirname(config.dbPath) }) });
  if (file) console.log(`New administrator key written to ${file}. Copy it, then delete the file.`);
} finally { closeDatabase(db); }
