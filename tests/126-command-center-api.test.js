import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { hashApiKey } from '../src/db/seed.js';
import { addCompany, addSeries, rng, sessions } from './helpers/market-fixture.js';
import { lastFinalDate } from '../src/paper/engine.js';

test('API AEGIS : lectures ouvertes, écritures protégées, arrêt facile et reprise réservée à l’administration', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-api-'));
  const ctx = await createAppContext({ startScheduler: false, skipSeed: true, skipBootstrapSync: true, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'bk') } });
  const { db } = ctx;
  const days = sessions(400, lastFinalDate());
  const rand = rng(12); const mkt = days.map(() => (rand() - 0.5) * 0.015);
  for (let i = 0; i < 24; i += 1) { addCompany(db, `T${i}.PA`, { watchlist: i < 2 ? 1 : 0 }); addSeries(db, `T${i}.PA`, days, { seed: i + 2, vol: 0.004, market: mkt, beta: 1 }); }
  const key = (name, scopes) => { db.prepare("INSERT INTO api_keys (id, name, key_hash, scopes_json, active, created, role) VALUES (?, ?, ?, ?, 1, 'x', 'custom')").run(`k_${name}`, name, hashApiKey(`cle_${name}`), JSON.stringify(scopes)); return `cle_${name}`; };
  const analyst = key('analyste', ['read:data', 'write:analyses']); const reader = key('lecteur', ['read:data']); const admin = key('admin', ['admin:jobs']);
  const server = createHttpServer(ctx);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const call = async (method, url, { as = null, body } = {}) => {
    const res = await fetch(base + url, { method, headers: { ...(as ? { Authorization: `Bearer ${as}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  try {
    const empty = await call('GET', '/command-center');
    assert.equal(empty.status, 200);
    assert.deepEqual([empty.body.regime, empty.body.portfolio, empty.body.live_trading, empty.body.decisions.as_of], [null, null, false, null], 'rien d’inventé sur une base sans calcul');

    const writes = [['POST', '/decisions/refresh'], ['POST', '/paper/portfolio'], ['POST', '/paper/orders'], ['POST', '/paper/process'], ['POST', '/risk/suspend'], ['POST', '/risk/shutdown'], ['POST', '/risk/resume'], ['PUT', '/risk/policy'], ['POST', '/models/aegis-decision@1/status'], ['POST', '/paper/orders/pord_000000000000000000/cancel']];
    for (const [m, u] of writes) { assert.equal((await call(m, u, { body: {} })).status, 401, u); assert.equal((await call(m, u, { as: reader, body: {} })).status, 403, u); }
    for (const [m, u] of [['PUT', '/risk/policy'], ['POST', '/risk/resume'], ['POST', '/models/aegis-decision@1/status']]) assert.equal((await call(m, u, { as: analyst, body: {} })).status, 403, `${u} exige l’administration`);

    const refreshed = await call('POST', '/decisions/refresh', { as: analyst, body: {} });
    assert.deepEqual([refreshed.status, refreshed.body.decisions], [200, 2], 'calcul réel dans le fil séparé');
    const decisions = await call('GET', '/decisions');
    assert.equal(decisions.body.decisions.length, 2);
    assert.equal((await call('GET', '/decisions/t0.pa')).body.modules.length, 12);
    assert.equal((await call('GET', '/decisions/NOPE')).status, 404);
    assert.equal((await call('GET', '/decisions/%E0%A4%A')).status, 400);
    assert.equal((await call('GET', '/decisions?state=acheter')).status, 400);
    assert.ok((await call('GET', '/regime')).body.regime.as_of);

    assert.equal((await call('POST', '/paper/portfolio', { as: analyst, body: { initial_cash: 5 } })).status, 400);
    assert.equal((await call('POST', '/paper/portfolio', { as: analyst, body: { initial_cash: 100_000 } })).status, 201);
    const order = { ticker: 'T0.PA', side: 'buy', quantity: 10, client_order_id: 'api-1' };
    const created = await call('POST', '/paper/orders', { as: analyst, body: order });
    assert.deepEqual([created.status, created.body.order.status], [201, 'accepted'], JSON.stringify(created.body));
    const again = await call('POST', '/paper/orders', { as: analyst, body: order });
    assert.deepEqual([again.status, again.body.duplicate, again.body.order.id], [200, true, created.body.order.id]);
    assert.equal((await call('POST', '/paper/orders', { as: analyst, body: { ...order, quantity: 11 } })).status, 409);
    const detail = await call('GET', `/paper/orders/${created.body.order.id}`);
    assert.deepEqual(detail.body.events.map((e) => e.to_status), ['created', 'validated', 'submitted', 'accepted']);
    assert.ok(detail.body.order.risk.checks.length > 10);
    assert.doesNotMatch(JSON.stringify([detail.body, (await call('GET', '/paper/orders')).body, (await call('GET', '/risk')).body]), /analyste|k_admin|request_hash|"actor"/, 'aucune identité dans une lecture publique');

    assert.equal((await call('PUT', '/risk/policy', { as: admin, body: { changes: { max_position_pct: 99 }, reason: 'dépassement' } })).status, 400, 'plafond dur même pour un administrateur');
    assert.equal((await call('PUT', '/risk/policy', { as: admin, body: { changes: { max_positions: 3 }, reason: 'réduction du risque' } })).body.version, 1);
    assert.equal((await call('POST', '/risk/shutdown', { as: analyst, body: { reason: 'arrêt de test' } })).body.protection.state, 'shutdown');
    assert.equal((await call('GET', `/paper/orders/${created.body.order.id}`)).body.order.status, 'cancelled');
    assert.ok((await call('GET', '/command-center')).body.alerts.some((a) => a.code === 'protection_shutdown'));
    assert.equal((await call('POST', '/risk/resume', { as: admin, body: { reason: 'fin du test' } })).body.protection.state, 'active');
    const risk = (await call('GET', '/risk')).body;
    assert.deepEqual([risk.policy.version, risk.correlation.scope, risk.stress], [1, 'watchlist', null]);

    const models = (await call('GET', '/models')).body.models;
    const id = encodeURIComponent(models.find((m) => m.kind === 'decision').id);
    assert.equal((await call('POST', `/models/${id}/status`, { as: admin, body: { status: 'simulation_active' } })).status, 409, 'non évalué → non activable');
    assert.equal((await call('GET', `/models/${id}`)).body.model.gate.verdict, 'not_evaluated');
    assert.ok(db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action IN ('paper_order', 'risk_shutdown', 'risk_policy')").get().c >= 3);
  } finally {
    await new Promise((r) => server.close(r)); ctx.close(); fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Moteur suspendu ou base verrouillée : la lecture échoue sans modifier l’état', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-timeout-'));
  const ctx = await createAppContext({ startScheduler: false, skipSeed: true, skipBootstrapSync: true, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'bk') } });
  try {
    ctx.intelligence.timeoutMs = 1;
    await assert.rejects(ctx.intelligence.refresh(), { code: 'INTELLIGENCE_TIMEOUT', statusCode: 503 });
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS c FROM market_regimes').get().c, 0);
    assert.deepEqual(ctx.intelligence.running, [], 'un échec libère la place pour un nouvel essai');
  } finally { ctx.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
