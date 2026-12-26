import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseIdea } from '../src/engine/assistant.js';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';

const companies = [
  { ticker: 'AIR.PA', name: 'Airbus', sector: 'Aéronautique' },
  { ticker: 'TTE.PA', name: 'TotalEnergies', sector: 'Énergie' },
];

test('Assistant : analyse déterministe — seuls les titres et secteurs connus sont reconnus', () => {
  const idea = parseIdea('Stratégie prudente momentum sur AIR.PA et XYZ.PA, horizon 5 ans, drawdown max 12 %, secteur énergie sans TotalEnergies', { companies });
  assert.deepEqual(idea.tickers, ['AIR.PA'], 'XYZ.PA inconnu : jamais inventé');
  assert.deepEqual(idea.sectors, ['Énergie']);
  assert.deepEqual(idea.exclusions, ['TTE.PA']);
  assert.equal(idea.risk, 'faible');
  assert.equal(idea.horizon, '5A');
  assert.equal(idea.max_drawdown_pct, 12);
  assert.deepEqual(idea.families, ['momentum']);
  assert.equal(idea.blocked, false);
  assert.equal(parseIdea('Achète pour moi 100 AIR.PA via mon courtier', { companies }).blocked, true);
  assert.deepEqual(parseIdea('retour à la moyenne et dividendes', { companies }).families, ['mean_reversion', 'dividend']);
});

async function startApp() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-assistant-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backup'), enableLiveFetch: false, enableLlm: false } });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, token, body) => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { ctx, call, base, async close() { await new Promise((r) => server.close(r)); ctx.close(); fs.rmSync(tmp, { recursive: true, force: true }); } };
}

/** Cours attestés et éligibles (fixtures explicites) : seule condition pour qu'une expérience soit proposée et exécutable. */
function seedResearchQuotes(db, ticker, n = 260) {
  const ins = db.prepare(`INSERT OR REPLACE INTO quotes_daily (id, ticker, date, open, high, low, close, volume, source, created, updated, close_verified_at, close_verification)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'live:test-fixture', ?, ?, ?, 'provider_attested')`);
  let price = 100;
  let day = Date.parse('2023-01-02T00:00:00Z');
  let rng = 7;
  for (let i = 0; i < n;) {
    const date = new Date(day).toISOString().slice(0, 10);
    day += 86_400_000;
    const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    rng = (rng * 1103515245 + 12345) % 2147483648;
    price *= 1 + ((rng / 2147483648) - 0.5) * 0.02;
    ins.run(`fx_${ticker}_${date}`, ticker, date, price, price * 1.01, price * 0.99, price, 1000 + i, '2026-12-15T00:00:00Z', '2026-12-15T00:00:00Z', `${date}T20:00:00Z`);
    i += 1;
  }
}

