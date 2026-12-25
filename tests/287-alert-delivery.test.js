import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { migrateDown, migrateUp } from '../src/db/migrator.js';
import { createAlertWebhook, deleteAlertWebhook, dispatchAlertWebhooks, formatWebhookPayload, listAlertWebhooks, setAlertWebhookEnabled } from '../src/engine/alertNotify.js';
import { freshDb } from './helpers/market-fixture.js';

/** Alerts sent to Discord, Slack or a program. One refusal, and the alert was lost: of 23 in one morning, Discord accepted five and AEGIS forgot the others. */
const config = { enableAlertWebhooks: true, providerSecretsKey: crypto.randomBytes(32).toString('base64'), providerSecretsKeyVersion: 1, sessionSecret: 's'.repeat(40) };
const URLS = { discord: 'https://discord.com/api/webhooks/1/x', slack: 'https://hooks.slack.com/services/x', generic: 'https://example.com/hook' };
const NOW = new Date('2026-12-01T09:00:00Z'); const after = (minutes) => new Date(NOW.getTime() + minutes * 60_000);
const event = (i, more = {}) => ({ id: `e${i}`, alert_id: 'r', owner_id: 'k', kind: 'price_cross', ticker: `T${i}.PA`, date: '2026-12-01', summary: 'Market observation, not an explanation: no cause is attributed.', payload: { measured: 193.5400001, threshold: 190, close: 193.5400001, previous_close: 188.2, previous_date: '2026-11-30' }, ...more });
const events = (n) => Array.from({ length: n }, (_, i) => event(i));

/** `answers`: one status for each request, the last one repeated; `[429, 2]` asks to wait two seconds; `null`: nobody answers. */
function setup(t, kind = 'discord', answers = [204], owners = ['k']) {
  const db = freshDb(); t.after(() => db.close()); const messages = []; let i = 0;
  for (const id of owners) { db.prepare("INSERT INTO api_keys (id, name, key_hash, scopes_json, role, active, created) VALUES (?, 'x', ?, '[]', 'owner', 1, 'x')").run(id, id); createAlertWebhook(db, config, { ownerId: id, label: id, kind, url: URLS[kind] }); }
  const fetchImpl = async (_url, { body, headers }) => {
    const [status, wait] = [answers[Math.min(i, answers.length - 1)]].flat(); i += 1; if (status === null) throw new Error('unreachable');
    const ok = status < 300; if (ok) messages.push({ ...JSON.parse(body), raw: body, headers }); return { ok, status, headers: new Headers(wait ? { 'Retry-After': String(wait) } : {}) };
  };
  const send = (list = [], minutes = 0, more = {}) => dispatchAlertWebhooks({ db, config, events: list, fetchImpl, now: after(minutes), ...more });
  const received = () => messages.flatMap((m) => m.embeds?.map((e) => e.title.split(' ')[0]) ?? m.event?.ticker ?? []); const requests = () => i; const answer = (...next) => { answers = next; i = 0; };
  return { db, send, messages, received, requests, answer, hook: () => listAlertWebhooks(db, 'k')[0] };
}
const nothing = { sent: 0, failed: 0, skipped: 0, waiting: 0, lost: 0 };

test('23 alerts in one morning: three messages, each alert once and readable', async (t) => {
  const s = setup(t); assert.deepEqual(await s.send(events(23)), { ...nothing, sent: 23 }); assert.equal(s.requests(), 3);
  assert.deepEqual(s.messages.map((m) => m.embeds.length), [10, 10, 3]); assert.equal(new Set(s.received()).size, 23);
  const [first] = s.messages[0].embeds; assert.deepEqual([first.title, first.description, first.timestamp], ['T0.PA — Price cross', '193.54 on 2026-12-01, after 188.2 on 2026-11-30. Level: 190.', NOW.toISOString()]);
  assert.deepEqual(await s.send([], 5), nothing); assert.equal(s.hook().waiting, 0);
});

test('Asked to slow down: the delay is respected, and nothing is lost', async (t) => {
  const s = setup(t, 'discord', [204, [429, 90]]); assert.deepEqual(await s.send(events(23)), { ...nothing, sent: 10, failed: 10, waiting: 13 }); assert.equal(s.requests(), 2, 'no more message after the refusal');
  assert.deepEqual([s.hook().last_status, s.hook().last_error, s.hook().waiting], ['failed', 'HTTP 429', 13]);
  s.answer(204); assert.deepEqual(await s.send([event(23)], 1), { ...nothing, waiting: 14 }, 'a minute later: too early, for a new one too'); assert.equal(s.requests(), 0); assert.deepEqual(await s.send([], 2), { ...nothing, sent: 14 });
  assert.equal(s.received().length, 24); assert.equal(new Set(s.received()).size, 24); assert.equal(s.hook().last_status, 'ok');
});

