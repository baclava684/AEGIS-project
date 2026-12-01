import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-smoke-'));
const ctx = await createAppContext({
  startScheduler: false,
  silentLogs: true,
  configOverrides: {
    dbPath: path.join(tmp, 'smoke.db'),
    vaultPath: path.join(tmp, 'vault'),
    vaultBackupDir: path.join(tmp, 'backups'),
  },
});

const server = createHttpServer(ctx);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

try {
  // 1. Accueil live app
  const home = await fetch(`${base}/`);
  assert.equal(home.status, 200);
  const homeHtml = await home.text();
  assert.ok(homeHtml.includes('Méridien'));

  // 2. LIVRABLE A (meridien.html)
  const landing = await fetch(`${base}/meridien.html`);
  assert.equal(landing.status, 200);
  assert.ok((await landing.text()).includes('LANDING_VARIANT : 1'));

  // 3. Fiche entreprise AIR.PA
  const fichePage = await fetch(`${base}/analyses/AIR.PA`);
  assert.equal(fichePage.status, 200);
  const ficheApi = await (await fetch(`${base}/api/v1/companies/AIR.PA`)).json();
  assert.equal(ficheApi.company.ticker, 'AIR.PA');
  assert.ok(ficheApi.dividends.length > 0);
  assert.ok(ficheApi.vault_context.total_related_notes > 0);

  // 4. Lancement d'une prévision temps réel via pipeline (lecture vault -> forecast -> reco)
  const analyzeRes = await fetch(`${base}/api/v1/companies/AIR.PA/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ horizon: '3M' }),
  });
  assert.equal(analyzeRes.status, 201);
  const analyzed = await analyzeRes.json();
  assert.equal(analyzed.artifacts.stages.context.vault_read, true);
  assert.ok(analyzed.forecast.p10 < analyzed.forecast.p50 && analyzed.forecast.p50 < analyzed.forecast.p90);
  assert.ok(analyzed.recommendation.invalidation_level);

  // 5. Liste des prévisions + calibration
  const fcs = await (await fetch(`${base}/api/v1/forecasts`)).json();
  assert.ok(fcs.scorecard.n_resolved >= 30);
  assert.ok(typeof fcs.scorecard.brier_mean === 'number');

  // 6. Rapports hebdomadaires
  const reps = await (await fetch(`${base}/api/v1/reports`)).json();
  assert.ok(reps.reports.length >= 1);
  assert.ok(reps.reports[0].word_count >= 1200);

  // 7. Santé /health + SEO
  const health = await (await fetch(`${base}/health`)).json();
  assert.equal(health.status, 'ok');
  assert.equal(health.db, 'ok');
  assert.equal(health.vault.integrity, 'ok');

  const robots = await (await fetch(`${base}/robots.txt`)).text();
  assert.ok(robots.includes('Disallow: /styleguide'));
  const sitemap = await (await fetch(`${base}/sitemap.xml`)).text();
  assert.ok(sitemap.includes('/analyses/AIR.PA'));

  console.log('Smoke E2E OK :', JSON.stringify({
    routes_checked: ['/', '/meridien.html', '/analyses/AIR.PA', '/api/v1/companies/AIR.PA/analyze', '/api/v1/forecasts', '/api/v1/reports', '/health', '/robots.txt', '/sitemap.xml'],
    vault_read_before_forecast: analyzed.artifacts.stages.context.vault_read,
    forecast_p50: analyzed.forecast.p50,
    weekly_report_words: reps.reports[0].word_count,
    brier_mean: fcs.scorecard.brier_mean,
    health_status: health.status,
  }, null, 2));
} finally {
  server.close();
  ctx.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