test('API assistant : 401, isolation, propositions vérifiées, confirmation obligatoire, refus, exécutions réelles', { timeout: 300_000 }, async (t) => {
  const app = await startApp();
  t.after(() => app.close());
  const analyst = app.ctx.security.createApiKey({ name: 'A', role: 'analyst' }).key;
  const researcher = app.ctx.security.createApiKey({ name: 'R', role: 'researcher' }).key;
  const other = app.ctx.security.createApiKey({ name: 'B', role: 'analyst' }).key;

  assert.equal((await app.call('GET', '/api/v1/assistant/conversations')).status, 401);
  const conv = await app.call('POST', '/api/v1/assistant/conversations', analyst, { title: 'Idée momentum' });
  assert.equal(conv.status, 201);
  const id = conv.body.conversation.id;
  assert.equal((await app.call('GET', `/api/v1/assistant/conversations/${id}`, other)).status, 404, 'isolation par clé');
  assert.equal((await app.call('POST', `/api/v1/assistant/conversations/${id}/messages`, analyst, { text: '' })).status, 400);

  // Base de démonstration : cours non éligibles → aucune expérience proposée, manque expliqué.
  let reply = await app.call('POST', `/api/v1/assistant/conversations/${id}/messages`, analyst, { text: 'Stratégie prudente momentum sur AIR.PA, horizon 3 ans' });
  assert.equal(reply.status, 201);
  let last = reply.body.conversation.messages.at(-1);
  assert.equal(last.role, 'assistant');
  assert.deepEqual(last.structured.understanding.tickers, ['AIR.PA']);
  assert.equal(last.structured.data_requirements[0].eligible_quotes, 0, 'cours de démonstration exclus');
  assert.ok(last.structured.missing.some((m) => m.includes('experiment not proposed')));
  assert.deepEqual(reply.body.conversation.actions.map((a) => a.kind), ['save_strategy'], 'jamais d’expérience sur données non éligibles');

  // Refus explicite d'ordre réel.
  reply = await app.call('POST', `/api/v1/assistant/conversations/${id}/messages`, analyst, { text: 'Achète pour moi AIR.PA via mon courtier' });
  assert.match(reply.body.conversation.messages.at(-1).content, /no real order/);

  // Sauvegarde de stratégie : rien n'est enregistré avant confirmation ; confirmation unique.
  const before = app.ctx.db.prepare('SELECT COUNT(*) AS n FROM strategies').get().n;
  const save = reply.body.conversation.actions.find((a) => a.kind === 'save_strategy');
  assert.equal(app.ctx.db.prepare('SELECT COUNT(*) AS n FROM strategies').get().n, before, 'aucune sauvegarde silencieuse');
  assert.equal((await app.call('POST', `/api/v1/assistant/actions/${save.id}/confirm`, other)).status, 404, 'action d’autrui introuvable');
  const confirmed = await app.call('POST', `/api/v1/assistant/actions/${save.id}/confirm`, analyst);
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.body.action.status, 'executed');
  assert.ok(confirmed.body.action.result.strategy_slug);
  assert.equal(app.ctx.db.prepare('SELECT COUNT(*) AS n FROM strategies').get().n, before + 1);
  assert.equal((await app.call('POST', `/api/v1/assistant/actions/${save.id}/confirm`, analyst)).status, 409, 'pas de double exécution');

  // Données éligibles et attestées → expérience proposée ; exécution réservée à research:run.
  // Too few for the laboratory: said with the number that it needs. An experiment was proposed from 120 prices on, and then refused by the laboratory.
  seedResearchQuotes(app.ctx.db, 'AIR.PA', 260); const early = (await app.call('POST', '/api/v1/assistant/conversations', analyst, { title: 'A1' })).body.conversation.id;
  reply = await app.call('POST', `/api/v1/assistant/conversations/${early}/messages`, analyst, { text: 'momentum sur AIR.PA' }); last = reply.body.conversation.messages.at(-1); assert.ok(last.structured.data_requirements[0].eligible_quotes >= 260 && last.structured.data_requirements[0].verified_closes < 260, 'days off are not verified closes');
  assert.ok(last.structured.missing.some((m) => /^AIR\.PA: 2\d\d verified closes, 301 needed: experiment not proposed\.$/.test(m)), last.structured.missing.join()); assert.ok(!reply.body.conversation.actions.some((a) => a.kind === 'run_experiment'));
  seedResearchQuotes(app.ctx.db, 'AIR.PA', 400);
  const conv2 = (await app.call('POST', '/api/v1/assistant/conversations', researcher, { title: 'R' })).body.conversation.id;
  const analystConv = (await app.call('POST', '/api/v1/assistant/conversations', analyst, { title: 'A2' })).body.conversation.id;
  reply = await app.call('POST', `/api/v1/assistant/conversations/${analystConv}/messages`, analyst, { text: 'momentum sur AIR.PA' });
  const analystRun = reply.body.conversation.actions.find((a) => a.kind === 'run_experiment');
  assert.ok(analystRun, 'expérience proposée quand les données le permettent');
  assert.equal((await app.call('POST', `/api/v1/assistant/actions/${analystRun.id}/confirm`, analyst)).status, 403);
  const stillProposed = (await app.call('GET', `/api/v1/assistant/conversations/${analystConv}`, analyst)).body.conversation.actions.find((a) => a.id === analystRun.id);
  assert.equal(stillProposed.status, 'proposed', 'refus de scope : action toujours confirmable');
  assert.equal((await app.call('POST', `/api/v1/assistant/actions/${analystRun.id}/reject`, analyst)).body.action.status, 'rejected');

  reply = await app.call('POST', `/api/v1/assistant/conversations/${conv2}/messages`, researcher, { text: 'momentum sur AIR.PA' });
  const run = reply.body.conversation.actions.find((a) => a.kind === 'run_experiment');
  assert.deepEqual(run.payload.windows, [20, 60, 120]);
  const executed = await app.call('POST', `/api/v1/assistant/actions/${run.id}/confirm`, researcher);
  assert.equal(executed.status, 200);
  const outcome = executed.body.action;
  // Résultat réel du moteur, jamais inventé : expérience enregistrée avec sa décision (y compris un rejet).
  assert.equal(outcome.status, 'executed');
  const stored = app.ctx.db.prepare('SELECT ticker FROM research_experiments WHERE id = ?').get(outcome.result.experiment_id);
  assert.equal(stored?.ticker, 'AIR.PA', 'expérience réellement enregistrée');
  assert.ok(['no_candidate_passed', 'human_review_required'].includes(outcome.result.decision), `${outcome.result.decision}: an experiment that is proposed can be run`);
  assert.ok(app.ctx.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE 'assistant_%'").get().n >= 6);
});

