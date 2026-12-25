import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { addCompany, sessions } from './helpers/market-fixture.js';

/** The application without demonstration data, and an administrator. */
async function start(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-addresses-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(dir, 'db.sqlite'), vaultPath: path.join(dir, 'v'), vaultBackupDir: path.join(dir, 'b'), seedDemoData: false } });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(async () => { server.closeAllConnections(); await new Promise((resolve) => { server.close(resolve); }); ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const { key } = ctx.security.createApiKey({ name: 'test', role: 'owner' });
  const call = async (method, address, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${address}`, { method, headers: { 'X-API-Key': key, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  return { ctx, call };
}

test('The sweep of a strategy opens with the name that AEGIS gives by default, which holds a dot', async (t) => {
  const { ctx, call } = await start(t);
  const days = sessions(300, new Date(Date.now() - 86_400_000).toISOString().slice(0, 10));
  const write = ctx.db.prepare(`INSERT INTO quotes_daily (id, ticker, date, open, high, low, close, volume, source, close_verified_at, close_verification, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1000000, 'fixture:cours', ?, 'fixture', 'x', 'x')`);
  ctx.db.exec('UPDATE companies SET watchlist = 0'); // the stocks followed from the start have no price here
  ['AAA.PA', 'BBB.PA', 'CCC.PA'].forEach((ticker, k) => {
    addCompany(ctx.db, ticker);
    ctx.db.prepare('UPDATE companies SET watchlist = 1, sector = ? WHERE ticker = ?').run(`Sector ${k}`, ticker);
    days.forEach((date, i) => { const close = 50 + 10 * k + 3 * Math.sin(i / (5 + k)) + i * 0.01; write.run(`q_${ticker}_${date}`, ticker, date, close, close, close, close, `${date}T19:00:00Z`); });
  });
  const created = await call('POST', '/api/v1/strategies/propose', { risk_level: 'moderee', yield_ratio: 50 });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.match(created.body.slug, /\./);
  const { status, body } = await call('GET', `/api/v1/strategies/${encodeURIComponent(created.body.slug)}/sweep`);
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual([body.strategy.slug, body.sweep.status], [created.body.slug, 'calculated']);
  assert.equal((await call('GET', '/api/v1/strategies/unknown/sweep')).status, 404);
});

test('An article of the journal is published whatever its title, and opens at its address', async (t) => {
  const { call } = await start(t);
  const markdown = 'What the figures say, and what they do not say. '.repeat(3);
  for (const [title, slug] of [['Volatility at 1.5 on the CAC 40', 'volatility-at-1-5-on-the-cac-40'], [`${'a'.repeat(63)} and the rest`, 'a'.repeat(63)], ['A plain title', 'a-plain-title']]) {
    const created = await call('POST', '/api/v1/journal', { title, body_md: markdown });
    assert.equal(created.status, 201, `${title}: ${JSON.stringify(created.body)}`);
    assert.equal((await call('GET', `/api/v1/journal/${slug}`)).body.post?.title, title);
  }
  assert.equal((await call('POST', '/api/v1/journal', { title: 'Given address', slug: 'not.valid', body_md: markdown })).status, 400);
});
