import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extractDiscordMessage, validateDiscordImport, MAX_IMPORT_TEXT } from '../src/engine/discordImport.js';
import { parseIdea } from '../src/engine/assistant.js';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';

const companies = [
  { ticker: 'AIR.PA', name: 'Airbus', sector: 'Aéronautique' },
  { ticker: 'TTE.PA', name: 'TotalEnergies', sector: 'Énergie' },
];
const extract = (text, extra = {}) => extractDiscordMessage(text, { companies, idea: parseIdea(text, { companies }), ...extra });

test('Import Discord : validation stricte de la saisie, métadonnées jamais devinées', () => {
  assert.throws(() => validateDiscordImport({ text: '' }), (e) => e.statusCode === 400);
  assert.throws(() => validateDiscordImport({ text: 'x'.repeat(MAX_IMPORT_TEXT + 1) }), (e) => e.statusCode === 400);
  assert.throws(() => validateDiscordImport({ text: 'ok', message_url: 'https://evil.example/channels/1/2/3' }), (e) => e.statusCode === 400);
  assert.throws(() => validateDiscordImport({ text: 'ok', message_url: 'http://discord.com/channels/123456789012345678/123456789012345678/123456789012345678' }), (e) => e.statusCode === 400, 'https seulement');
  assert.throws(() => validateDiscordImport({ text: 'ok', posted_at: 'hier' }), (e) => e.statusCode === 400);
  assert.throws(() => validateDiscordImport({ text: 'ok', server_label: 's'.repeat(121) }), (e) => e.statusCode === 400);
  const ok = validateDiscordImport({ text: '  Achat AIR.PA\r\nstop 150  ', message_url: 'https://discord.com/channels/123456789012345678/223456789012345678/323456789012345678', posted_at: '2026-12-14T09:30:00Z' });
  assert.equal(ok.text, 'Achat AIR.PA\nstop 150');
  assert.equal(ok.server_label, null);
  assert.equal(ok.author_label, null);
  assert.equal(validateDiscordImport({ text: 'ok', message_url: 'https://ptb.discord.com/channels/@me/223456789012345678/323456789012345678' }).message_url.includes('@me'), true);
});

test('Import Discord : extraction — sens, niveaux, contradictions, promesses, symboles inconnus, liens en texte', () => {
  const e = extract('Gros setup sur AIR.PA et $XYZW 🚀 achat à 160, stop 170, TP1 150. Garanti, to the moon ! https://example.com/chart.png');
  assert.deepEqual(e.symbols, { tracked: ['AIR.PA'], unknown: ['XYZW'] });
  assert.equal(e.direction, 'long');
  assert.deepEqual(e.levels.map((l) => [l.kind, l.value]), [['entry', 160], ['stop', 170], ['target', 150]]);
  assert.equal(e.contradictions.length, 2, 'stop au-dessus et objectif au-dessous d’une entrée acheteuse');
  assert.deepEqual(e.unverifiable_promises, ['garanti', 'to the moon'], 'formule incluse dans une plus longue non répétée');
  assert.ok(e.potential_biases.some((b) => /Promesse invérifiable/.test(b)));
  assert.deepEqual(e.links, ['https://example.com/chart.png'], 'lien conservé comme texte, jamais ouvert');
  assert.equal(e.validation.status, 'non_valide');
  assert.ok(e.missing.some((m) => /XYZW/.test(m)));

  const horizonOnly = extract('AIR.PA intéressant à long terme, objectif 200');
  assert.equal(horizonOnly.direction, 'unspecified', '« long terme » est un horizon, pas une position acheteuse');
  assert.ok(horizonOnly.missing.some((m) => /Sens de l’opération/.test(m)));
  assert.ok(horizonOnly.missing.some((m) => /stop/.test(m)));

  const both = extract('AIR.PA : achat puis short si ça casse');
  assert.equal(both.direction, 'contradictory');
  assert.ok(both.contradictions[0].includes('achat'));

  assert.deepEqual(extract('Dans certains cas AIR.PA monte').unverifiable_promises, [], '« certains » n’est pas une promesse');
});

test('Import Discord : niveaux très éloignés du dernier cours local signalés, jamais corrigés ; stratégies proches listées', () => {
  const lastCloses = new Map([['AIR.PA', { date: '2026-12-12', close: 150 }]]);
  const strategies = [{ id: 'st1', name: 'Défense aéro', sectors_json: '["Aéronautique"]', risk_level: 'moderee', horizon: '3A' }, { id: 'st2', name: 'Énergie', sectors_json: '["Énergie"]', risk_level: 'faible', horizon: '5A' }];
  const e = extract('Achat AIR.PA secteur aéronautique, entrée 15, stop 14, objectif 160', { lastCloses, strategies });
  assert.deepEqual(e.price_checks.map((p) => [p.kind, p.value, p.gap_pct]), [['entry', 15, -90], ['stop', 14, -90.7]]);
  assert.equal(e.levels.find((l) => l.kind === 'entry').value, 15, 'valeur du message conservée');
  assert.deepEqual(e.related_strategies.map((s) => [s.id, s.shared_sectors]), [['st1', ['Aéronautique']]]);
});

