import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';

async function makeCtx(extraConfig = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-api-'));
  const ctx = await createAppContext({
    startScheduler: false,
    silentLogs: true,
    skipBootstrapSync: true,
    skipRecovery: true,
    configOverrides: {
      dbPath: path.join(tmp, 'api.db'),
      vaultPath: path.join(tmp, 'vault'),
      vaultBackupDir: path.join(tmp, 'backups'),
      sessionSecret: 'test-secret-hardening',
      enableLiveFetch: false,
      enableLlm: false,
      enableScheduler: false,
      ...extraConfig,
    },
  });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { ctx, tmp, server, base: `http://127.0.0.1:${server.address().port}` };
}

function call(base, url, { method = 'GET', body, headers = {} } = {}) {
  return fetch(`${base}${url}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });
}

const ADMIN = (ctx) => ({ Authorization: `Bearer ${ctx.config.defaultAdminApiKey}` });

async function teardown({ ctx, tmp, server }) {
  await new Promise((resolve) => server.close(resolve));
  ctx.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// 1. En-têtes de sécurité, CSP à nonce, routes SPA et vrai 404
// ---------------------------------------------------------------------------
test('API : en-têtes de sécurité, CSP à nonce, routes SPA connues et 404 réel', async () => {
  const h = await makeCtx();
  try {
    const health = await call(h.base, '/health');
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('x-frame-options'), 'DENY');
    assert.equal(health.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(health.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.match(health.headers.get('permissions-policy'), /geolocation=\(\)/);
    assert.equal(health.headers.get('x-powered-by'), null);

    const page = await call(h.base, '/');
    assert.equal(page.status, 200);
    const csp = page.headers.get('content-security-policy');
    const nonce = csp.match(/'nonce-([^']+)'/)?.[1];
    assert.ok(nonce, 'CSP avec nonce attendu');
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /default-src 'self'/);
    const html = await page.text();
    assert.ok(html.includes(`<script nonce="${nonce}" src="/app.js" defer>`), 'le script doit porter le nonce de la réponse');
    assert.match(csp, /script-src 'self' 'nonce-/);
    assert.equal((html.match(/<script/g) || []).length, 3, 'configuration JSON, texts.js et app.js : aucun autre script');
    assert.ok(html.includes('id="app-config"'));

    const appJs = await call(h.base, '/app.js');
    assert.equal(appJs.status, 200);
    assert.match(appJs.headers.get('content-type'), /javascript/);
    const js = await appJs.text();
    assert.ok(!/localhost:|127\.0\.0\.1/.test(js), 'aucun hôte local codé en dur dans le code navigateur');

    for (const route of ['/analyses', '/analyses/AIR.PA', '/previsions', '/journal', '/methode', '/acces', '/styleguide', '/status', '/admin']) {
      const res = await call(h.base, route);
      assert.equal(res.status, 200, `route ${route}`);
    }
    const notFound = await call(h.base, '/nimporte-quoi');
    assert.equal(notFound.status, 404, 'une route inconnue ne doit plus renvoyer le tableau de bord');
    assert.equal(notFound.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.ok((await notFound.text()).includes('Page not found'));
    assert.equal((await call(h.base, '/styleguide')).headers.get('x-robots-tag'), 'noindex, nofollow');

    const landing = await call(h.base, '/aegis.html');
    assert.equal(landing.status, 200);
    assert.match(landing.headers.get('content-security-policy'), /script-src 'unsafe-inline'/);
    assert.match(landing.headers.get('content-security-policy'), /connect-src 'self'/);

    // Identité visuelle : favicon + icônes PWA servis en local, manifeste cohérent
    for (const [asset, type] of [['/favicon.ico', /image\/x-icon/], ['/favicon.svg', /image\/svg\+xml/],
      ['/icon-192.png', /image\/png/], ['/icon-512.png', /image\/png/], ['/apple-touch-icon.png', /image\/png/]]) {
      const res = await call(h.base, asset);
      assert.equal(res.status, 200, `asset ${asset}`);
      assert.match(res.headers.get('content-type'), type);
      assert.ok(Number(res.headers.get('content-length')) > 0);
    }
    const manifestRes = await call(h.base, '/manifest.webmanifest');
    assert.equal(manifestRes.status, 200);
    assert.match(manifestRes.headers.get('content-type'), /application\/manifest\+json/);
    const manifest = await manifestRes.json();
    assert.equal(manifest.start_url, '/');
    assert.ok(manifest.icons.some((i) => i.src.startsWith('/icon-512.png') && i.sizes === '512x512'));

    const robots = await (await call(h.base, '/robots.txt')).text();
    assert.match(robots, /Disallow: \/admin/);
    const sitemap = await (await call(h.base, '/sitemap.xml')).text();
    assert.match(sitemap, /\/journal/);
    assert.match(sitemap, /\/analyses\/AIR\.PA/);
  } finally {
    await teardown(h);
  }
});

// ---------------------------------------------------------------------------
// 1 bis. HEAD (RFC 7231) : mêmes en-têtes que GET, corps supprimé, Allow exact sur 405
// ---------------------------------------------------------------------------
test('HTTP : HEAD renvoie les mêmes en-têtes que GET sans corps ; Allow exact sur 405', async () => {
  const h = await makeCtx();
  try {
    for (const route of ['/', '/health', '/app.js', '/favicon.ico', '/aegis.html', '/sitemap.xml', '/api/v1/companies', '/inconnu']) for (const encoding of ['identity', 'gzip']) {
      // /health contains the time: its compressed length changes from one call to the next.
      if (route === '/health' && encoding === 'gzip') continue;
      const headers = { 'Accept-Encoding': encoding }; const label = `HEAD ${route} (${encoding})`;
      const head = await fetch(`${h.base}${route}`, { method: 'HEAD', headers });
      const get = await fetch(`${h.base}${route}`, { headers });
      assert.equal(head.status, get.status, `statut ${label}`);
      for (const name of ['content-type', 'content-length', 'content-encoding']) assert.equal(head.headers.get(name), get.headers.get(name), `${name} ${label}`);
      assert.equal(await head.text(), '', `corps vide attendu pour ${label}`);
    }
    const options = await fetch(`${h.base}/`, { method: 'OPTIONS' });
    assert.equal(options.status, 405);
    assert.equal(options.headers.get('allow'), 'GET, HEAD, POST');
    const put = await fetch(`${h.base}/`, { method: 'PUT' });
    assert.equal(put.status, 405);
    assert.equal(put.headers.get('allow'), 'GET, HEAD, POST');
  } finally {
    await teardown(h);
  }
});

// ---------------------------------------------------------------------------
// 1 ter. URL publique (SITE_URL) : sitemap, canonical et vitrine hors aegis.local
// ---------------------------------------------------------------------------
test('SEO : SITE_URL pilote sitemap, canonical et JSON-LD de la vitrine', async () => {
  const h = await makeCtx({ siteUrl: 'https://aegis.example' });
  try {
    const sitemap = await (await call(h.base, '/sitemap.xml')).text();
    assert.match(sitemap, /<loc>https:\/\/aegis\.example\/analyses\/AIR\.PA<\/loc>/);
    assert.ok(!sitemap.includes('aegis.local'), 'aucune origine de démonstration dans le sitemap');

    const home = await (await call(h.base, '/')).text();
    assert.match(home, /<link rel="canonical" href="https:\/\/aegis\.example\/">/);
    assert.match(home, /<meta property="og:url" content="https:\/\/aegis\.example\/">/);

    const analysis = await (await call(h.base, '/analyses/AIR.PA')).text();
    assert.match(analysis, /<link rel="canonical" href="https:\/\/aegis\.example\/analyses\/AIR\.PA">/);

    const admin = await (await call(h.base, '/admin')).text();
    assert.ok(!admin.includes('rel="canonical"'), 'pas de canonical sur une route noindex');

    const landing = await (await call(h.base, '/aegis.html')).text();
    assert.match(landing, /<link rel="canonical" href="https:\/\/aegis\.example\/">/);
    assert.ok(!landing.includes('https://aegis.local'), 'vitrine réécrite hors origine de démonstration');
  } finally {
    await teardown(h);
  }
});

test('SEO : sans SITE_URL, repli conservé sur l’origine de démonstration (développement)', async () => {
  const h = await makeCtx();
  try {
    const sitemap = await (await call(h.base, '/sitemap.xml')).text();
    assert.match(sitemap, /<loc>https:\/\/aegis\.local\/<\/loc>/);
    const home = await (await call(h.base, '/')).text();
    assert.ok(!home.includes('rel="canonical"'), 'pas de canonical sans URL publique déclarée');
    const landing = await (await call(h.base, '/aegis.html')).text();
    assert.match(landing, /<link rel="canonical" href="https:\/\/aegis\.local\/">/);
  } finally {
    await teardown(h);
  }
});

// ---------------------------------------------------------------------------
// 2. Authentification des écritures : 401 / 403 / OK, et mode démonstration explicite
// ---------------------------------------------------------------------------
test('API : toute écriture exige une clé scoppée (401 sans clé, 403 sans scope, 201 avec), sauf démo explicite', async () => {
  const h = await makeCtx();
  try {
    const { ctx, base } = h;
    // Sans bootstrap, le seed ne contient que des prévisions résolues : on produit une prévision ouverte
    const seedRun = await ctx.pipeline.runForCompany('AIR.PA');
    const openFc = ctx.db.prepare("SELECT id FROM forecasts WHERE status = 'open' LIMIT 1").get();
    assert.equal(openFc.id, seedRun.forecast.id);

    const writeEndpoints = [
      ['/api/v1/companies/AIR.PA/analyze', { horizon: '3M' }],
      [`/api/v1/forecasts/${openFc.id}/resolve`, { outcome_price: 180 }],
      [`/api/v1/forecasts/${openFc.id}/review`, { flagged: false }],
      ['/api/v1/strategies/propose', { name: 'Test', risk_level: 'faible', max_drawdown_pct: 12, yield_ratio: 60 }],
      ['/api/v1/reports/generate', {}],
      ['/api/v1/discord/ingest', { raw_text: 'Achat $AIR.PA à 172€, cible 190€.', author: 'test', source_slug: 'bourse-europe-alpha' }],
      ['/api/v1/discord/forecasts/inconnu/resolve', { outcome_price: 10 }],
      ['/api/v1/journal', { title: 'Un titre', body_md: 'x'.repeat(120) }],
    ];
    for (const [url, body] of writeEndpoints) {
      const res = await call(base, url, { method: 'POST', body });
      assert.equal(res.status, 401, `${url} sans clé doit répondre 401 (reçu ${res.status})`);
    }

    // Clé lecture seule : 403 sur toutes les écritures
    const readOnly = ctx.security.createApiKey({ name: 'Lecture seule', scopes: ['read:data', 'read:vault'] });
    for (const [url, body] of writeEndpoints) {
      const res = await call(base, url, { method: 'POST', body, headers: { Authorization: `Bearer ${readOnly.key}` } });
      assert.equal(res.status, 403, `${url} avec clé lecture seule doit répondre 403 (reçu ${res.status})`);
    }
    // ... mais les lectures passent
    assert.equal((await call(base, '/api/v1/overview', { headers: { Authorization: `Bearer ${readOnly.key}` } })).status, 200);

    // Clé admin : l'analyse et la revue passent
    const analyzed = await call(base, '/api/v1/companies/AIR.PA/analyze', { method: 'POST', body: { horizon: '3M' }, headers: ADMIN(ctx) });
    assert.equal(analyzed.status, 201);
    const reviewed = await call(base, `/api/v1/forecasts/${openFc.id}/review`, { method: 'POST', body: { flagged: true, reason: 'Vérification manuelle' }, headers: ADMIN(ctx) });
    assert.equal(reviewed.status, 200);
    assert.equal((await reviewed.json()).review_flagged, true);
    assert.equal(ctx.db.prepare('SELECT review_flagged FROM forecasts WHERE id = ?').get(openFc.id).review_flagged, 1);

    // 404 / 400 métier
    assert.equal((await call(base, '/api/v1/forecasts/inconnu/review', { method: 'POST', body: { flagged: false }, headers: ADMIN(ctx) })).status, 404);
    assert.equal((await call(base, `/api/v1/forecasts/${openFc.id}/review`, { method: 'POST', body: { flagged: 'oui' }, headers: ADMIN(ctx) })).status, 400);
    assert.equal((await call(base, '/api/v1/companies/INCONNU.PA/analyze', { method: 'POST', body: {}, headers: ADMIN(ctx) })).status, 404);

    // Une clé invalide reste 401
    assert.equal((await call(base, '/api/v1/strategies/propose', { method: 'POST', body: {}, headers: { Authorization: 'Bearer mrd_fausse' } })).status, 401);

    // Content-Type non JSON (formulaire cross-site) -> 415, même sur un endpoint public
    const form = await fetch(`${base}/api/v1/access-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'prenom=a&nom=b',
    });
    assert.equal(form.status, 415);

    // text/plain est lui aussi un « simple request » forgeable par un formulaire :
    // il ne doit pas contourner la barrière CSRF des endpoints publics.
    const textPlain = await fetch(`${base}/api/v1/access-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ prenom: 'A', nom: 'B', email: 'a@b.fr', profil: 'particulier', objectif: 'test', rgpd: true }),
    });
    assert.equal(textPlain.status, 415);
  } finally {
    await teardown(h);
  }
});

test('API : REQUIRE_AUTH_FOR_WRITES=false rouvre explicitement le mode démonstration local', async () => {
  const h = await makeCtx({ requireAuthForWrites: false });
  try {
    const res = await call(h.base, '/api/v1/companies/TTE.PA/analyze', { method: 'POST', body: { horizon: '3M' } });
    assert.equal(res.status, 201);
    const me = await (await call(h.base, '/api/v1/auth/me')).json();
    assert.equal(me.authenticated, false);
    assert.equal(me.demo_writes, true);
    // Les endpoints d'administration restent verrouillés
    assert.equal((await call(h.base, '/api/v1/admin/api-keys')).status, 401);
    const crossSiteForm = await fetch(`${h.base}/api/v1/journal`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ title: 'CSRF text plain', body_md: 'x'.repeat(100) }),
    });
    assert.equal(crossSiteForm.status, 415, 'le mode démo ne doit pas accepter une écriture text/plain forgeable');
  } finally {
    await teardown(h);
  }
});

// ---------------------------------------------------------------------------
// 3. Session cookie HttpOnly + protection CSRF
// ---------------------------------------------------------------------------
test('API : session cookie HttpOnly/SameSite=Strict, CSRF exigé en écriture, révocation immédiate', async () => {
  const h = await makeCtx();
  try {
    const { ctx, base } = h;
    const login = await call(base, '/api/v1/auth/login', { method: 'POST', body: { api_key: ctx.config.defaultAdminApiKey } });
    assert.equal(login.status, 200);
    const setCookie = login.headers.get('set-cookie');
    assert.match(setCookie, /^mrd_session=/);
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Strict/);
    const cookie = setCookie.split(';')[0];
    assert.ok((await login.json()).principal.scopes.includes('admin:jobs'));

    const me = await (await call(base, '/api/v1/auth/me', { headers: { Cookie: cookie } })).json();
    assert.equal(me.authenticated, true);
    assert.equal(me.principal.via, 'session');

    // Écriture par cookie SANS en-tête anti-CSRF -> 403
    const noCsrf = await call(base, '/api/v1/journal', { method: 'POST', headers: { Cookie: cookie }, body: { title: 'Session sans CSRF', body_md: 'y'.repeat(120) } });
    assert.equal(noCsrf.status, 403);
    // ... avec l'en-tête -> 201
    const withCsrf = await call(base, '/api/v1/journal', { method: 'POST', headers: { Cookie: cookie, 'X-Requested-With': 'aegis-spa' }, body: { title: 'Session avec CSRF', body_md: 'z'.repeat(120) } });
    assert.equal(withCsrf.status, 201);
    // Lecture par cookie : pas d'en-tête requis
    assert.equal((await call(base, '/api/v1/admin/api-keys', { headers: { Cookie: cookie } })).status, 200);

    // Le pont MCP HTTP refuse une session cookie (clé API uniquement)
    const mcpByCookie = await call(base, '/api/v1/mcp/call', { method: 'POST', headers: { Cookie: cookie, 'X-Requested-With': 'aegis-spa' }, body: { tool: 'get_company_context', arguments: { ticker: 'AIR.PA' } } });
    assert.equal(mcpByCookie.status, 403);

    // Mauvaise clé / cookie falsifié
    assert.equal((await call(base, '/api/v1/auth/login', { method: 'POST', body: { api_key: 'mrd_fausse' } })).status, 401);
    const forged = await call(base, '/api/v1/auth/me', { headers: { Cookie: `${cookie}tampered` } });
    assert.equal((await forged.json()).authenticated, false);

    // Un cookie signé avec un autre secret est refusé
    const foreign = ctx.security.signSession({ sub: 'key_default_admin', exp: Date.now() + 60_000 });
    const other = await createAppContext({ startScheduler: false, silentLogs: true, skipBootstrapSync: true, skipRecovery: true, configOverrides: { dbPath: path.join(h.tmp, 'x.db'), vaultPath: path.join(h.tmp, 'v2'), sessionSecret: 'autre-secret' } });
    try {
      assert.equal(other.security.verifySession(foreign), null);
      assert.equal(other.security.verifySession(ctx.security.signSession({ sub: 'key_default_admin' })), null, 'session sans exp refusée');
    } finally {
      other.close();
    }

    // Logout : le cookie est effacé
    const logout = await call(base, '/api/v1/auth/logout', { method: 'POST', headers: { Cookie: cookie } });
    assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);

    // Une clé révoquée invalide immédiatement la session correspondante
    const key = ctx.security.createApiKey({ name: 'Temporaire', scopes: ['read:data'] });
    const login2 = await call(base, '/api/v1/auth/login', { method: 'POST', body: { api_key: key.key } });
    const cookie2 = login2.headers.get('set-cookie').split(';')[0];
    assert.equal((await (await call(base, '/api/v1/auth/me', { headers: { Cookie: cookie2 } })).json()).authenticated, true);
    assert.equal(ctx.security.revokeApiKey(key.id), true);
    assert.equal((await (await call(base, '/api/v1/auth/me', { headers: { Cookie: cookie2 } })).json()).authenticated, false);
    assert.equal(ctx.security.revokeApiKey(key.id), false, 'une clé déjà révoquée ne l’est pas deux fois');
  } finally {
    await teardown(h);
  }
});

// ---------------------------------------------------------------------------
// 4. Pagination
// ---------------------------------------------------------------------------
test('API : pagination stricte (limit/offset, total, has_more) et 400 sur paramètres invalides', async () => {
  const h = await makeCtx();
  try {
    const { ctx, base } = h;
    for (const ticker of ['AIR.PA', 'MC.PA', 'TTE.PA']) await ctx.pipeline.runForCompany(ticker);
    const page1 = await (await call(base, '/api/v1/forecasts?status=resolved&limit=10&offset=0')).json();
    assert.equal(page1.forecasts.length, 10);
    assert.equal(page1.pagination.limit, 10);
    assert.equal(page1.pagination.offset, 0);
    assert.equal(page1.pagination.total, 36);
    assert.equal(page1.pagination.has_more, true);
    assert.ok(page1.forecasts.every((f) => f.status === 'resolved'));

    const page4 = await (await call(base, '/api/v1/forecasts?status=resolved&limit=10&offset=30')).json();
    assert.equal(page4.forecasts.length, 6);
    assert.equal(page4.pagination.has_more, false);
    assert.notDeepEqual(page4.forecasts[0].id, page1.forecasts[0].id);

    const filtered = await (await call(base, '/api/v1/forecasts?ticker=AIR.PA&limit=5')).json();
    assert.ok(filtered.forecasts.every((f) => f.ticker === 'AIR.PA'));

    for (const bad of ['limit=0', 'limit=-1', 'limit=abc', 'limit=1.5', 'offset=-1', 'offset=x']) {
      const res = await call(base, `/api/v1/forecasts?${bad}`);
      assert.equal(res.status, 400, `?${bad} doit être refusé`);
    }
    const capped = await (await call(base, '/api/v1/forecasts?limit=100000')).json();
    const list = await (await call(base, '/api/v1/forecasts?limit=100000&view=list')).json();
    assert.deepEqual([list.pagination, list.scorecard.n_resolved, list.scorecard.n_open], [capped.pagination, capped.scorecard.n_resolved, capped.scorecard.n_open]);
    assert.ok(list.forecasts.length > 0 && !('drivers_json' in list.forecasts[0]) && !('sources_json' in list.forecasts[0]));
    for (const [i, { model, ...light }] of list.forecasts.entries()) {
      const full = capped.forecasts[i];
      for (const [key, value] of Object.entries(light)) assert.deepEqual(value, full[key], key);
      assert.deepEqual([model?.version, model?.calibration_scope], [full.model?.version, full.model?.calibration_scope]);
    }
    assert.equal(capped.pagination.limit, 500, 'limit est plafonné');

    const companies = await (await call(base, '/api/v1/companies?limit=3')).json();
    assert.equal(companies.companies.length, 3);
    assert.equal(companies.pagination.total, 8);
    const recos = await (await call(base, '/api/v1/recommendations?limit=2&offset=1')).json();
    assert.equal(recos.pagination.total, 3, '3 analyses = 3 recommandations');
    assert.equal(recos.recommendations.length, 2);
    assert.equal(recos.pagination.offset, 1);
  } finally {
    await teardown(h);
  }
});

// ---------------------------------------------------------------------------
// 5. Journal : CRUD idempotent + synchronisation vault
// ---------------------------------------------------------------------------
test('Journal : création/mise à jour idempotente, note vault 15_Journal, validation et 404', async () => {
  const h = await makeCtx();
  try {
    const { ctx, base, tmp } = h;
    const auth = ADMIN(ctx);

    const list0 = await (await call(base, '/api/v1/journal')).json();
    assert.equal(list0.posts.length, 1, 'le seed contient un article');
    assert.equal(list0.posts[0].slug, 'pourquoi-le-brier-score-remplace-les-opinions');
    assert.ok(Array.isArray(list0.posts[0].tags));
    assert.equal(list0.posts[0].body_md, undefined, 'la liste n’expose pas le corps');

    const detail = await (await call(base, '/api/v1/journal/pourquoi-le-brier-score-remplace-les-opinions')).json();
    assert.ok(detail.post.body_md.length > 100);
    assert.equal((await call(base, '/api/v1/journal/inconnu')).status, 404);

    const body = {
      title: 'Lecture du carnet de commandes Airbus',
      body_md: '# Commandes\n\n' + 'The order backlog is a leading indicator of revenue visibility. '.repeat(4),
      tags: ['Airbus', 'Industrie', 'airbus'],
    };
    const created = await call(base, '/api/v1/journal', { method: 'POST', body, headers: auth });
    assert.equal(created.status, 201);
    const createdJson = await created.json();
    assert.equal(createdJson.post.slug, 'lecture-du-carnet-de-commandes-airbus');
    assert.deepEqual(createdJson.post.tags, ['airbus', 'industrie']);
    assert.equal(createdJson.vault.queued, false);
    const notePath = path.join(tmp, 'vault', '15_Journal', 'POST--lecture-du-carnet-de-commandes-airbus.md');
    assert.ok(fs.existsSync(notePath), 'la note vault doit exister');
    const noteText = fs.readFileSync(notePath, 'utf8');
    assert.match(noteText, /type: journal/);
    assert.match(noteText, /status: published/);
    assert.match(noteText, /Commandes/);
    assert.ok(noteText.includes('<!-- HUMAN:START -->'), 'le bloc HUMAN est présent pour les annotations');

    // Mise à jour idempotente (même slug) -> 200, une seule ligne, une seule note
    const updated = await call(base, '/api/v1/journal', { method: 'POST', body: { ...body, body_md: body.body_md + '\n\nMise à jour : ajout de la guidance.', excerpt: 'Résumé fourni' }, headers: auth });
    assert.equal(updated.status, 200);
    assert.equal((await updated.json()).post.excerpt, 'Résumé fourni');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS c FROM journal_posts WHERE slug = ?').get(createdJson.post.slug).c, 1);
    assert.match(fs.readFileSync(notePath, 'utf8'), /ajout de la guidance/);
    assert.equal(fs.readdirSync(path.join(tmp, 'vault', '15_Journal')).filter((f) => f.endsWith('.md')).length, 1);

    // Le slug explicite est validé
    assert.equal((await call(base, '/api/v1/journal', { method: 'POST', body: { ...body, slug: '../evil' }, headers: auth })).status, 400);
    assert.equal((await call(base, '/api/v1/journal', { method: 'POST', body: { ...body, title: 'abc' }, headers: auth })).status, 400);
    assert.equal((await call(base, '/api/v1/journal', { method: 'POST', body: { ...body, body_md: 'trop court' }, headers: auth })).status, 400);
    assert.ok(!fs.existsSync(path.join(tmp, 'vault', 'evil.md')));

    // Pagination de la liste
    const list1 = await (await call(base, '/api/v1/journal?limit=1')).json();
    assert.equal(list1.posts.length, 1);
    assert.equal(list1.pagination.total, 2);
    assert.equal(list1.pagination.has_more, true);

    // Audit
    const audit = ctx.db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action IN ('journal_create','journal_update')").get().c;
    assert.equal(audit, 2);
  } finally {
    await teardown(h);
  }
});

// ---------------------------------------------------------------------------
// 6. Administration : workflow des demandes d'accès, clés API, audit, opérations vault
// ---------------------------------------------------------------------------
test('Admin : approbation d’une demande d’accès -> clé à moindre privilège délivrée une seule fois', async () => {
  const h = await makeCtx();
  try {
    const { ctx, base } = h;
    const auth = ADMIN(ctx);

    const refs = [];
    for (let i = 0; i < 3; i++) {
      const res = await call(base, '/api/v1/access-requests', { method: 'POST', body: { prenom: `Candidat${i}`, nom: 'Test', email: `c${i}@exemple.fr`, profil: 'particulier', objectif: 'Suivi actions', rgpd: true } });
      assert.equal(res.status, 201);
      refs.push((await res.json()).reference);
    }
    assert.match(refs[0], /^ACC-\d{4}-\d{6}$/);
    assert.equal((await call(base, '/api/v1/access-requests', { method: 'POST', body: { prenom: 'X', nom: 'Y', email: 'pas-un-email', profil: 'p', objectif: 'o', rgpd: true } })).status, 400);

    // Sans clé admin : 401 ; avec une clé lecture seule : 403
    assert.equal((await call(base, '/api/v1/admin/access-requests')).status, 401);
    const reader = ctx.security.createApiKey({ name: 'Lecteur', scopes: ['read:data'] });
    assert.equal((await call(base, '/api/v1/admin/access-requests', { headers: { Authorization: `Bearer ${reader.key}` } })).status, 403);

    const pending = await (await call(base, '/api/v1/admin/access-requests', { headers: auth })).json();
    assert.equal(pending.pagination.total, 3);
    assert.ok(pending.requests.every((r) => r.status === 'pending'));

    // Escalade de privilèges refusée
    const escalate = await call(base, `/api/v1/admin/access-requests/${refs[0]}/approve`, { method: 'POST', body: { scopes: ['read:data', 'admin:jobs'] }, headers: auth });
    assert.equal(escalate.status, 400);
    assert.equal(ctx.db.prepare('SELECT status FROM access_requests WHERE reference = ?').get(refs[0]).status, 'pending');

    const approved = await call(base, `/api/v1/admin/access-requests/${refs[0]}/approve`, { method: 'POST', body: { note: 'Profil vérifié' }, headers: auth });
    assert.equal(approved.status, 200);
    const approvedJson = await approved.json();
    assert.equal(approvedJson.status, 'approved');
    assert.equal(approvedJson.delivery, 'one_time');
    assert.deepEqual(approvedJson.api_key.scopes, ['read:data', 'read:vault']);
    const granted = approvedJson.api_key.key;
    assert.match(granted, /^mrd_[0-9a-f]{48}$/);

    // La clé délivrée lit, mais n'écrit pas
    assert.equal((await call(base, '/api/v1/overview', { headers: { Authorization: `Bearer ${granted}` } })).status, 200);
    assert.equal((await call(base, '/api/v1/companies/AIR.PA/analyze', { method: 'POST', body: {}, headers: { Authorization: `Bearer ${granted}` } })).status, 403);

    // La clé en clair n'est jamais relisible
    const keys = await (await call(base, '/api/v1/admin/api-keys', { headers: auth })).json();
    assert.ok(!JSON.stringify(keys).includes(granted), 'la clé en clair ne doit jamais être relue');
    assert.ok(keys.api_keys.some((k) => k.id === approvedJson.api_key.id && k.active === true));

    // Double décision -> 409 ; demande inconnue -> 404
    assert.equal((await call(base, `/api/v1/admin/access-requests/${refs[0]}/approve`, { method: 'POST', body: {}, headers: auth })).status, 409);
    assert.equal((await call(base, '/api/v1/admin/access-requests/ACC-2026-000000/reject', { method: 'POST', body: {}, headers: auth })).status, 404);

    const rejected = await call(base, `/api/v1/admin/access-requests/${refs[1]}/reject`, { method: 'POST', body: { note: 'Hors périmètre' }, headers: auth });
    assert.equal(rejected.status, 200);
    assert.equal(ctx.db.prepare('SELECT status, decision_note FROM access_requests WHERE reference = ?').get(refs[1]).decision_note, 'Hors périmètre');

    const filtered = await (await call(base, '/api/v1/admin/access-requests?status=approved', { headers: auth })).json();
    assert.equal(filtered.pagination.total, 1);
    assert.equal((await call(base, '/api/v1/admin/access-requests?status=inconnu', { headers: auth })).status, 400);

    // Révocation : la clé délivrée cesse de fonctionner
    const revoke = await call(base, `/api/v1/admin/api-keys/${approvedJson.api_key.id}/revoke`, { method: 'POST', headers: auth });
    assert.equal(revoke.status, 200);
    // (les lectures sont publiques : c'est le pont MCP, qui exige une clé, qui constate la révocation)
    assert.equal((await call(base, '/api/v1/mcp/call', { method: 'POST', body: { tool: 'get_company_context', arguments: { ticker: 'AIR.PA' } }, headers: { Authorization: `Bearer ${granted}` } })).status, 401);
    assert.equal((await (await call(base, '/api/v1/auth/me', { headers: { Authorization: `Bearer ${granted}` } })).json()).authenticated, false);
    assert.equal((await call(base, `/api/v1/admin/api-keys/${approvedJson.api_key.id}/revoke`, { method: 'POST', headers: auth })).status, 404);
    // On ne peut pas révoquer sa propre clé
    assert.equal((await call(base, '/api/v1/admin/api-keys/key_default_admin/revoke', { method: 'POST', headers: auth })).status, 400);

    // Création directe d'une clé : scopes validés
    assert.equal((await call(base, '/api/v1/admin/api-keys', { method: 'POST', body: { name: 'X', scopes: ['admin:jobs', 'inconnu'] }, headers: auth })).status, 400);
    assert.equal((await call(base, '/api/v1/admin/api-keys', { method: 'POST', body: { name: '', scopes: ['read:data'] }, headers: auth })).status, 400);
    const created = await call(base, '/api/v1/admin/api-keys', { method: 'POST', body: { name: 'Intégration', scopes: ['read:data', 'write:vault'] }, headers: auth });
    assert.equal(created.status, 201);

    // Journal d'audit
    const audit = await (await call(base, '/api/v1/admin/audit?limit=5', { headers: auth })).json();
    assert.equal(audit.entries.length, 5);
    assert.equal(audit.pagination.limit, 5);
    const actions = new Set(ctx.db.prepare('SELECT action FROM audit_log').all().map((r) => r.action));
    for (const expected of ['access_request', 'access_request_approve', 'access_request_reject', 'api_key_revoke', 'api_key_create']) {
      assert.ok(actions.has(expected), `action ${expected} journalisée`);
    }
  } finally {
    await teardown(h);
  }
});

test('Admin : jobs, intégrité et file vault pilotables ; jobs inconnus refusés', async () => {
  const h = await makeCtx();
  try {
    const { ctx, base } = h;
    const auth = ADMIN(ctx);

    const jobs = await (await call(base, '/api/v1/admin/jobs', { headers: auth })).json();
    assert.equal(jobs.specs.length, 30);
    assert.equal(Object.keys(jobs.status).length, 30);
    assert.ok(Array.isArray(jobs.locks));

    assert.equal((await call(base, '/api/v1/jobs/inconnu/run', { method: 'POST', body: {}, headers: auth })).status, 404);
    const run = await call(base, '/api/v1/jobs/healthcheck/run', { method: 'POST', body: {}, headers: auth });
    assert.equal(run.status, 200);
    assert.equal((await run.json()).status, 'ok');

    const integrity = await call(base, '/api/v1/admin/vault/integrity', { method: 'POST', body: {}, headers: auth });
    assert.equal(integrity.status, 200);
    assert.equal((await integrity.json()).ok, true);

    const replay = await call(base, '/api/v1/admin/vault/replay-queue', { method: 'POST', body: {}, headers: auth });
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), { replayed: 0, remaining: 0 });

    const snapshot = await call(base, '/api/v1/admin/vault/snapshot', { method: 'POST', body: {}, headers: auth });
    assert.equal(snapshot.status, 200);
    assert.equal((await snapshot.json()).created, true);

    // Une file d'attente non vide est rejouée par l'endpoint
    ctx.vault.enqueueWrite({ id: 'note_test_queue', type: 'news', filename: 'NEWS--queue.md', autoBody: '# En file' }, 'simulation');
    const replay2 = await (await call(base, '/api/v1/admin/vault/replay-queue', { method: 'POST', body: {}, headers: auth }));
    assert.deepEqual(await replay2.json(), { replayed: 1, remaining: 0 });
    assert.ok(fs.existsSync(path.join(h.tmp, 'vault', '09_Actualites', 'NEWS--queue.md')));

    const auditActions = new Set(ctx.db.prepare('SELECT action FROM audit_log').all().map((r) => r.action));
    for (const expected of ['job_run', 'vault_integrity_check', 'vault_replay_queue', 'vault_snapshot']) {
      assert.ok(auditActions.has(expected), `action ${expected} journalisée`);
    }
  } finally {
    await teardown(h);
  }
});

// ---------------------------------------------------------------------------
// 7. Revue humaine des prévisions
// ---------------------------------------------------------------------------
test('Prévisions : une prévision dégradée est marquée à revoir, et la revue humaine lève le drapeau', async () => {
  const h = await makeCtx();
  try {
    const { ctx, base } = h;
    const auth = ADMIN(ctx);

    // Le seed ne marque aucune prévision
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS c FROM forecasts WHERE review_flagged = 1').get().c, 0);

    // Une source de cours coupée rend l'analyse dégradée -> revue obligatoire
    const degradedCtx = await createAppContext({
      startScheduler: false,
      silentLogs: true,
      skipBootstrapSync: true,
      skipRecovery: true,
      configOverrides: { dbPath: path.join(h.tmp, 'deg.db'), vaultPath: path.join(h.tmp, 'vault2'), vaultBackupDir: path.join(h.tmp, 'b2') },
      adapters: {
        quotes_primary: async () => { throw new Error('source coupée'); },
        quotes_fallback: async () => { throw new Error('source coupée'); },
      },
    });
    try {
      const run = await degradedCtx.pipeline.runForCompany('MC.PA');
      const row = degradedCtx.db.prepare('SELECT degraded, review_flagged, confidence FROM forecasts WHERE id = ?').get(run.forecast.id);
      assert.equal(row.degraded, 1);
      assert.equal(row.review_flagged, 1, 'une prévision dégradée doit être signalée pour revue');
    } finally {
      degradedCtx.close();
    }

    // Les données de démonstration sont elles aussi dégradées et exigent une revue explicite.
    const run = await ctx.pipeline.runForCompany('SU.PA');
    assert.equal(ctx.db.prepare('SELECT review_flagged FROM forecasts WHERE id = ?').get(run.forecast.id).review_flagged, 1);
    assert.ok(run.forecast.missing_layers.includes('donnees_demo'));

    // L'API expose l'état et permet de lever/poser le drapeau
    const list = await (await call(base, '/api/v1/forecasts?limit=200')).json();
    assert.ok('review_flagged' in list.forecasts[0]);
    const overview = await (await call(base, '/api/v1/overview')).json();
    assert.equal(typeof overview.companies[0].latest_review_flagged, 'boolean');

    const flagged = await call(base, `/api/v1/forecasts/${run.forecast.id}/review`, { method: 'POST', body: { flagged: true, reason: 'À vérifier' }, headers: auth });
    assert.equal((await flagged.json()).review_flagged, true);
    const cleared = await call(base, `/api/v1/forecasts/${run.forecast.id}/review`, { method: 'POST', body: { flagged: false, reason: 'Revue faite' }, headers: auth });
    assert.equal((await cleared.json()).review_flagged, false);
    assert.equal(ctx.db.prepare('SELECT review_flagged FROM forecasts WHERE id = ?').get(run.forecast.id).review_flagged, 0);
    const audit = ctx.db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action IN ('forecast_flag_review','forecast_clear_review')").get().c;
    assert.equal(audit, 2);
  } finally {
    await teardown(h);
  }
});
