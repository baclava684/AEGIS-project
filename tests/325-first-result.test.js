/** Before any forecast is judged, the first page says when the first result is expected: the next date to come, never one that has passed. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';

test('The date of the first result: the next one to come, none once a forecast is judged', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-first-')); const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipBootstrapSync: true, configOverrides: { dbPath: path.join(dir, 'a.db'), vaultPath: path.join(dir, 'v'), vaultBackupDir: path.join(dir, 'b'), seedDemoData: true } });
  const server = createHttpServer(ctx); await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); }); t.after(async () => { server.closeAllConnections(); await new Promise((resolve) => { server.close(resolve); }); ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const first = async () => (await (await fetch(`http://127.0.0.1:${server.address().port}/api/v1/overview`)).json()).first_due; const { db } = ctx; const ids = db.prepare('SELECT id FROM forecasts ORDER BY id LIMIT 3').all().map((r) => r.id); assert.equal(ids.length, 3);
  const set = (rows) => { db.exec("UPDATE forecasts SET status = 'cancelled'"); rows.forEach(([status, date], i) => db.prepare('UPDATE forecasts SET status = ?, target_date = ? WHERE id = ?').run(status, date, ids[i])); };
  set([['open', '2020-01-02'], ['open', '2999-05-04'], ['open', '2999-03-02']]); assert.equal(await first(), '2999-03-02', 'a date that has passed is not one to come');
  set([['open', '2020-01-02']]); assert.equal(await first(), null); set([]); assert.equal(await first(), null);
});
