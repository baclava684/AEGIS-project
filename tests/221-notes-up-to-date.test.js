import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ObsidianVaultClient } from '../src/vault/vaultClient.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

test('Synchronisation: a note already up to date is left alone; any change, in the data or in the file, is seen', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-uptodate-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = freshDb();
  for (const ticker of ['AIR.PA', 'MC.PA', 'OR.PA', 'SU.PA']) addCompany(db, ticker);
  const vault = new ObsidianVaultClient({ vaultPath: path.join(dir, 'v'), backupDir: path.join(dir, 'b'), db });
  const note = (ticker) => path.join(dir, 'v', '01_Entreprises', `${ticker}.md`);
  const text = (ticker) => fs.readFileSync(note(ticker), 'utf8');
  const edit = (ticker, from, to) => { assert.ok(text(ticker).includes(from)); fs.writeFileSync(note(ticker), text(ticker).replace(from, to)); };
  const conflicts = () => { const folder = path.join(dir, 'v', '00_Inbox', 'conflicts'); return fs.existsSync(folder) ? fs.readdirSync(folder).length : 0; };
  let locks = 0;
  const { storage } = vault;
  const acquire = storage.acquireLock.bind(storage);
  storage.acquireLock = (...args) => { locks += 1; return acquire(...args); };
  const sync = async () => { locks = 0; const result = await vault.syncAllFromDb(db); assert.deepEqual(result.errors, []); return { written: result.written, locks }; };

  const first = await sync();
  const second = await sync();
  const third = await sync();
  assert.deepEqual([second.written, third.written], [first.written, first.written], 'the same count');
  assert.ok(third.locks <= second.locks - 4, `the four companies are not locked any more: ${second.locks} then ${third.locks}`);

  db.prepare("UPDATE companies SET name = 'New name' WHERE ticker = 'AIR.PA'").run();
  edit('MC.PA', '<!-- HUMAN:START -->', '<!-- HUMAN:START -->\nMy own words');
  edit('OR.PA', '## Context', '## Context changed by hand');
  fs.rmSync(note('SU.PA'));
  await sync();
  assert.match(text('AIR.PA'), /New name/);
  assert.match(text('MC.PA'), /My own words/);
  assert.doesNotMatch(text('OR.PA'), /changed by hand/);
  assert.equal(conflicts(), 1, 'the version changed by hand is kept aside');
  assert.ok(fs.existsSync(note('SU.PA')), 'a note removed by hand is made again, as before');

  fs.copyFileSync(note('AIR.PA'), path.join(dir, 'v', '99_Archive', 'Copy.md'));
  const { errors } = await vault.syncAllFromDb(db);
  assert.deepEqual(errors.map((error) => error.code), ['VAULT_DUPLICATE_ID'], 'a note present twice is still reported');
});
