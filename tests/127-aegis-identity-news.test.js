import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { addCompany } from './helpers/market-fixture.js';
import { MARK, resolveBrandName } from '../src/web/brand.js';
import { THEME_TOKENS } from '../src/web/styles.js';

test('Marque : un ancien nom ou un nom vide devient AEGIS, un nom choisi est respecté', () => {
  for (const v of [undefined, '', '  ', 'Méridien', 'MERIDIEN']) assert.equal(resolveBrandName(v), 'AEGIS');
  assert.equal(resolveBrandName('Desk Alpha'), 'Desk Alpha');
});

test('Marque : les fichiers SVG et la présentation partagent un seul tracé et les couleurs des thèmes', () => {
  const landing = fs.readFileSync('meridien.html', 'utf8');
  for (const [name, text] of [['favicon', fs.readFileSync('assets/icons/favicon.svg', 'utf8')], ['présentation', landing]]) assert.ok(text.includes(MARK.keel), name);
  assert.ok(landing.includes(`--bg-base:${THEME_TOKENS.dark['bg-base']};`) && landing.includes(`--bg-base:${THEME_TOKENS.light['bg-base']};`));
  assert.ok(!/M[ée]ridien/i.test(landing.replace(/meridien\.local|meridien_(?:theme|consent_v1)/g, '')), 'ancien nom absent de la présentation');
});

test('HTTP : police locale, chemins refusés, actualités sans ligne de démonstration, santé à jour après écriture', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-id-'));
  const ctx = await createAppContext({ startScheduler: false, skipSeed: true, skipBootstrapSync: true, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'bk') } });
  const server = createHttpServer(ctx);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const font = await fetch(`${base}/vendor/fonts/ibm-plex-sans-latin-400-normal.woff2`);
    assert.deepEqual([font.status, font.headers.get('content-type')], [200, 'font/woff2']);
    for (const p of ['/vendor/fonts/LICENSE', '/vendor/fonts/..%2f..%2fpackage.json', '/brand/outlines.json']) {
      const res = await fetch(base + p);
      assert.ok(res.status === 404 || (res.headers.get('content-type') || '').includes('text/html'), `${p} non servi`);
      assert.ok(!(await res.text()).includes('"dependencies"'));
    }

    const add = ctx.db.prepare("INSERT INTO news (id, date, title, source, url, summary, sentiment, tickers_json, sectors_json, impact, created, updated) VALUES (?, '2026-12-18', ?, ?, ?, '', 0, '[\"AIR.PA\"]', '[]', 'faible', '2026-12-18T10:00:00Z', '2026-12-18T10:00:00Z')");
    add.run('n1', 'Titre réel', 'gdelt', 'https://exemple.org/a');
    add.run('n2', 'Lien dangereux', 'gdelt', 'javascript:alert(1)');
    add.run('n3', 'Ligne fictive', 'demo_seed', 'https://exemple.org/c');
    const { total, news } = await (await fetch(`${base}/api/v1/news`)).json();
    assert.deepEqual([total, news.map((n) => n.id).sort()], [2, ['n1', 'n2']], 'la démonstration est exclue');
    assert.equal(news.find((n) => n.id === 'n2').url, null, 'schéma non http(s) retiré');

    // Le cache de provenance de /health suit toute écriture : la donnée de démonstration est vue aussitôt.
    assert.equal((await (await fetch(`${base}/health`)).json()).demo_data, false);
    addCompany(ctx.db, 'ZZZ.PA');
    ctx.db.prepare("INSERT INTO quotes_daily (id, ticker, date, open, high, low, close, volume, source, created, updated) VALUES ('q1', 'ZZZ.PA', '2026-12-18', 1, 1, 1, 1, 1, 'seed:demo', 'x', 'x')").run();
    assert.equal((await (await fetch(`${base}/health`)).json()).demo_data, true);
  } finally {
    await new Promise((r) => server.close(r));
    ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
