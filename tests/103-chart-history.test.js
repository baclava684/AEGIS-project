import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { ROOT_DIR } from '../src/config.js';
import { renderLiveAppHtml } from '../src/web/appHtml.js';
import { vendorAssetPath, vendorAssetsStatus, resetVendorCache } from '../src/web/vendorAssets.js';
import { daysAgo } from './helpers/days.js';

async function withServer(fn) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-chart-'));
  const ctx = await createAppContext({
    startScheduler: false,
    silentLogs: true,
    configOverrides: { dbPath: path.join(tmp, 'app.db'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'bk'), enableLiveFetch: false, seedDemoData: true, enableScheduler: false },
  });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await fn(`http://127.0.0.1:${server.address().port}`, ctx);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('Graphique : bibliothèque vendorisée servie en même origine, empreinte du manifeste vérifiée, version dans l’URL', async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'vendor', 'lightweight-charts', 'manifest.json'), 'utf8'));
  const body = fs.readFileSync(path.join(ROOT_DIR, 'vendor', 'lightweight-charts', manifest.file));
  assert.equal(crypto.createHash('sha256').update(body).digest('hex'), manifest.sha256, 'manifeste à jour');
  assert.equal(manifest.license, 'Apache-2.0');
  assert.ok(fs.existsSync(path.join(ROOT_DIR, 'vendor', 'lightweight-charts', 'LICENSE')));
  assert.match(fs.readFileSync(path.join(ROOT_DIR, 'vendor', 'lightweight-charts', 'NOTICE'), 'utf8'), /TradingView/);
  assert.equal(vendorAssetPath('lightweight-charts'), `/vendor/lightweight-charts-${manifest.version}.js`);
  assert.deepEqual(vendorAssetsStatus().map((s) => [s.name, s.integrity_ok]), [['lightweight-charts', true]]);
  // Le shell de l'application annonce le chemin local (aucun CDN).
  const html = renderLiveAppHtml({ initialRoute: '/', nonce: 'n' });
  assert.match(html, new RegExp(`"chartLib":"/vendor/lightweight-charts-${manifest.version.replace(/\./g, '\\.')}\\.js"`));
  assert.doesNotMatch(html, /unpkg|jsdelivr|cdnjs/);

  await withServer(async (base) => {
    const ok = await fetch(`${base}${vendorAssetPath('lightweight-charts')}`);
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('content-type'), /javascript/);
    assert.match(ok.headers.get('cache-control'), /immutable/);
    assert.equal(Buffer.from(await ok.arrayBuffer()).length, body.length);
    assert.equal((await fetch(`${base}/vendor/lightweight-charts-0.0.1.js`)).status, 404, 'version inconnue');
    assert.equal((await fetch(`${base}/vendor/autre-1.0.0.js`)).status, 404, 'bibliothèque non déclarée');
  });
});

test('Graphique : fichier altéré → 503, jamais servi', async () => {
  const file = path.join(ROOT_DIR, 'vendor', 'lightweight-charts', 'manifest.json');
  const original = fs.readFileSync(file, 'utf8');
  try {
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(original), sha256: '0'.repeat(64) }));
    resetVendorCache();
    await withServer(async (base) => {
      const res = await fetch(`${base}${vendorAssetPath('lightweight-charts')}`);
      assert.equal(res.status, 503);
      assert.doesNotMatch(await res.text(), /LightweightCharts/);
    });
  } finally {
    fs.writeFileSync(file, original);
    resetVendorCache();
  }
});

test('Historique OHLCV : plages, tri croissant, valeurs inconnues à null, validation des paramètres', async () => {
  await withServer(async (base, ctx) => {
    const ticker = ctx.db.prepare('SELECT ticker FROM quotes_daily GROUP BY ticker ORDER BY COUNT(*) DESC LIMIT 1').get().ticker;
    const max = await (await fetch(`${base}/api/v1/companies/${encodeURIComponent(ticker)}/history?range=max`)).json();
    assert.equal(max.ticker, ticker);
    assert.ok(max.count > 0 && max.count === max.bars.length);
    for (let i = 1; i < max.bars.length; i += 1) assert.ok(max.bars[i - 1].date < max.bars[i].date, 'dates strictement croissantes');
    assert.ok(max.bars.every((b) => b.close > 0 && [b.open, b.high, b.low].every((v) => v === null || v > 0)), 'jamais de 0 à la place d’une valeur manquante');
    assert.equal(max.from, max.bars[0].date);

    // Une barre au cours d'ouverture inconnu (0 en base) est renvoyée à null.
    const last = max.bars.at(-1);
    ctx.db.prepare('UPDATE quotes_daily SET open = 0 WHERE ticker = ? AND date = ?').run(ticker, last.date);
    const short = await (await fetch(`${base}/api/v1/companies/${encodeURIComponent(ticker)}/history?range=3m`)).json();
    assert.ok(short.count <= max.count);
    assert.equal(short.bars.at(-1).open, null);
    assert.ok(short.from >= max.from);

    const defaults = await (await fetch(`${base}/api/v1/companies/${encodeURIComponent(ticker)}/history`)).json();
    assert.equal(defaults.range, '1y');
    assert.equal((await fetch(`${base}/api/v1/companies/${encodeURIComponent(ticker)}/history?range=20y`)).status, 400);
    assert.equal((await fetch(`${base}/api/v1/companies/INCONNU.XX/history`)).status, 404);
    assert.equal((await fetch(`${base}/api/v1/companies/${encodeURIComponent('a b<')}/history`)).status, 400);
  });
});