test('Out of order or unreachable: tried again less and less often, for a day', async (t) => {
  for (const failure of [500, 503, null]) {
    const s = setup(t, 'discord', [failure]); const tries = []; await s.send(events(2)); for (let m = 5; m < 24 * 60; m += 5) { const before = s.requests(); await s.send([], m); if (s.requests() > before) tries.push(m); }
    assert.deepEqual(tries, [5, 20, 80, 260, 440, 620, 800, 980, 1160, 1340], String(failure)); assert.equal(s.hook().waiting, 2);
    assert.deepEqual(await s.send([], 24 * 60 + 5), { ...nothing, lost: 2 }); assert.equal(s.hook().waiting, 0);
  }
  const s = setup(t, 'discord', [null, 204]); await s.send(events(2)); assert.deepEqual(await s.send([event(2)], 5), { ...nothing, sent: 3 }); assert.deepEqual(s.received(), ['T0.PA', 'T1.PA', 'T2.PA'], 'in their order');
  const back = setup(t, 'discord', [500]); await back.send(events(2)); for (const m of [5, 20, 80]) await back.send([], m); back.answer(204); assert.deepEqual(await back.send([event(2)], 90), { ...nothing, sent: 3 }, 'one passes: those that waited for hours follow at once');
});

test('An address that was removed is not tried again with the same alerts', async (t) => {
  for (const status of [400, 401, 403, 404, 410]) { const s = setup(t, 'discord', [status]); assert.deepEqual(await s.send(events(3)), { ...nothing, failed: 3, lost: 3 }, String(status)); await s.send([], 60); assert.equal(s.requests(), 1); assert.equal(s.hook().last_error, `HTTP ${status}`); }
});

test('Two evaluations at the same time do not send the same alert twice', async (t) => {
  const s = setup(t); const [a, b] = await Promise.all([s.send(events(15)), s.send([])]); assert.equal(a.sent + b.sent, 15); assert.equal(new Set(s.received()).size, 15); assert.equal(s.received().length, 15);
});

test('The time given to one round is limited: the rest goes with the next one', async (t) => {
  const s = setup(t); assert.deepEqual(await s.send(events(30), 0, { budgetMs: 0 }), { ...nothing, waiting: 30 }); assert.equal((await s.send([], 5)).sent, 30);
});

test('A person who asks for an evaluation only sends to their own webhooks', async (t) => {
  const s = setup(t, 'discord', [204], ['k', 'other']); await s.send([event(0), event(1, { owner_id: 'other' })], 0, { budgetMs: 0 });
  assert.deepEqual(await s.send([], 1, { ownerId: 'k' }), { ...nothing, sent: 1 }, 'the count of the others is not told'); assert.deepEqual(s.received(), ['T0.PA']); assert.equal((await s.send([], 2)).sent, 1);
});

test('Paused, removed, turned off, or nobody to tell', async (t) => {
  const s = setup(t, 'discord', [500]); await s.send(events(2)); const { id } = s.hook(); setAlertWebhookEnabled(s.db, id, 'k', false); s.answer(204);
  assert.deepEqual(await s.send(events(1), 30), { ...nothing, skipped: 1, waiting: 2 }); assert.equal(s.requests(), 0); setAlertWebhookEnabled(s.db, id, 'k', true); assert.equal((await s.send([], 35)).sent, 2);
  s.answer(500); await s.send(events(2), 40); deleteAlertWebhook(s.db, id, 'k'); assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM alert_deliveries').get().n, 0, 'they leave with it');
  const off = await dispatchAlertWebhooks({ db: s.db, config: { ...config, enableAlertWebhooks: false }, events: events(1) }); assert.deepEqual(off, { ...nothing, skipped: 1 });
});

test('Messages: the limits of Discord, Slack, and one signed event for each request to a program', async (t) => {
  const long = Array.from({ length: 12 }, (_, i) => event(i, { ticker: 'T'.repeat(300), kind: 'job_health', summary: 'word '.repeat(900) })); const { embeds } = formatWebhookPayload('discord', long);
  assert.equal(embeds.length, 10); assert.ok(embeds.reduce((sum, e) => sum + e.title.length + e.description.length, 0) <= 6000); assert.ok(embeds.every((e) => e.title.length <= 256 && e.description.length <= 4096));
  assert.equal(formatWebhookPayload('slack', events(2)).text, '*[AEGIS] T0.PA — Price cross*\n193.54 on 2026-12-01, after 188.2 on 2026-11-30. Level: 190.\n\n*[AEGIS] T1.PA — Price cross*\n193.54 on 2026-12-01, after 188.2 on 2026-11-30. Level: 190.');
  assert.deepEqual(formatWebhookPayload('discord', { kind: 'job_health', ticker: 'job:vault_sync', summary: 'Job vault_sync: failed' }).embeds.map((e) => [e.title, e.description]), [['job:vault_sync — Job health', 'Job vault_sync: failed']]);
  const s = setup(t, 'generic'); await s.send(events(3)); assert.equal(s.requests(), 3); assert.deepEqual(s.received(), ['T0.PA', 'T1.PA', 'T2.PA']); const [m] = s.messages; assert.equal(m.event.payload.measured, 193.5400001, 'figures as they are');
  assert.equal(m.headers['X-Aegis-Signature'], `sha256=${crypto.createHmac('sha256', config.sessionSecret).update(m.raw).digest('hex')}`);
});

test('Migration: added and taken out without touching the webhooks', (t) => {
  const s = setup(t); assert.deepEqual(migrateDown(s.db, 1), ['043_alert_deliveries']); assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM alert_webhooks').get().n, 1); assert.deepEqual(migrateUp(s.db), ['043_alert_deliveries']); assert.equal(s.hook().waiting, 0);
});
