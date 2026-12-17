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
    enableLiveFetch: false,
    // Parcours E2E déterministe hors réseau : le jeu de démonstration sert ici de jeu d'essai explicite.
    seedDemoData: true,
    enableLlm: false,
    enableScheduler: false,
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

  for (const route of ['/api/v1/political','/api/v1/movers','/api/v1/cross-ref/AIR.PA']) {
    const response = await fetch(`${base}${route}`);
    assert.equal(response.status,200,route);
    const body = await response.json();
    assert.ok(body);
  }
  assert.equal((await (await fetch(`${base}/api/v1/movers`)).json()).coverage.comparable,0);

  // 4. Lancement d'une prévision temps réel via pipeline (lecture vault -> forecast -> reco)
  //    Toute écriture exige une clé scoppée : 401 sans clé, 201 avec la clé admin.
  const analyzeBody = JSON.stringify({ horizon: '3M' });
  const noAuth = await fetch(`${base}/api/v1/companies/AIR.PA/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: analyzeBody,
  });
  assert.equal(noAuth.status, 401);
  const adminAuth = { 'Content-Type': 'application/json', Authorization: `Bearer ${ctx.config.defaultAdminApiKey}` };
  const secDiagnosticPath = '/api/v1/admin/insider/observations';
  assert.equal((await fetch(`${base}${secDiagnosticPath}`)).status, 401);
  const secDiagnosticResponse = await fetch(`${base}${secDiagnosticPath}`, { headers: adminAuth });
  assert.equal(secDiagnosticResponse.status, 200);
  const secDiagnostic = await secDiagnosticResponse.json();
  assert.equal(secDiagnostic.coverage.complete_market_coverage, false);
  assert.equal(secDiagnostic.coverage.scanned, 0);
  assert.deepEqual(secDiagnostic.data, []);
  const analyzeRes = await fetch(`${base}/api/v1/companies/AIR.PA/analyze`, {
    method: 'POST',
    headers: adminAuth,
    body: analyzeBody,
  });
  assert.equal(analyzeRes.status, 201);
  const analyzed = await analyzeRes.json();
  assert.equal(analyzed.artifacts.stages.context.vault_read, true);
  assert.ok(analyzed.forecast.p10 < analyzed.forecast.p50 && analyzed.forecast.p50 < analyzed.forecast.p90);
  assert.ok(analyzed.recommendation.invalidation_level);

  // 5. Liste des prévisions + calibration
  const fcs = await (await fetch(`${base}/api/v1/forecasts`)).json();
  assert.ok(fcs.scorecard.n_resolved >= 30);
  assert.equal(fcs.scorecard.n_verified, 0, 'Le seed est une démonstration, pas un historique attesté');
  assert.equal(fcs.scorecard.brier_mean, null, 'Aucun Brier réel inventé à partir du seed');

  // 6. Rapports hebdomadaires
  const reps = await (await fetch(`${base}/api/v1/reports`)).json();
  assert.ok(reps.reports.length >= 1);
  assert.ok(reps.reports[0].word_count >= 1200);

  // 7. Santé /health, en-têtes de sécurité + SEO
  const healthRes = await fetch(`${base}/health`);
  assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(healthRes.headers.get('x-frame-options'), 'DENY');
  const health = await healthRes.json();
  assert.equal(health.status, 'ok');
  assert.equal(health.db, 'ok');
  assert.equal(health.vault.integrity, 'ok');

  // 8. Pages SPA (shell + code client) et 404 réel
  for (const route of ['/analyses', '/insider', '/politique', '/movers', '/cross-ref', '/cross-ref/AIR.PA', '/recherche', '/journal', '/methode', '/acces', '/styleguide', '/admin', '/settings', '/parametres', '/status']) {
    assert.equal((await fetch(`${base}${route}`)).status, 200, `route ${route}`);
  }
  assert.equal((await fetch(`${base}/inconnu`)).status, 404);
  const appJs = await fetch(`${base}/app.js`);
  assert.equal(appJs.status, 200);
  assert.match(appJs.headers.get('content-type'), /javascript/);

  // 9. Journal : création authentifiée -> DB + note vault
  const postRes = await fetch(`${base}/api/v1/journal`, {
    method: 'POST',
    headers: adminAuth,
    body: JSON.stringify({
      title: 'Smoke — lecture du carnet de commandes',
      body_md: '## Carnet\n\n' + 'Le carnet de commandes constitue un indicateur avancé de la visibilité du chiffre d’affaires. '.repeat(3),
      tags: ['smoke'],
    }),
  });
  assert.equal(postRes.status, 201);
  const post = await postRes.json();
  assert.equal(post.vault.queued, false);
  assert.ok(fs.existsSync(path.join(tmp, 'vault', '15_Journal', `POST--${post.post.slug}.md`)));
  assert.equal((await (await fetch(`${base}/api/v1/journal/${post.post.slug}`)).json()).post.title, 'Smoke — lecture du carnet de commandes');

  // 10. Administration : approbation d'une demande d'accès -> clé à moindre privilège
  const reqRes = await fetch(`${base}/api/v1/access-requests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prenom: 'Smoke', nom: 'Test', email: 'smoke@meridien.local', profil: 'particulier', objectif: 'Vérification de bout en bout', rgpd: true }),
  });
  assert.equal(reqRes.status, 201);
  const reference = (await reqRes.json()).reference;
  assert.match(reference, /^ACC-\d{4}-\d{6}$/);
  const approve = await fetch(`${base}/api/v1/admin/access-requests/${reference}/approve`, { method: 'POST', headers: adminAuth, body: '{}' });
  assert.equal(approve.status, 200);
  const granted = (await approve.json()).api_key;
  assert.deepEqual(granted.scopes, ['read:data', 'read:vault']);
  assert.equal((await fetch(`${base}/api/v1/overview`, { headers: { Authorization: `Bearer ${granted.key}` } })).status, 200);
  assert.equal((await fetch(`${base}/api/v1/admin/api-keys`, { headers: { Authorization: `Bearer ${granted.key}` } })).status, 403);

  const robots = await (await fetch(`${base}/robots.txt`)).text();
  assert.ok(robots.includes('Disallow: /styleguide'));
  const sitemap = await (await fetch(`${base}/sitemap.xml`)).text();
  assert.ok(sitemap.includes('/analyses/AIR.PA'));

  console.log('Smoke E2E OK :', JSON.stringify({
    routes_checked: ['/insider', '/politique', '/movers', '/cross-ref', '/cross-ref/AIR.PA', '/recherche', '/', '/meridien.html', '/analyses/AIR.PA', '/journal', '/methode', '/acces', '/styleguide', '/admin', '/settings', '/parametres', '/app.js', '/inconnu (404)',
      '/api/v1/companies/AIR.PA/analyze (401 puis 201)', '/api/v1/forecasts', '/api/v1/reports', '/api/v1/journal', '/api/v1/admin/access-requests', '/api/v1/admin/insider/observations (401 puis 200)', '/health', '/robots.txt', '/sitemap.xml'],
    vault_read_before_forecast: analyzed.artifacts.stages.context.vault_read,
    forecast_p50: analyzed.forecast.p50,
    weekly_report_words: reps.reports[0].word_count,
    brier_mean: fcs.scorecard.brier_mean,
    health_status: health.status,
    journal_vault_note: `15_Journal/POST--${post.post.slug}.md`,
    access_reference: reference,
  }, null, 2));
} finally {
  server.close();
  ctx.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