async function startApp() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-discord-import-'));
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

test('Import Discord HTTP : 401/403/201/400, origine conservée, isolation par clé, aucune action exécutée, texte absent de l’audit', async () => {
  const app = await startApp();
  try {
    const { db } = app.ctx;
    const ticker = db.prepare('SELECT ticker FROM companies ORDER BY ticker LIMIT 1').get().ticker;
    const analyst = app.ctx.security.createApiKey({ name: 'A', role: 'analyst' }).key;
    const viewer = app.ctx.security.createApiKey({ name: 'V', role: 'viewer' }).key;
    const other = app.ctx.security.createApiKey({ name: 'B', role: 'analyst' }).key;
    const text = `Momentum sur ${ticker} : achat à 100, stop 90, objectif 130, horizon 1 an. Secret: rien. ${'é'.repeat(3000)}`;
    const body = { text, message_url: 'https://discord.com/channels/123456789012345678/223456789012345678/323456789012345678', server_label: 'Serveur de test', author_label: 'auteur#0001', posted_at: '2026-12-14' };

    assert.equal((await app.call('POST', '/api/v1/assistant/imports/discord', null, body)).status, 401);
    assert.equal((await app.call('POST', '/api/v1/assistant/imports/discord', viewer, body)).status, 403);
    assert.equal((await app.call('POST', '/api/v1/assistant/imports/discord', analyst, { ...body, message_url: 'https://discord.gg/invite' })).status, 400);

    const created = await app.call('POST', '/api/v1/assistant/imports/discord', analyst, body);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const conv = created.body.conversation;
    assert.match(conv.title, /^Import Discord — /);
    assert.equal(conv.origin.original_text, text, 'texte original conservé intégralement (> 8 Kio encodé)');
    assert.equal(conv.origin.message_url, body.message_url);
    assert.equal(conv.origin.server_label, 'Serveur de test');
    assert.equal(conv.origin.posted_at, '2026-12-14');
    assert.ok(conv.origin.imported_at && conv.origin.imported_by);
    assert.equal(conv.origin.extraction.validation.status, 'non_valide');
    assert.equal(conv.origin.verification.status, 'non_teste');
    assert.ok(conv.actions.every((a) => a.status === 'proposed'), 'rien n’est exécuté à l’import');
    assert.match(conv.messages[1].content, /non validé/);

    assert.equal((await app.call('GET', `/api/v1/assistant/conversations/${conv.id}`, other)).status, 404, 'isolation par clé');
    const again = await app.call('GET', `/api/v1/assistant/conversations/${conv.id}`, analyst);
    assert.equal(again.body.conversation?.origin?.id ?? again.body.origin?.id, conv.origin.id);

    // Export : Markdown échappé et JSON, propriétaire seulement.
    const raw = async (u, token) => { const r = await fetch(app.base + u, { headers: { Authorization: `Bearer ${token}` } }); return { status: r.status, type: r.headers.get('content-type'), disp: r.headers.get('content-disposition'), text: await r.text() }; };
    const mdOut = await raw(`/api/v1/assistant/conversations/${conv.id}/export`, analyst);
    assert.equal(mdOut.status, 200);
    assert.match(mdOut.type, /text\/markdown/);
    assert.equal(mdOut.disp, `attachment; filename="ASSISTANT--${conv.id}.md"`);
    assert.match(mdOut.text, /Message d’origine importé \(Discord\)/);
    assert.match(mdOut.text, /Statut : \*\*non validé\*\*/);
    assert.match(mdOut.text, /Auteur : auteur#0001/);
    assert.match(mdOut.text, /\| save_strategy \| .* \| en attente de confirmation \|/);
    assert.match(mdOut.text, /aucun ordre réel/);
    const jsonOut = await raw(`/api/v1/assistant/conversations/${conv.id}/export?format=json`, analyst);
    assert.equal(JSON.parse(jsonOut.text).conversation.origin.id, conv.origin.id);
    assert.equal((await raw(`/api/v1/assistant/conversations/${conv.id}/export?format=pdf`, analyst)).status, 400);
    assert.equal((await raw(`/api/v1/assistant/conversations/${conv.id}/export`, other)).status, 404);

    const audit = db.prepare("SELECT details_json AS details FROM audit_log WHERE action = 'assistant_discord_import'").all();
    assert.equal(audit.length, 1);
    assert.ok(!String(audit[0].details).includes('Momentum') && !String(audit[0].details).includes('auteur#0001'), 'le texte et l’auteur ne sont pas copiés dans l’audit');
  } finally { await app.close(); }
});
