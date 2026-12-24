import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { addCompany } from './helpers/market-fixture.js';

test('Current recommendations: one per followed stock, its latest, purchases and sales first', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-reco-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipRecovery: true, skipBootstrapSync: true, skipSeed: true, configOverrides: { dbPath: path.join(dir, 'a.db'), vaultPath: path.join(dir, 'v'),
    vaultBackupDir: path.join(dir, 'b'), enableLiveFetch: false, enableLlm: false, enableScheduler: false, seedDemoData: false } });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(async () => { server.closeAllConnections(); await new Promise((resolve) => { server.close(resolve); }); ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const { db } = ctx;
  db.exec('PRAGMA foreign_keys = OFF');
  const columns = db.prepare('PRAGMA table_info(recommendations)').all();
  const add = (ticker, day, action, conviction) => {
    const row = { id: `r_${ticker}_${day}`, ticker, action, conviction, created: `2026-03-${day}T18:00:00Z`, updated: 'x', status: 'open' };
    const full = Object.fromEntries(columns.filter((c) => c.name in row || (c.notnull && c.dflt_value === null)).map((c) => [c.name, row[c.name] ?? '{}']));
    db.prepare(`INSERT INTO recommendations (${Object.keys(full).join(', ')}) VALUES (${Object.keys(full).map(() => '?').join(', ')})`).run(...Object.values(full));
  };
  for (const ticker of ['AAA.PA', 'BBB.PA', 'CCC.PA', 'DDD.PA', 'OLD.PA', 'NEW.PA']) addCompany(db, ticker);
  db.prepare("UPDATE companies SET watchlist = (ticker <> 'OLD.PA')").run();
  for (const day of ['02', '03', '04']) { add('AAA.PA', day, 'surveiller', 0.4); add('OLD.PA', day, 'acheter', 0.9); }
  add('BBB.PA', '03', 'acheter', 0.6); add('BBB.PA', '04', 'conserver', 0.7);
  add('CCC.PA', '04', 'vendre', 0.5); add('DDD.PA', '02', 'acheter', 0.3);
  const get = async (query) => (await fetch(`http://127.0.0.1:${server.address().port}/api/v1/recommendations${query}`)).json();

  const { recommendations, pagination } = await get('?current=1');
  assert.deepEqual(recommendations.map((r) => r.id), ['r_DDD.PA_02', 'r_CCC.PA_04', 'r_BBB.PA_04', 'r_AAA.PA_04']);
  assert.equal(pagination.total, 4);
  assert.deepEqual((await get('?current=1&limit=1&offset=1')).recommendations.map((r) => r.ticker), ['CCC.PA']);
  assert.equal((await get('')).pagination.total, 10, 'the history stays');
});