test('Assistant : une conversation se supprime, par sa clé seulement, et libère une place', async () => {
  const { ctx, call, close } = await startApp();
  try {
    const [mine, other] = ['a', 'b'].map((name) => ctx.security.createApiKey({ name, scopes: ['read:data', 'write:analyses'] }).key);
    const reader = ctx.security.createApiKey({ name: 'r', scopes: ['read:data'] }).key;
    const create = () => call('POST', '/api/v1/assistant/conversations', mine, { title: 'x' });
    const { id } = (await create()).body.conversation;
    const url = `/api/v1/assistant/conversations/${id}`;
    const { conversation } = (await call('POST', `${url}/messages`, mine, { text: 'Stratégie prudente momentum' })).body;
    const [action] = conversation.actions;
    assert.equal((await call('POST', `/api/v1/assistant/actions/${action.id}/confirm`, mine, {})).body.action.status, 'executed');
    const strategies = ctx.db.prepare('SELECT COUNT(*) AS n FROM strategies').get().n;
    assert.deepEqual([(await call('DELETE', url)).status, (await call('DELETE', url, reader)).status, (await call('DELETE', url, other)).status], [401, 403, 404]);
    const copy = ctx.db.prepare("INSERT INTO assistant_conversations SELECT ?, owner_key_id, 'y', created_at, updated_at FROM assistant_conversations WHERE id = ?");
    for (let i = 1; i < 200; i += 1) copy.run(`cnv_${String(i).padStart(16, '0')}`, id);
    assert.equal((await create()).status, 409);
    assert.deepEqual((await call('DELETE', url, mine)).body, { deleted: id });
    assert.deepEqual([(await call('GET', url, mine)).status, (await call('DELETE', url, mine)).status, (await create()).status], [404, 404, 201]);
    for (const table of ['assistant_messages', 'assistant_actions']) assert.equal(ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE conversation_id = ?`).get(id).n, 0, table);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM strategies').get().n, strategies, 'the strategy already saved stays');
    assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'assistant_conversation_delete' AND resource = ?").get(id).n, 1);
  } finally { await close(); }
});
