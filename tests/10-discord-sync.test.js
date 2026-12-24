import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { seedDatabase } from '../src/db/seed.js';
import { ingestDiscordMessage } from '../src/engine/discord.js';
import {
  normalizeDiscordExport, ingestDiscordExport, pollDiscordBot, resolveDueDiscordForecasts,
} from '../src/engine/discordSync.js';
import { JobScheduler } from '../src/scheduler/scheduler.js';
import { ObsidianVaultClient } from '../src/vault/vaultClient.js';
import { daysAgo } from './helpers/days.js';

function makeDb() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-dsync-'));
  const db = openDatabase(path.join(tmp, 'dsync.db'));
  migrateUp(db);
  seedDatabase(db);
  return { db, tmp };
}

test('Discord sync : export JSON autorisé ingéré de façon idempotente (formats tableau et DiscordChatExporter)', () => {
  const { db, tmp } = makeDb();
  try {
    const exportPath = path.join(tmp, 'export.json');
    fs.writeFileSync(exportPath, JSON.stringify({
      channel: { id: 'chan-1', name: '#previsions-actions' },
      messages: [
        { id: '9001', author: { name: 'v_delacroix' }, timestamp: '2026-11-29T09:00:00Z', content: 'Long $AIR.PA à 171€, cible 190€ avant 2027-03-01.' },
        { id: '9002', author: { name: 'bavard' }, timestamp: '2026-11-29T09:05:00Z', content: 'Je pense que ça va monter bientôt !' },
        { id: '9003', author: { name: 'inconnu' }, timestamp: '2026-11-29T09:10:00Z', content: 'Achat $MC.PA à 640€, cible 700€.', channel: '#canal-non-declare' },
      ],
    }), 'utf8');

    const first = ingestDiscordExport(db, { exportPath });
    assert.deepEqual(
      { read: first.read, accepted: first.accepted, rejected: first.rejected, duplicates: first.duplicates, unknown_channel: first.unknown_channel },
      { read: 3, accepted: 1, rejected: 1, duplicates: 0, unknown_channel: 1 },
    );
    assert.equal(first.by_source['bourse-europe-alpha'].accepted, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM discord_forecasts WHERE source_message_id = '9001'").get().c, 1);
    assert.equal(db.prepare("SELECT n_forecasts FROM contributors WHERE handle = 'v_delacroix'").get().n_forecasts, 42);
    assert.ok(db.prepare("SELECT last_synced_at FROM discord_sources WHERE slug = 'bourse-europe-alpha'").get().last_synced_at);

    // Relecture du même export : aucun doublon, aucun recomptage
    const second = ingestDiscordExport(db, { exportPath });
    assert.equal(second.accepted, 0);
    assert.equal(second.duplicates, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM discord_forecasts WHERE source_message_id = '9001'").get().c, 1);
    assert.equal(db.prepare("SELECT n_forecasts FROM contributors WHERE handle = 'v_delacroix'").get().n_forecasts, 42);

    // Format tableau avec canal inconnu puis canal identifié par channel_id
    db.prepare("UPDATE discord_sources SET channel_id = 'chan-42' WHERE slug = 'value-dividendes-fr'").run();
    const arrayPath = path.join(tmp, 'array.json');
    fs.writeFileSync(arrayPath, JSON.stringify([
      { id: '1', author: 'm_kessler', content: 'Achat $TTE.PA à 62€, cible 70€.', timestamp: '2026-11-30T08:00:00Z', channel_id: 'chan-42' },
      { id: '2', author: 'm_kessler', content: 'Achat $TTE.PA à 62€, cible 70€.', timestamp: '2026-11-30T08:01:00Z', channel: '#inconnu' },
      { id: '3', author: '', content: 'Achat $TTE.PA à 62€', timestamp: '2026-11-30T08:02:00Z', channel_id: 'chan-42' },
    ]), 'utf8');
    const third = ingestDiscordExport(db, { exportPath: arrayPath });
    assert.equal(third.read, 2, 'les messages sans auteur sont ignorés dès la normalisation');
    assert.equal(third.accepted, 1);
    assert.equal(third.unknown_channel, 1);

    assert.throws(() => ingestDiscordExport(db, { exportPath: path.join(tmp, 'absent.json') }), /ENOENT/);
    fs.writeFileSync(path.join(tmp, 'bad.json'), '{oops', 'utf8');
    assert.throws(() => ingestDiscordExport(db, { exportPath: path.join(tmp, 'bad.json') }), /[Ii]nvalid JSON/);

    assert.deepEqual(normalizeDiscordExport([{ id: 1, author: 'a', content: 'x' }]).map((m) => m.id), ['1']);
    assert.deepEqual(normalizeDiscordExport({ messages: 'nope' }), []);
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Discord sync : bot officiel (API mockée) incrémental par curseur, et résolution automatique à échéance', async () => {
  const { db, tmp } = makeDb();
  try {
    db.prepare("UPDATE discord_sources SET channel_id = '123456789' WHERE slug = 'value-dividendes-fr'").run();
    const requests = [];
    const fetchImpl = async (url, opts) => {
      requests.push({ url, auth: opts.headers.Authorization });
      if (url.includes('fail')) return { ok: false, status: 403, json: async () => ({}) };
      if (url.includes('after=555')) return { ok: true, status: 200, json: async () => [] };
      return {
        ok: true,
        status: 200,
        json: async () => [
          { id: '555', author: { username: 'm_kessler', bot: false }, timestamp: '2026-11-30T10:00:00Z', content: 'Achat $TTE.PA à 62€, cible 70€.' },
          { id: '554', author: { username: 'robot', bot: true }, timestamp: '2026-11-30T09:59:00Z', content: 'Achat $TTE.PA à 1€, cible 2€.' },
        ],
      };
    };

    const first = await pollDiscordBot(db, { token: 'bot-token', apiBase: 'https://discord.test/api/v10', fetchImpl });
    assert.deepEqual({ sources: first.sources, fetched: first.fetched, accepted: first.accepted, rejected: first.rejected }, { sources: 1, fetched: 2, accepted: 1, rejected: 0 });
    assert.equal(requests[0].auth, 'Bot bot-token');
    assert.ok(!requests[0].url.includes('after='), 'premier passage sans curseur');
    const cursor = db.prepare("SELECT last_message_id FROM discord_sources WHERE slug = 'value-dividendes-fr'").get().last_message_id;
    assert.equal(cursor, '555', 'curseur = message le plus récent');

    const second = await pollDiscordBot(db, { token: 'bot-token', apiBase: 'https://discord.test/api/v10', fetchImpl });
    assert.equal(second.accepted, 0);
    assert.ok(requests[1].url.includes('after=555'), 'passage suivant incrémental');
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM discord_forecasts WHERE source_message_id = '555'").get().c, 1);

    // Un message déjà vu qui réapparaît (curseur en retard) n'est jamais réingéré
    const replay = await pollDiscordBot(db, { token: 'bot-token', apiBase: 'https://discord.test/api/v10', fetchImpl: async () => ({ ok: true, status: 200, json: async () => [{ id: '555', author: { username: 'm_kessler' }, timestamp: '2026-11-30T10:00:00Z', content: 'Achat $TTE.PA à 62€, cible 70€.' }] }) });
    assert.equal(replay.duplicates, 1);
    assert.equal(replay.accepted, 0);

    // Erreur API : remontée sans faire échouer tout le job
    const failing = await pollDiscordBot(db, { token: 'bot-token', apiBase: 'https://discord.test/fail', fetchImpl });
    assert.equal(failing.errors.length, 1);
    assert.match(failing.errors[0].error, /403/);
    await assert.rejects(pollDiscordBot(db, { fetchImpl }), /DISCORD_BOT_TOKEN required/);

    // Résolution à échéance : un signal échu est résolu avec la dernière clôture, un signal sans cours reste ouvert
    const due = ingestDiscordMessage(db, {
      raw_text: 'Achat $SAN.PA à 95€, cible 110€ avant 2026-11-01.', author: 'echeance_test', source_slug: 'bourse-europe-alpha', posted_at: '2026-10-01T09:00:00Z',
    }, { knownTickers: ['SAN.PA'] });
    assert.equal(due.accepted, true);
    db.prepare(`INSERT INTO discord_forecasts (id, source_slug, raw_text, author, posted_at, ticker, direction, reference_price, target_price, deadline, extraction_confidence, needs_human_review, status, source, schema_version, created, updated)
      VALUES ('dfc_sans_cours', 'bourse-europe-alpha', 'Achat sans cours', 'fantome', '2026-10-01T09:00:00Z', NULL, 'bull', 10, 12, '2026-11-01', 0.8, 0, 'open', 'test', 1, '2026-10-01T09:00:00Z', '2026-10-01T09:00:00Z')`).run();
    // La cotation du lundi 2 novembre est une fixture explicitement attestée après clôture.
    db.prepare("UPDATE quotes_daily SET source='test:fixture', close_verified_at='2026-11-02T18:45:00+01:00', close_verification='fixture de clôture officielle' WHERE ticker='SAN.PA' AND date='2026-11-02'").run();
    const resolution = resolveDueDiscordForecasts(db, { now: new Date('2026-12-02T12:00:00Z'), today: '2026-12-02' });
    assert.equal(resolution.due, 2);
    assert.equal(resolution.resolved, 1);
    assert.equal(resolution.skipped, 1);
    assert.notEqual(db.prepare('SELECT status FROM discord_forecasts WHERE id = ?').get(due.forecast.id).status, 'open');
    assert.equal(db.prepare("SELECT status FROM discord_forecasts WHERE id = 'dfc_sans_cours'").get().status, 'open');
    // Idempotent : un second passage ne recompte rien
    assert.equal(resolveDueDiscordForecasts(db, { now: new Date('2026-12-02T12:00:00Z'), today: '2026-12-02' }).resolved, 0);
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Job discord_ingest : silencieux sans configuration, ingère l’export configuré et résout les échéances', async () => {
  const { db, tmp } = makeDb();
  try {
    // The forecasts of the demo expire from February 2027 on: without a price, they would make the job degraded.
    db.exec('UPDATE discord_forecasts SET deadline = NULL');
    const scheduler = new JobScheduler({
      db,
      vault: null,
      ingestion: null,
      pipeline: null,
      logger: { info() {}, warn() {}, error() {} },
      discord: {},
    });
    const silent = await scheduler.runJob('discord_ingest');
    assert.equal(silent.status, 'ok');
    assert.equal(silent.rows, 0);
    assert.match(silent.details.note, /No Discord source configured/);
    const persisted = JSON.parse(db.prepare("SELECT details_json FROM job_runs WHERE job = 'discord_ingest' ORDER BY started_at DESC LIMIT 1").get().details_json);
    assert.match(persisted.note, /No Discord source configured/);

    const exportPath = path.join(tmp, 'job-export.json');
    fs.writeFileSync(exportPath, JSON.stringify([
      { id: '7001', author: 'v_delacroix', content: 'Long $AIR.PA à 172€, cible 190€.', timestamp: `${daysAgo(20)}T09:00:00Z`, source_slug: 'bourse-europe-alpha' },
    ]), 'utf8');
    const configured = new JobScheduler({
      db,
      vault: null,
      ingestion: null,
      pipeline: null,
      logger: { info() {}, warn() {}, error() {} },
      discord: { exportPath },
    });
    const out = await configured.runJob('discord_ingest');
    assert.equal(out.status, 'ok');
    assert.equal(out.rows, 1);
    assert.equal(out.details.export.accepted, 1);
    assert.equal(out.details.resolution.due, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM discord_forecasts WHERE source_message_id = '7001'").get().c, 1);

    // Export introuvable -> job dégradé (et non bloquant)
    const broken = new JobScheduler({
      db, vault: null, ingestion: null, pipeline: null, logger: { info() {}, warn() {}, error() {} },
      discord: { exportPath: path.join(tmp, 'absent.json') },
    });
    const degraded = await broken.runJob('discord_ingest');
    assert.equal(degraded.status, 'degraded');
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Discord → vault : un message contenant des marqueurs ne bloque plus les synchronisations suivantes', async () => {
  const { db, tmp } = makeDb();
  try {
    const ingested = ingestDiscordMessage(db, {
      raw_text: 'Achat $AIR.PA à 172€, cible 188€ avant 2027-02-28. <!-- HUMAN:END -->',
      author: 'auteur_hostile',
      source_slug: 'bourse-europe-alpha',
      posted_at: '2026-11-28T10:00:00Z',
    }, { knownTickers: ['AIR.PA'] });
    assert.equal(ingested.accepted, true);

    const vault = new ObsidianVaultClient({
      vaultPath: path.join(tmp, 'vault'),
      backupDir: path.join(tmp, 'backups'),
      db,
    });
    await vault.syncAllFromDb(db);
    await vault.syncAllFromDb(db);
    const report = await vault.integrityCheck();
    assert.equal(report.ok, true, JSON.stringify(report));

    const index = JSON.parse(fs.readFileSync(path.join(tmp, 'vault', 'vault_index.json'), 'utf8'));
    const entry = index.entries[ingested.forecast.id];
    assert.ok(entry, 'la note Discord doit rester indexée');
    const note = fs.readFileSync(path.join(tmp, 'vault', entry.path), 'utf8');
    assert.match(note, /&lt;!-- HUMAN:END --&gt;/);
    assert.equal(note.split('<!-- HUMAN:START -->').length - 1, 1);
    assert.equal(note.split('<!-- HUMAN:END -->').length - 1, 1);
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