test('Chart: "3 months" are the last three months of prices, even when the last price is old', async () => {
  await withServer(async (base, ctx) => {
    // Last price 200 days ago: counted from today, the ranges of 3 and 6 months were empty.
    ctx.db.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, source, created, updated) VALUES ('old', 'OLD.PA', 'Old', 'x', 'FR', 'EUR', 'test', 'x', 'x')").run();
    const insert = ctx.db.prepare("INSERT INTO quotes_daily (id, ticker, date, close, source, created, updated) VALUES (?, 'OLD.PA', ?, 10, 'test', 'x', 'x')");
    for (let age = 200; age < 700; age += 1) insert.run(`old_${age}`, daysAgo(age));
    const read = async (range) => (await fetch(`${base}/api/v1/companies/OLD.PA/history?range=${range}`)).json();
    for (const [range, days] of [['3m', 92], ['6m', 183], ['1y', 366]]) {
      const { from, to, count } = await read(range);
      assert.deepEqual([range, from, to, count], [range, daysAgo(200 + days), daysAgo(200), days + 1]);
    }
    assert.equal((await read('max')).count, 500);
    ctx.db.prepare("DELETE FROM quotes_daily WHERE ticker = 'OLD.PA'").run();
    assert.deepEqual([(await read('3m')).count, (await read('3m')).from], [0, null]);
  });
});

test('Facteurs Alpha158 : instantané de la dernière étude, motifs explicites sinon, aucune valeur inventée', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-factors-'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-factors-app-'));
  const ctx = await createAppContext({
    startScheduler: false, silentLogs: true,
    configOverrides: { dbPath: path.join(tmp, 'app.db'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'bk'), enableLiveFetch: false, seedDemoData: true, enableScheduler: false, researchArtifactsDir: dir },
  });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await (await fetch(`${base}/api/v1/companies/AIR.PA/factors`)).json()).reason, 'no_study');
    fs.writeFileSync(path.join(dir, 'alpha158-ic-2026-01-02.json'), '{pas du json');
    assert.equal((await (await fetch(`${base}/api/v1/companies/AIR.PA/factors`)).json()).reason, 'unreadable_study');
    const study = {
      generated_at: '2026-12-21T00:00:00Z', protocol: { start: '2023-12-18', end: '2026-12-18', horizon_sessions: 5 }, universe: { tickers: 3 },
      factors: [{ factor: 'STD60', rank_ic_mean: -0.06, t_stat: -8 }, { factor: 'MIN5', rank_ic_mean: 0.06, t_stat: 10 }],
      snapshot: { date: '2026-12-18', factors: ['MIN5', 'STD60'], percentiles: { 'AIR.PA': { MIN5: 45.3, STD60: 13.4 } } },
      limitations: ['Biais du survivant.'],
    };
    fs.writeFileSync(path.join(dir, 'alpha158-ic-2026-12-18.json'), JSON.stringify(study));
    const ok = await (await fetch(`${base}/api/v1/companies/AIR.PA/factors`)).json();
    assert.equal(ok.available, true);
    assert.deepEqual(ok.factors.map((f) => [f.factor, f.percentile, f.favorable_extreme]), [['MIN5', 45.3, 'high'], ['STD60', 13.4, 'low']]);
    assert.equal(ok.study.universe, 3);
    assert.deepEqual(ok.study.limitations, ['Biais du survivant.']);
    const absent = await (await fetch(`${base}/api/v1/companies/MC.PA/factors`)).json();
    assert.equal(absent.available, false);
    assert.equal(absent.reason, 'ticker_not_in_snapshot');
    assert.equal((await fetch(`${base}/api/v1/companies/${encodeURIComponent('<x>')}/factors`)).status, 400);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
