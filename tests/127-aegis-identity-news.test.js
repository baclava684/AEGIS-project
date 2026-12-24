import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { addCompany } from './helpers/market-fixture.js';
import { MARK } from '../src/web/brand.js';
import { THEME_TOKENS } from '../src/web/styles.js';
import { DEFAULT_LOCALE, I18N_CATALOG, normalizeLocale } from '../src/web/i18n.js';
import { VALUE_LABELS, displayValue } from '../src/valueLabels.js';
import { latestBySeries, macroSeriesKey } from '../src/engine/macroSnapshot.js';

test('Marque : la fenêtre s’appelle AEGIS, même si un ancien `.env` contient un autre nom', async (t) => {
  const before = process.env.BRAND_NAME; process.env.BRAND_NAME = 'Former Name';
  t.after(() => { if (before === undefined) delete process.env.BRAND_NAME; else process.env.BRAND_NAME = before; });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-name-')); t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const ctx = await createAppContext({ startScheduler: false, skipSeed: true, skipBootstrapSync: true, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'bk') } });
  const server = createHttpServer(ctx); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const page = await (await fetch(`http://127.0.0.1:${server.address().port}/`)).text();
    assert.match(page, /<title>AEGIS — /, 'title, shown by the taskbar'); assert.match(page, /<span>AEGIS<\/span>/, 'top left of the window');
    assert.doesNotMatch(page, /Former Name/);
  } finally { await new Promise((r) => server.close(r)); ctx.close(); }
});

test('Marque : les fichiers SVG et la présentation partagent un seul tracé et les couleurs des thèmes', () => {
  const landing = fs.readFileSync('aegis.html', 'utf8');
  for (const [name, text] of [['favicon', fs.readFileSync('assets/icons/favicon.svg', 'utf8')], ['présentation', landing]]) assert.ok(text.includes(MARK.keel), name);
  assert.ok(landing.includes(`--bg-base:${THEME_TOKENS.dark['bg-base']};`) && landing.includes(`--bg-base:${THEME_TOKENS.light['bg-base']};`));
  assert.match(landing, /<html lang="en"/);
  assert.match(landing, /<title>AEGIS/);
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

test('Language: English is the default, French stays selectable, unknown locales fall back to English', () => {
  assert.equal(DEFAULT_LOCALE, 'en');
  for (const v of [undefined, '', 'de-DE', 'en-GB']) assert.equal(normalizeLocale(v), 'en');
  for (const v of ['fr', 'fr-FR', 'fr_FR']) assert.equal(normalizeLocale(v), 'fr-FR');
});

test('Stored French values keep their value and get one label per language, shared by the server and the interface', () => {
  assert.equal(displayValue('Énergie'), 'Energy');
  assert.equal(displayValue('surveiller'), 'Watch');
  assert.equal(displayValue('custom sector'), 'custom sector', 'an unknown value is shown as is');
  assert.equal(displayValue(null), null);
  for (const [value, [fr, en]] of Object.entries(VALUE_LABELS)) {
    assert.deepEqual([I18N_CATALOG['fr-FR'][`value.${value}`], I18N_CATALOG.en[`value.${value}`]], [fr, en], value);
  }
});

test('Macro series: an observation stored under an earlier label does not duplicate its series', () => {
  assert.deepEqual(['ecb_yield_10y_2026-12-18', 'bls_cpi_u_2026-M11', 'wb_gdp_usa_2025', 'macro_bce_taux'].map(macroSeriesKey), ['ecb_yield_10y', 'bls_cpi_u', 'wb_gdp_usa', 'macro_bce_taux']);
  const rows = [
    { id: 'ecb_yield_10y_2026-12-17', indicator: 'Earlier label', period: '2026-12-17' },
    { id: 'ecb_yield_10y_2026-12-18', indicator: 'Current label', period: '2026-12-18' },
    { id: 'ecb_yield_2y_2026-12-18', indicator: 'Other series', period: '2026-12-18' },
  ];
  assert.deepEqual(latestBySeries(rows).map((r) => r.indicator), ['Current label', 'Other series']);
});
