import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { resolveForecast } from '../src/engine/learning.js';
import { ingestDiscordMessage, resolveDiscordForecast } from '../src/engine/discord.js';
import { JOB_SPECS } from '../src/scheduler/scheduler.js';
import { CircuitBreaker } from '../src/ingestion/circuitBreaker.js';
import { loadDotEnv } from '../src/config.js';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function makeCtx(extra = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-sec-'));
  const ctx = await createAppContext({
    startScheduler: false,
    silentLogs: true,
    skipBootstrapSync: true,
    skipRecovery: true,
    configOverrides: {
      dbPath: path.join(tmp, 'sec.db'),
      vaultPath: path.join(tmp, 'vault'),
      vaultBackupDir: path.join(tmp, 'backups'),
      sessionSecret: 'test-secret',
    },
    ...extra,
  });
  return { ctx, tmp };
}

async function listen(ctx) {
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

function postJson(base, url, body, headers = {}) {
  return fetch(`${base}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

// ---------------------------------------------------------------------------
// 1. Confinement des écritures vault (docs/SECURITY-OPERATIONS.md)
// ---------------------------------------------------------------------------
test('Vault : tout filename sortant du vault est refusé avant écriture ou mise en file (VAULT_PATH_ESCAPE)', async () => {
  const { ctx, tmp } = await makeCtx();
  try {
    const outside = path.join(tmp, 'ESCAPED.md');
    const queuedBefore = ctx.db.prepare('SELECT COUNT(*) AS c FROM vault_queue').get().c;

    await assert.rejects(
      ctx.vault.upsertNote({ id: 'evil_rel', type: 'news', filename: '../../ESCAPED.md', autoBody: '# x' }),
      (err) => err.code === 'VAULT_PATH_ESCAPE'
    );
    await assert.rejects(
      ctx.vault.upsertNote({ id: 'evil_dir', type: 'news', folder: '../../../', filename: 'ESCAPED.md', autoBody: '# x' }),
      (err) => err.code === 'VAULT_PATH_ESCAPE'
    );
    // Entrée d'index corrompue pointant hors du vault : l'écriture refuse, la lecture ignore
    await ctx.vault.ensureStructure();
    const idxPath = path.join(tmp, 'vault', 'vault_index.json');
    const idx = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
    idx.entries.evil_idx = { id: 'evil_idx', path: '../../../etc/passwd', type: 'news' };
    fs.writeFileSync(idxPath, JSON.stringify(idx), 'utf8');
    await assert.rejects(
      ctx.vault.upsertNote({ id: 'evil_idx', type: 'news', filename: 'x.md', autoBody: '# x' }),
      (err) => err.code === 'VAULT_PATH_ESCAPE'
    );

    assert.equal(fs.existsSync(outside), false, 'Aucun fichier ne doit être créé hors du vault');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS c FROM vault_queue').get().c, queuedBefore, 'Un chemin refusé ne doit pas être mis en file');
    assert.equal(fs.existsSync(path.join(tmp, 'vault', '.vault.lock')), false, 'Le verrou ne doit pas rester posé après un refus');

    // Chemin légitime : toujours accepté
    const ok = await ctx.vault.upsertNote({ id: 'ok_note', type: 'news', ticker: 'AIR.PA', filename: 'NEWS--ok.md', autoBody: '# ok' });
    assert.equal(ok.queued, false);
    assert.ok(fs.existsSync(path.join(tmp, 'vault', '09_Actualites', 'NEWS--ok.md')));
  } finally {
    ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 2. Résolution idempotente + validation du prix (discord & forecasts)
// ---------------------------------------------------------------------------
test('Résolution : jamais deux comptages, jamais de NaN, jamais de seconde leçon', async () => {
  const { ctx, tmp } = await makeCtx();
  try {
    // --- Discord : double résolution ne double pas n_resolved / n_correct
    const ing = ingestDiscordMessage(ctx.db, {
      raw_text: 'Achat $AIR.PA à 172€, cible 188€ avant 2027-02-28.',
      author: 'idem_tester', source_slug: 'bourse-europe-alpha', posted_at: '2026-11-28T10:00:00Z',
    }, { knownTickers: ['AIR.PA'] });
    assert.equal(ing.accepted, true);
    const r1 = resolveDiscordForecast(ctx.db, ing.forecast.id, 190);
    assert.equal(r1.already_resolved, false);
    assert.equal(r1.outcome_verified, false, 'Une saisie manuelle sans preuve ne contribue pas au classement');
    const r2 = resolveDiscordForecast(ctx.db, ing.forecast.id, 190);
    assert.equal(r2.already_resolved, true);
    const contrib = ctx.db.prepare("SELECT n_resolved, n_correct FROM contributors WHERE handle = 'idem_tester'").get();
    assert.deepEqual({ ...contrib }, { n_resolved: 0, n_correct: 0 });

    // --- Prix invalide rejeté (400) pour les deux moteurs
    for (const bad of [NaN, -5, 0, null, undefined, 'abc']) {
      assert.throws(() => resolveDiscordForecast(ctx.db, ing.forecast.id, bad), (e) => e.statusCode === 400, `discord ${String(bad)}`);
    }

    // --- Forecast : résolution, puis seconde résolution = no-op
    const run = await ctx.pipeline.runForCompany('SU.PA');
    const lessonsBefore = ctx.db.prepare('SELECT COUNT(*) AS c FROM lessons').get().c;
    ctx.db.prepare("UPDATE forecasts SET issued_at='2026-08-30T10:00:00Z', target_date='2026-11-30', source='test:fixture', sources_json='[]' WHERE id=?").run(run.forecast.id);
    const f1 = await resolveForecast(ctx.db, ctx.vault, run.forecast.id, run.forecast.p50 * 0.8, {
      resolvedAt: '2026-12-01T20:00:00Z', quoteDate: '2026-11-30', quoteSource: 'test:fixture',
      quoteVerifiedAt: '2026-11-30T19:00:00Z', quoteVerification: 'Clôture de fixture',
    });
    assert.equal(f1.outcome_verified, true);
    assert.equal(f1.already_resolved, false);
    assert.ok(f1.lesson, 'Erreur > 10 % → leçon créée');
    const lessonsAfterFirst = ctx.db.prepare('SELECT COUNT(*) AS c FROM lessons').get().c;
    assert.equal(lessonsAfterFirst, lessonsBefore + 1);

    const f2 = await resolveForecast(ctx.db, ctx.vault, run.forecast.id, run.forecast.p50 * 0.5);
    assert.equal(f2.already_resolved, true);
    assert.equal(f2.outcome_price, f1.outcome_price, 'Le résultat stocké ne doit pas être réécrit');
    assert.equal(f2.lesson, null);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS c FROM lessons').get().c, lessonsAfterFirst, 'Pas de seconde leçon');

    await assert.rejects(resolveForecast(ctx.db, ctx.vault, run.forecast.id, NaN), (e) => e.statusCode === 400);
    await assert.rejects(resolveForecast(ctx.db, ctx.vault, run.forecast.id, -1), (e) => e.statusCode === 400);
    await assert.rejects(resolveForecast(ctx.db, ctx.vault, 'fc_inexistant', 100), /not found/i);
  } finally {
    ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 3. Ingestion Discord : entrées malformées refusées proprement (pas de 500 FK / NOT NULL)
// ---------------------------------------------------------------------------
test('Ingestion Discord : auteur/texte absents ou source inconnue → accepted:false, rien en base', async () => {
  const { ctx, tmp } = await makeCtx();
  try {
    const before = ctx.db.prepare('SELECT COUNT(*) AS c FROM discord_forecasts').get().c;
    const noAuthor = ingestDiscordMessage(ctx.db, { raw_text: 'Achat $AIR.PA à 172€', posted_at: '2026-11-28T10:00:00Z' }, { knownTickers: ['AIR.PA'] });
    assert.equal(noAuthor.accepted, false);
    assert.equal(noAuthor.reason, 'invalid_message_author_or_text_required');
    const noText = ingestDiscordMessage(ctx.db, { raw_text: '   ', author: 'x', posted_at: '2026-11-28T10:00:00Z' }, { knownTickers: ['AIR.PA'] });
    assert.equal(noText.accepted, false);
    const unknownSrc = ingestDiscordMessage(ctx.db, { raw_text: 'Achat $AIR.PA à 172€', author: 'x', source_slug: 'source-inexistante', posted_at: '2026-11-28T10:00:00Z' }, { knownTickers: ['AIR.PA'] });
    assert.equal(unknownSrc.accepted, false);
    assert.equal(unknownSrc.reason, 'unknown_source_slug');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS c FROM discord_forecasts').get().c, before);
  } finally {
    ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 4. Pipeline : une prévision résolue n'est jamais écrasée par une ré-analyse le même jour
// ---------------------------------------------------------------------------
test('Pipeline : ré-analyse J+0 d’une prévision résolue → nouvel id horodaté, ligne résolue intacte ; prévision ouverte → upsert idempotent cohérent', async () => {
  const { ctx, tmp } = await makeCtx();
  try {
    const run1 = await ctx.pipeline.runForCompany('SAN.PA', { horizon: '3M' });
    const id1 = run1.forecast.id;
    assert.match(id1, /^fc_\d{4}-\d{2}-\d{2}_SAN_PA$/, 'Première analyse du jour : identifiant quotidien canonique');

    // Ré-analyse à J+0 sur prévision OUVERTE : même id (idempotent) et colonnes d'en-tête rafraîchies
    const run1b = await ctx.pipeline.runForCompany('SAN.PA', { horizon: '6M' });
    assert.equal(run1b.forecast.id, id1);
    const rowOpen = ctx.db.prepare('SELECT horizon, target_date FROM forecasts WHERE id = ?').get(id1);
    assert.equal(rowOpen.horizon, '6M', 'horizon mis à jour lors du upsert');
    assert.equal(rowOpen.target_date, run1b.forecast.target_date, 'target_date mise à jour lors du upsert');
    assert.equal(ctx.db.prepare("SELECT COUNT(*) AS c FROM forecasts WHERE ticker = 'SAN.PA' AND issued_at LIKE ?", ).get(`${run1.forecast.issued_at.slice(0, 10)}%`).c, 1);

    // Résolution puis ré-analyse le même jour : la ligne résolue doit rester intacte
    await resolveForecast(ctx.db, ctx.vault, id1, run1.forecast.p50 * 0.7);
    const resolvedBefore = ctx.db.prepare('SELECT id, status, p50, horizon, target_date, error_pct, outcome_price FROM forecasts WHERE id = ?').get(id1);
    assert.equal(resolvedBefore.status, 'resolved');

    const run2 = await ctx.pipeline.runForCompany('SAN.PA', { horizon: '1M' });
    assert.notEqual(run2.forecast.id, id1, 'Un nouvel identifiant est frappé pour ne pas écraser la prévision résolue');
    assert.match(run2.forecast.id, new RegExp(`^${id1}_\\d{6}`));
    assert.equal(run2.recommendation.forecast_id, run2.forecast.id);

    const resolvedAfter = ctx.db.prepare('SELECT id, status, p50, horizon, target_date, error_pct, outcome_price FROM forecasts WHERE id = ?').get(id1);
    assert.deepEqual({ ...resolvedAfter }, { ...resolvedBefore }, 'La prévision résolue est intangible (p50, horizon, target_date, error_pct)');

    const newRows = ctx.db.prepare("SELECT id, status FROM forecasts WHERE ticker = 'SAN.PA' AND issued_at LIKE ?").all(`${run2.forecast.issued_at.slice(0, 10)}%`);
    assert.equal(newRows.length, 2, 'Deux lignes distinctes : la résolue et la nouvelle ouverte');
    assert.ok(newRows.some((r) => r.id === run2.forecast.id && r.status === 'open'));

    // La recommandation liée à la prévision résolue n’est pas non plus écrasée
    const recoOld = ctx.db.prepare('SELECT id, forecast_id FROM recommendations WHERE id = ?').get(run1.recommendation.id);
    assert.equal(recoOld.forecast_id, id1);
    assert.notEqual(run2.recommendation.id, run1.recommendation.id);

    // Notes vault distinctes (pas de collision de nom de fichier)
    const fcNotes = fs.readdirSync(path.join(tmp, 'vault', '05_Previsions')).filter((f) => f.startsWith(`FC--${run1.forecast.issued_at.slice(0, 10)}--SAN.PA--`));
    assert.equal(fcNotes.length, 2, 'deux prévisions du même jour ont des noms distincts et stables');
    assert.ok(fcNotes.some((f) => fs.readFileSync(path.join(tmp, 'vault', '05_Previsions', f), 'utf8').includes(`id: ${id1}`)));
    assert.ok(fcNotes.some((f) => fs.readFileSync(path.join(tmp, 'vault', '05_Previsions', f), 'utf8').includes(`id: ${run2.forecast.id}`)));
  } finally {
    ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 5. Scheduler : tous les jobs déclarés sont planifiés ; timeoutMs appliqué ; job_runs borné
// ---------------------------------------------------------------------------
test('Scheduler : start() planifie les 30 jobs, le timeout conserve le verrou jusqu’à la fin et job_runs reste borné', async () => {
  const { ctx, tmp } = await makeCtx();
  const spec = JOB_SPECS.find((s) => s.name === 'healthcheck');
  const originalTimeout = spec.timeoutMs;
  try {
    ctx.scheduler.start();
    assert.equal(ctx.scheduler.timers.length, JOB_SPECS.length, 'Chaque JOB_SPECS doit avoir un timer');
    ctx.scheduler.stop();
    assert.equal(ctx.scheduler.timers.length, 0);

    spec.timeoutMs = 40;
    let finish;
    const gate = new Promise((resolve) => { finish = resolve; });
    const out = await ctx.scheduler.runJob('healthcheck', { customHandler: () => gate });
    assert.equal(out.status, 'failed');
    assert.match(out.error || '', /timeout exceeded.*lock kept/);
    assert.equal(ctx.db.prepare("SELECT COUNT(*) AS c FROM job_locks WHERE job = 'healthcheck'").get().c, 1, 'verrou conservé tant que le handler tourne');
    finish();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(ctx.db.prepare("SELECT COUNT(*) AS c FROM job_locks WHERE job = 'healthcheck'").get().c, 0, 'verrou libéré après la fin réelle');

    // Historique borné par job
    for (let i = 0; i < 230; i++) {
      await ctx.scheduler.runJob('healthcheck', { customHandler: async () => ({ rows: 0 }) });
    }
    const kept = ctx.db.prepare("SELECT COUNT(*) AS c FROM job_runs WHERE job = 'healthcheck'").get().c;
    assert.ok(kept <= 200, `job_runs borné (${kept} ≤ 200)`);
  } finally {
    spec.timeoutMs = originalTimeout;
    ctx.scheduler.stop();
    ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Scheduler: runs started in the same millisecond never share an identifier', async (t) => {
  const { ctx, tmp } = await makeCtx();
  try {
    const now = Date.now(); t.mock.method(Date, 'now', () => now);
    const ids = new Set(); for (let i = 0; i < 1200; i += 1) ids.add((await ctx.scheduler.runJob('healthcheck', { customHandler: async () => ({ rows: 0 }) })).id);
    assert.equal(ids.size, 1200);
  } finally { ctx.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------
// 6. Circuit breaker : HALF_OPEN ne laisse passer qu'une sonde
// ---------------------------------------------------------------------------
test('Circuit breaker : en HALF_OPEN, un seul appel sonde passe, les autres reçoivent CIRCUIT_OPEN', async () => {
  const br = new CircuitBreaker('t', { failureThreshold: 2, openDurationMs: 0 });
  for (let i = 0; i < 2; i++) {
    await assert.rejects(br.execute(async () => { throw new Error('down'); }));
  }
  assert.equal(br.state, 'OPEN');

  let release;
  const slow = new Promise((r) => { release = r; });
  const probe = br.execute(async () => { await slow; return 'ok'; });
  await new Promise((r) => setImmediate(r)); // laisse la sonde s'installer
  assert.equal(br.state, 'HALF_OPEN');
  await assert.rejects(br.execute(async () => 'x'), (e) => e.code === 'CIRCUIT_OPEN');

  release();
  assert.equal(await probe, 'ok');
  assert.equal(br.state, 'CLOSED');
  assert.equal(await br.execute(async () => 'again'), 'again');
});

// ---------------------------------------------------------------------------
// 7. HTTP : X-Forwarded-For ignoré par défaut, NaN → 400, jobs en échec → 500, référence d’accès à 6 chiffres
// ---------------------------------------------------------------------------
test('API : rate-limit non contournable par X-Forwarded-For, outcome_price invalide → 400, job failed → 500, seaux de rate-limit évacués', async () => {
  const { ctx, tmp } = await makeCtx();
  const { server, base } = await listen(ctx);
  try {
    // 5 demandes d'accès depuis 5 « IP » forgées différentes → la 6e est en 429 (même IP socket réelle)
    for (let i = 0; i < 5; i++) {
      const res = await postJson(base, '/api/v1/access-requests', {
        prenom: 'Claire', nom: 'Martin', email: `c${i}@x.fr`, profil: 'particulier', objectif: 'Test', rgpd: true,
      }, { 'X-Forwarded-For': `10.0.0.${i}` });
      assert.equal(res.status, 201, `requête ${i + 1} acceptée`);
      const body = await res.json();
      assert.match(body.reference, new RegExp(`^ACC-${new Date().getFullYear()}-\\d{6}$`));
    }
    const spoof = await postJson(base, '/api/v1/access-requests', {
      prenom: 'Claire', nom: 'Martin', email: 'c9@x.fr', profil: 'particulier', objectif: 'Test', rgpd: true,
    }, { 'X-Forwarded-For': '10.0.0.99' });
    assert.equal(spoof.status, 429, 'Un X-Forwarded-For différent ne doit pas créer un nouveau seau');

    // Seaux périmés évacués
    for (let i = 0; i < 600; i++) ctx.security.rateBuckets.set(`stale:${i}`, [Date.now() - 10 * 60 * 1000]);
    assert.ok(ctx.security.rateBuckets.size >= 600);
    ctx.security.checkRateLimit('fresh', { maxRequests: 5, windowMs: 60_000 });
    assert.ok(ctx.security.rateBuckets.size < 600, 'les seaux expirés sont supprimés');

    // Résolution Discord avec outcome_price non numérique → 400 (avant : 200 + ligne corrompue)
    const ing = ingestDiscordMessage(ctx.db, {
      raw_text: 'Achat $TTE.PA à 61€, cible 70€.', author: 'http_tester', source_slug: 'value-dividendes-fr', posted_at: '2026-11-28T10:00:00Z',
    }, { knownTickers: ['TTE.PA'] });
    const adminAuth = { Authorization: `Bearer ${ctx.config.defaultAdminApiKey}` };
    const badRes = await postJson(base, `/api/v1/discord/forecasts/${ing.forecast.id}/resolve`, { outcome_price: 'abc' }, adminAuth);
    assert.equal(badRes.status, 400);
    assert.equal(ctx.db.prepare('SELECT status FROM discord_forecasts WHERE id = ?').get(ing.forecast.id).status, 'open');

    // Ingestion Discord malformée → 422 et non 500
    const badIngest = await postJson(base, '/api/v1/discord/ingest', { raw_text: 'Achat $AIR.PA à 172€', author: 'x', source_slug: 'inconnue' }, adminAuth);
    assert.equal(badIngest.status, 422);

    // Job en échec (retries épuisés) → HTTP 500, pas 200
    ctx.scheduler.handlers.integrity_check = async () => { throw new Error('boom'); };
    const jobRes = await postJson(base, '/api/v1/jobs/integrity_check/run', {}, { Authorization: `Bearer ${ctx.config.defaultAdminApiKey}` });
    assert.equal(jobRes.status, 500);
    const jobBody = await jobRes.json();
    assert.equal(jobBody.status, 'failed');
    assert.match(jobBody.error, /sensitive details hidden/);
    assert.doesNotMatch(jobBody.error, /boom/);
  } finally {
    server.close();
    ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 8. Configuration : .env chargé sans écraser l'environnement existant
// ---------------------------------------------------------------------------
test('Config : loadDotEnv lit le fichier, définit les variables absentes, n’écrase pas celles déjà définies', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-env-'));
  try {
    const envPath = path.join(tmp, '.env');
    fs.writeFileSync(envPath, 'AEGIS_TEST_NEW_VAR=from-dotenv\nAEGIS_TEST_KEEP=from-dotenv\n', 'utf8');
    process.env.AEGIS_TEST_KEEP = 'from-environment';
    assert.equal(loadDotEnv(envPath), true);
    assert.equal(process.env.AEGIS_TEST_NEW_VAR, 'from-dotenv');
    assert.equal(process.env.AEGIS_TEST_KEEP, 'from-environment', 'une variable déjà définie ne doit pas être écrasée');
    assert.equal(loadDotEnv(path.join(tmp, 'absent.env')), false, 'fichier absent → false, sans exception');
    delete process.env.AEGIS_TEST_NEW_VAR;
    delete process.env.AEGIS_TEST_KEEP;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Config : AEGIS_IGNORE_DOTENV=1 isole les exécutions du .env racine, un chemin explicite reste chargé', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-env-'));
  const previous = process.env.AEGIS_IGNORE_DOTENV;
  try {
    process.env.AEGIS_IGNORE_DOTENV = '1';
    assert.equal(loadDotEnv(), false, 'chargement implicite du .env racine désactivé');
    const envPath = path.join(tmp, '.env');
    fs.writeFileSync(envPath, 'AEGIS_TEST_EXPLICIT=ok\n', 'utf8');
    assert.equal(loadDotEnv(envPath), true, 'un chemin explicite reste chargé');
    assert.equal(process.env.AEGIS_TEST_EXPLICIT, 'ok');
    delete process.env.AEGIS_TEST_EXPLICIT;
  } finally {
    if (previous === undefined) delete process.env.AEGIS_IGNORE_DOTENV; else process.env.AEGIS_IGNORE_DOTENV = previous;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 9. Serveur MCP stdio : clé API obligatoire, notifications ignorées
// ---------------------------------------------------------------------------
test('MCP stdio : sans AEGIS_API_KEY → code 2 ; avec clé → initialize + tools/list répondus, notification ignorée', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-mcp-'));
  const env = {
    ...process.env,
    DB_PATH: path.join(tmp, 'mcp.db'),
    OBSIDIAN_VAULT_PATH: path.join(tmp, 'vault'),
    VAULT_BACKUP_DIR: path.join(tmp, 'bk'),
    ENABLE_SCHEDULER: 'false',
  };
  delete env.AEGIS_API_KEY;
  const script = path.join(REPO_ROOT, 'src', 'mcp', 'server.js');

  const noKey = spawn(process.execPath, [script], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const noKeyCode = await new Promise((resolve) => noKey.on('exit', resolve));
  assert.equal(noKeyCode, 2, 'Le serveur MCP doit refuser de démarrer sans clé');
  assert.equal(fs.existsSync(path.join(tmp, 'mcp.db')), false, 'aucune base ne doit être créée sans clé');
  assert.equal(fs.existsSync(path.join(tmp, 'vault')), false, 'aucun vault ne doit être écrit sans clé');

  const badKey = spawn(process.execPath, [script], { env: { ...env, AEGIS_API_KEY: 'mrd_cle_invalide' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const badKeyCode = await new Promise((resolve) => badKey.on('exit', resolve));
  assert.equal(badKeyCode, 2, 'une clé inconnue doit être refusée avant bootstrap');
  assert.equal(fs.existsSync(path.join(tmp, 'mcp.db')), false, 'une clé invalide ne doit pas créer la base');

  const withKey = spawn(process.execPath, [script], { env: { ...env, AEGIS_API_KEY: process.env.DEFAULT_ADMIN_API_KEY }, stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = [];
  // One answer per line: a piece of the output can stop in the middle of an answer.
  readline.createInterface({ input: withKey.stdout }).on('line', (line) => { if (line) lines.push(line); });
  const send = (obj) => withKey.stdin.write(`${JSON.stringify(obj)}\n`);
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_open_forecasts', arguments: {} } });
  const deadline = Date.now() + 20_000;
  while (lines.length < 3 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 50));
  }
  const ended = new Promise((resolve) => { withKey.once('exit', resolve); }); withKey.kill(); await ended; // Windows removes no file that is still open
  fs.rmSync(tmp, { recursive: true, force: true });

  const parsed = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const ids = parsed.map((m) => m.id);
  assert.deepEqual(ids, [1, 2, 3], 'exactement une réponse par requête, aucune pour la notification');
  assert.equal(parsed[0].result.serverInfo.name, 'aegis-mcp');
  assert.equal(parsed[1].result.tools.length, 27);
  assert.ok(Array.isArray(parsed[2].result?.content), 'tools/call renvoie un résultat content[]');
});
