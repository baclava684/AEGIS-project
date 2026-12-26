import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { PAGE_CATALOG } from '../src/web/i18n.js';
import { daysAgo } from './helpers/days.js';

// ---------------------------------------------------------------------------
// Harnais DOM minimal : suffisant pour exécuter `src/web/appClient.js` hors navigateur
// (le code client n'utilise qu'une petite surface du DOM). Les requêtes partent vers
// le vrai serveur HTTP, avec un bocal à cookies pour la session administrateur.
// ---------------------------------------------------------------------------
class El {
  constructor(id = '') {
    this.id = id;
    this.isConnected = true;
    this.formData = {};
    this._html = '';
    this.attributes = {};
    this.listeners = {};
    this.dataset = {};
    this.className = '';
    this.hidden = false;
    this.disabled = false;
    this.textContent = '';
    this.value = '';
    this.checked = false;
    this.classList = { add() {}, remove() {}, toggle() {}, contains() { return false; } };
  }

  set innerHTML(v) {
    this._html = String(v);
    if (this.id === 'sec-diagnostics' || this.id === 'sec-queue') {
      for (const m of this._html.matchAll(/id="([^"]+)"/g)) harness.elements.set(m[1], new El(m[1]));
    }
    if (this.id === 'app-main') {
      for (const m of this._html.matchAll(/id="([^"]+)"/g)) harness.elements.set(m[1], new El(m[1]));
      harness.dataEls = [];
      for (const m of this._html.matchAll(/data-([a-z-]+)="([^"]*)"/g)) {
        const key = m[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        const el = new El();
        el.dataset[key] = m[2];
        harness.dataEls.push(el);
      }
    }
  }

  get innerHTML() { return this._html; }

  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }

  trigger(type, event = {}) {
    const handlers = this.listeners[type] || [];
    return Promise.all(handlers.map((fn) => fn({ preventDefault() {}, currentTarget: this, target: this, ...event })));
  }

  setAttribute(k, v) { this.attributes[k] = String(v); }

  removeAttribute(k) { delete this.attributes[k]; }

  getAttribute(k) { return this.attributes[k] ?? null; }

  toggleAttribute(k, on) { if (on) this.attributes[k] = ''; else delete this.attributes[k]; }

  querySelector(sel) {
    if(sel==='form' && this.id==='sec-diagnostics')return harness.elements.get('sec-diagnostics-form');
    if(sel.startsWith('#'))return harness.elements.get(sel.slice(1)) || new El();
    return new El();
  }

  querySelectorAll(sel) {
    const m = /^\[data-([a-z-]+)\]$/.exec(sel);
    if (!m) return [];
    const key = m[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    return harness.dataEls.filter((el) => key in el.dataset);
  }

  appendChild(child) { return child; }

  remove() {}

  focus() {}

  reset() {}

  click() {}

  closest() { return null; }
}

const harness = { elements: new Map(), dataEls: [] };
let savedLocale = null;

async function bootClient(base, initialRoute, locale = 'fr-FR') {
  harness.elements = new Map();
  harness.dataEls = [];
  const root = new El('app-main');
  const configEl = new El('app-config');
  configEl.textContent = JSON.stringify({ initialRoute, themeDefault: 'dark', locale, brandName: 'AEGIS' });
  harness.elements.set('app-main', root);
  harness.elements.set('app-config', configEl);
  const navLinks = ['/', '/analyses', '/previsions', '/recommandations', '/strategies', '/calendrier', '/insider', '/politique', '/movers', '/cross-ref', '/recherche', '/discord', '/rapports', '/journal', '/methode', '/acces', '/status', '/admin', '/settings', '/parametres']
    .map((href) => { const el = new El(); el.setAttribute('href', href); return el; });

  const navGroups = ['analyses', 'signaux', 'recherche', 'admin'].map((name) => {
    const group = new El(`nav-menu-${name}`);
    group.querySelector = () => null;
    harness.elements.set(group.id, group);
    return group;
  });
  const docListeners = {};
  let cookie = '';
  const document = {
    getElementById: (id) => {
      if (!harness.elements.has(id)) harness.elements.set(id, new El(id));
      return harness.elements.get(id);
    },
    querySelectorAll: (sel) => (sel === '#main-nav a' ? navLinks : sel === '.c-nav__group' ? navGroups : []),
    addEventListener: (type, fn) => { (docListeners[type] ||= []).push(fn); },
    createElement: (tag) => new El(tag),
    body: new El('body'),
    documentElement: new El('html'),
  };
  const fetchImpl = async (url, opts = {}) => {
    const headers = { ...(opts.headers || {}) };
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(new URL(url, base), { ...opts, headers });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    return res;
  };
  const confirmations = [];
  const context = vm.createContext({
    AEGIS_TEXTS: PAGE_CATALOG,
    document,
    // confirm() instrumenté : les actions sensibles (révocation) doivent demander une confirmation.
    window: { location: { pathname: initialRoute, protocol: 'http:' }, addEventListener() {}, history: { pushState() {} },
      confirm(message) { confirmations.push(String(message)); return true; } },
    localStorage: { getItem: (key) => (key === 'aegis_locale' ? savedLocale : null), setItem() {} },
    fetch: fetchImpl,
    Intl,
    URL,
    URLSearchParams,
    // Node FormData n’accepte pas un formulaire DOM ; simuler ici sa surface navigateur.
    FormData: class extends FormData {
      constructor(form) {
        super();
        if(form!==undefined && !(form instanceof El))throw new TypeError('Formulaire du harnais requis.');
        for(const [key,value] of Object.entries(form?.formData||{}))this.append(key,value);
      }
    },
    setTimeout,
    clearTimeout,
    performance,
    console,
    CSS: { escape: (value) => String(value) },
    encodeURIComponent,
    decodeURIComponent,
    JSON,
    Number,
    String,
    Math,
    Date,
    Promise,
    Error,
  });
  const code = fs.readFileSync(new URL('../src/web/appClient.js', import.meta.url), 'utf8');
  vm.runInContext(code, context, { filename: 'appClient.js' });

  const waitFor = async (predicate, label, timeoutMs = 8000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (predicate()) return;
      await new Promise((r) => setTimeout(r, 15));
    }
    throw new Error(`Délai dépassé en attendant : ${label}\n--- rendu ---\n${root.innerHTML.slice(0, 600)}`);
  };
  const navigate = async (route, marker) => {
    const before = root.innerHTML;
    for (const fn of docListeners.click || []) {
      fn({
        target: { closest: (sel) => (sel === 'a[data-link]' ? { getAttribute: () => route } : null) },
        preventDefault() {},
      });
    }
    // Le contenu doit avoir changé : le marqueur peut déjà exister sur la page précédente
    await waitFor(() => root.innerHTML !== before && root.innerHTML.includes(marker), `${route} → ${marker}`);
    assert.ok(!root.innerHTML.includes('<h2>Erreur</h2>') && !root.innerHTML.includes('<h2>Error</h2>'), `la page ${route} ne doit pas afficher d’erreur : ${root.innerHTML.slice(0, 300)}`);
  };
  return { root, waitFor, navigate, navGroups, docListeners, confirmations, documentElement: document.documentElement, elements: harness.elements, dataEls: () => harness.dataEls };
}

async function makeServer(overrides = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-spa-'));
  const ctx = await createAppContext({
    startScheduler: false,
    silentLogs: true,
    configOverrides: { dbPath: path.join(tmp, 'spa.db'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backups'), sessionSecret: 'spa-secret', ...overrides },
  });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { ctx, tmp, server, base: `http://127.0.0.1:${server.address().port}` };
}

test('SPA : toutes les pages se rendent sans erreur (vue globale, analyses, société, prévisions, recommandations, stratégies, calendrier, Discord, rapports, journal, méthode, accès, styleguide, santé, 404)', async () => {
  const s = await makeServer();
  try {
    // The dates of the demo are fixed: its last dividend goes ex in May 2027. This one is always to come.
    s.ctx.db.prepare(`INSERT INTO dividends (id, ticker, fiscal_year, label, amount, yield_pct, announce_date, ex_date, pay_date, currency, status, source, schema_version, created, updated)
      VALUES ('to_come', 'AIR.PA', 2026, 'Dividende', 1.8, 1.1, NULL, ?, NULL, 'EUR', 'announced', 'seed:test', 1, ?, ?)`).run(daysAgo(-20), daysAgo(1), daysAgo(1));
    const ui = await bootClient(s.base, '/');
    await ui.waitFor(() => ui.root.innerHTML.includes('Bilan des prévisions'), 'tableau de bord');
    assert.ok(ui.root.innerHTML.includes('Brier score moyen'));
    assert.ok(ui.root.innerHTML.includes('AIR.PA'));
    // Vue globale : tableau pleine largeur (plus de colonne latérale étroite ni de défilement horizontal)
    assert.ok(ui.root.innerHTML.includes('c-dashboard-table'), 'tableau du tableau de bord en pleine largeur');
    assert.ok(ui.root.innerHTML.includes('data-label="Cible P50"') && ui.root.innerHTML.includes('data-label="Reco"'), 'toutes les colonnes présentes');
    assert.ok(ui.root.innerHTML.includes('c-dash-dividends'), 'dividendes à venir en grille pleine largeur');
    assert.ok(!/<div class="c-asym">(?:(?!<\/section>)[\s\S])*c-dashboard-table/.test(ui.root.innerHTML), 'le tableau des sociétés n’est pas serré dans une colonne');
    assert.ok(!ui.root.innerHTML.includes('Tableau défilant horizontalement'), 'plus de tableau défilant sur la vue globale');
    await ui.waitFor(() => ui.elements.get('app-splash').hidden === true, 'écran de lancement retiré');

    await ui.navigate('/analyses', 'Analyses par société');
    assert.ok(ui.root.innerHTML.includes('NL0000235190'), 'ISIN affiché');
    await ui.navigate('/analyses/AIR.PA', 'Airbus SE');
    assert.ok(ui.root.innerHTML.includes('Relancer l’analyse'));
    assert.ok(ui.root.innerHTML.includes('<svg'), 'le graphique SVG est rendu');
    await ui.navigate('/previsions', 'Prévisions &amp; Calibration');
    assert.ok(ui.root.innerHTML.includes('Brier moyen'));
    await ui.navigate('/recommandations', 'Recommandations datées');
    await ui.navigate('/strategies', 'Stratégies d’investissement');
    assert.ok(ui.root.innerHTML.includes('Créer et écrire dans les notes'));
    await ui.navigate('/calendrier', 'Calendrier boursier enrichi');
    assert.ok(ui.root.innerHTML.includes('Publications de résultats'));
    await ui.navigate('/insider', 'Opérations des dirigeants');
    assert.ok(ui.root.innerHTML.includes('Aucune déclaration disponible'));
    await ui.navigate('/politique', 'Déclarations politiques');
    assert.ok(ui.root.innerHTML.includes('la collecte est coupée au départ')); assert.ok(!ui.root.innerHTML.includes('political-import'), 'the import is for administrators');
    await ui.navigate('/movers', 'Mouvements de marché');
    assert.ok(ui.root.innerHTML.includes('Pas assez de cours non fictifs'));
    await ui.navigate('/donnees', 'Qualité et provenance par jeu de données');
    assert.ok(ui.root.innerHTML.includes('Sources d’ingestion'));
    await ui.navigate('/alertes', 'Alertes de marché');
    assert.ok(ui.root.innerHTML.includes('Nouvelle règle') || ui.root.innerHTML.includes('a ses propres alertes'));
    await ui.navigate('/dividendes', 'Rendement 12 mois');
    assert.ok(ui.root.innerHTML.includes('Aucun événement éligible'), 'dividendes de démonstration exclus, jamais présentés comme réels');
    assert.ok(ui.root.innerHTML.includes('role="tablist"') && ui.root.innerHTML.includes('aria-selected="true"'));
    await ui.navigate('/cross-ref', 'Info Trading');
    assert.ok(ui.root.innerHTML.includes('Saisissez un symbole'));
    await ui.navigate('/cross-ref/AIR.PA', 'Info Trading');
    assert.ok(ui.root.innerHTML.includes('Aucun document correspondant'));
    await ui.navigate('/recherche', 'Laboratoire quantitatif');
    assert.ok(ui.root.innerHTML.includes('Droit research:run requis'), 'le laboratoire n’exige plus l’administration');
    await ui.navigate('/discord', 'Observatoire Discord');
    assert.ok(ui.root.innerHTML.includes('Échantillon insuffisant'));
    assert.ok(ui.root.innerHTML.includes('Mode : authorized_export'));
    await ui.navigate('/rapports', 'Rapports hebdomadaires');
    assert.ok(ui.root.innerHTML.includes('/markdown'), 'lien de téléchargement du rapport réel');
    await ui.navigate('/journal', 'Journal');
    assert.ok(ui.root.innerHTML.includes('pourquoi-le-brier-score-remplace-les-opinions'));
    await ui.navigate('/journal/pourquoi-le-brier-score-remplace-les-opinions', '← Journal');
    assert.ok(ui.root.innerHTML.includes('<h3>Measuring uncertainty</h3>'), 'les titres Markdown sont rendus');
    assert.ok(ui.root.innerHTML.includes('<p>Saying a stock will rise'), 'les paragraphes Markdown sont rendus');
    assert.ok(!ui.root.innerHTML.includes('## Measuring'), 'le Markdown brut ne doit pas rester visible');
    // Pages AEGIS sur une base sans calcul : états vides explicites, jamais de chiffres inventés.
    await ui.navigate('/marche', 'Conditions de marché');
    await ui.navigate('/decisions', 'Centre de décision');
    await ui.navigate('/simulation', 'Portefeuille simulé');
    assert.ok(!ui.root.innerHTML.includes('id="sim-create"'), 'création réservée aux sessions autorisées');
    await ui.navigate('/risque', 'Centre de risque');
    await ui.navigate('/risque/resistance', 'Tests de résistance');
    await ui.navigate('/risque/politique', 'Politique de risque');
    await ui.navigate('/portefeuille', 'Portefeuille simulé');
    assert.ok(!ui.root.innerHTML.includes('id="risk-protect"') && !ui.root.innerHTML.includes('id="risk-policy"'), 'aucune commande de risque sans session');
    await ui.navigate('/modeles', 'Modèles et validation');
    assert.ok(ui.root.innerHTML.includes('research:validate'), 'la page indique comment lancer l’étude');
    await ui.navigate('/methode', 'Méthode AEGIS');
    assert.ok(ui.root.innerHTML.includes('L’analyse en 5 étapes'));
    assert.ok(ui.root.innerHTML.includes('25 %'));
    await ui.navigate('/acces', 'Demander un accès');
    assert.ok(ui.root.innerHTML.includes('name="_company"'), 'honeypot présent');
    await ui.navigate('/styleguide', 'Styleguide');
    assert.ok(ui.root.innerHTML.includes('Accessibilité'));
    await ui.navigate('/status', 'État du système');
    assert.ok(ui.root.innerHTML.includes('healthcheck'));
    await ui.navigate('/inconnu', 'Page introuvable');
  } finally {
    await new Promise((resolve) => s.server.close(resolve));
    s.ctx.close();
    fs.rmSync(s.tmp, { recursive: true, force: true });
  }
});

test('SPA : console d’administration — connexion par clé, approbation d’une demande, clé affichée une seule fois, révocation', async () => {
  const s = await makeServer();
  try {
    // Une demande d'accès en attente
    const created = await fetch(`${s.base}/api/v1/access-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prenom: 'Jeanne', nom: 'Dupont', email: 'jeanne@exemple.fr', profil: 'particulier', objectif: 'Suivi actions européennes', rgpd: true }),
    });
    assert.equal(created.status, 201);
    const reference = (await created.json()).reference;

    const ui = await bootClient(s.base, '/admin');
    await ui.waitFor(() => ui.root.innerHTML.includes('Se connecter'), 'formulaire de connexion');
    assert.ok(!ui.root.innerHTML.includes('Demandes d’accès en attente'));

    // Connexion
    ui.elements.get('adm-key').value = s.ctx.config.defaultAdminApiKey;
    await ui.elements.get('admin-login-form').trigger('submit');
    await ui.waitFor(() => ui.root.innerHTML.includes('Demandes d’accès en attente'), 'console admin');
    assert.ok(ui.root.innerHTML.includes(reference));
    assert.ok(ui.root.innerHTML.includes('Jeanne Dupont'));
    await ui.waitFor(()=>ui.elements.get('sec-diagnostics-status')?.textContent.includes('observations examinées'),'diagnostic SEC chargé');
    assert.ok(ui.elements.get('sec-diagnostics-results').innerHTML.includes('Aucune observation'));
    await ui.waitFor(()=>ui.elements.get('sec-queue-status')?.textContent.includes('entrées examinées'),'file SEC chargée');
    assert.ok(ui.elements.get('sec-queue-results').innerHTML.includes('Aucune entrée'));
    ui.elements.get('sec-diagnostics-form').formData={ticker:'FIXTURE',status:'parsed'};
    await ui.elements.get('sec-diagnostics-form').trigger('submit');
    await ui.waitFor(()=>ui.elements.get('sec-diagnostics-status')?.textContent.includes('observations examinées'),'diagnostic filtré');
    await ui.navigate('/recherche', 'Laboratoire quantitatif');
    assert.ok(ui.root.innerHTML.includes('Tester une hypothèse'));
    await ui.navigate('/admin', 'Demandes d’accès en attente');

    // Approbation : la clé est affichée une seule fois
    const approveBtn = ui.dataEls().find((el) => el.dataset.approve === reference);
    assert.ok(approveBtn, 'bouton Approuver pour la demande');
    await approveBtn.trigger('click');
    await ui.waitFor(() => ui.elements.get('adm-issued-key').innerHTML.includes('affichée une seule fois'), 'clé délivrée');
    const keyMatch = ui.elements.get('adm-issued-key').innerHTML.match(/mrd_[0-9a-f]{48}/);
    assert.ok(keyMatch, 'clé API en clair affichée');
    assert.equal(s.ctx.db.prepare('SELECT status FROM access_requests WHERE reference = ?').get(reference).status, 'approved');

    // La clé délivrée fonctionne en lecture (vérifié côté API, le bocal à cookies n'étant pas celui du navigateur)
    const me = await fetch(`${s.base}/api/v1/auth/me`, { headers: { Authorization: `Bearer ${keyMatch[0]}` } });
    assert.equal((await me.json()).authenticated, true);

    // Révocation depuis la console
    const keyRow = s.ctx.db.prepare('SELECT id FROM api_keys WHERE name LIKE ?').get(`%${reference}%`);
    await ui.waitFor(() => ui.dataEls().some((el) => el.dataset.revoke === keyRow.id), 'bouton Révoquer');
    const revokeBtn = ui.dataEls().find((el) => el.dataset.revoke === keyRow.id);
    await revokeBtn.trigger('click');
    await ui.waitFor(() => ui.root.innerHTML.includes('révoquée'), 'clé révoquée');
    assert.ok(ui.confirmations.some((m) => m.includes('Révoquer cette clé')), 'confirmation demandée avant révocation');
    const after = await fetch(`${s.base}/api/v1/auth/me`, { headers: { Authorization: `Bearer ${keyMatch[0]}` } });
    assert.equal((await after.json()).authenticated, false);

    // Déconnexion
    await ui.elements.get('adm-logout').trigger('click');
    await ui.waitFor(() => ui.root.innerHTML.includes('Se connecter'), 'retour au formulaire de connexion');
  } finally {
    await new Promise((resolve) => s.server.close(resolve));
    s.ctx.close();
    fs.rmSync(s.tmp, { recursive: true, force: true });
  }
});

test('SPA : les paramètres permettent de basculer l’interface en anglais', async () => {
  const s = await makeServer();
  try {
    const ui = await bootClient(s.base, '/settings');
    await ui.waitFor(() => ui.root.innerHTML.includes('Paramètres'), 'page paramètres');
    assert.ok(ui.root.innerHTML.includes('Langue de l’interface'), 'sélecteur de langue présent');
    assert.ok(ui.root.innerHTML.includes('data-motion="off"'), 'zone paramètres sans inclinaison 3D');
    const en = ui.dataEls().find((el) => el.dataset.locale === 'en');
    assert.ok(en, 'bouton English présent');
    await en.trigger('click');
    await ui.waitFor(() => ui.root.innerHTML.includes('Interface language'), 'rendu anglais');
    assert.ok(ui.root.innerHTML.includes('Settings'), 'titre localisé');
    assert.equal(ui.documentElement.getAttribute('lang'), 'en');
    assert.ok(ui.root.innerHTML.includes('Theme'), 'page paramètres localisée');
  } finally {
    await new Promise((resolve) => s.server.close(resolve));
    s.ctx.close();
    fs.rmSync(s.tmp, { recursive: true, force: true });
  }
});

test('SPA : toutes les pages se rendent en anglais sans erreur', async () => {
  const s = await makeServer();
  try {
    const ui = await bootClient(s.base, '/', 'en');
    await ui.waitFor(() => ui.root.innerHTML.includes('Forecast record'), 'tableau de bord anglais');
    assert.ok(ui.root.innerHTML.includes('Mean Brier score'));
    await ui.navigate('/analyses', 'Company analyses');
    await ui.navigate('/analyses/AIR.PA', 'Airbus SE');
    await ui.navigate('/previsions', 'Forecasts &amp; Calibration');
    await ui.navigate('/recommandations', 'Dated recommendations');
    await ui.navigate('/strategies', 'Investment strategies');
    await ui.navigate('/calendrier', 'Enriched market calendar');
    await ui.navigate('/discord', 'Discord observatory');
    await ui.navigate('/rapports', 'Weekly reports');
    await ui.navigate('/journal', 'Journal');
    await ui.navigate('/marche', 'Market conditions');
    await ui.navigate('/decisions', 'Decision center');
    await ui.navigate('/simulation', 'Simulated portfolio');
    await ui.navigate('/risque', 'Risk center');
    await ui.navigate('/risque/resistance', 'Stress tests');
    await ui.navigate('/risque/politique', 'Risk policy');
    await ui.navigate('/modeles', 'Models and validation');
    await ui.navigate('/methode', 'AEGIS Method');
    await ui.navigate('/acces', 'Request access');
    await ui.navigate('/styleguide', 'Style guide');
    await ui.navigate('/status', 'System status');
    await ui.navigate('/insider', 'United States — SEC, Form 4');
    assert.ok(!ui.root.innerHTML.includes('Aucune déclaration disponible'), 'page insider en anglais');
    await ui.navigate('/politique', 'Political disclosures — documents and transactions');
    await ui.navigate('/movers', 'Market movers — local universe');
    await ui.navigate('/cross-ref', 'Info Trading — source cross-reference');
    await ui.navigate('/cross-ref/AIR.PA', 'Info Trading — source cross-reference');
    await ui.navigate('/recherche', 'Quantitative lab');
    assert.ok(ui.root.innerHTML.includes('Scope research:run required'), 'laboratoire verrouillé en anglais');
    await ui.navigate('/admin', 'Terminal sign-in');
    await ui.navigate('/inconnu', 'Page not found');
  } finally {
    await new Promise((resolve) => s.server.close(resolve));
    s.ctx.close();
    fs.rmSync(s.tmp, { recursive: true, force: true });
  }
});

test('SPA: displayed figures say what they measure (filing currency, unmeasured risk, skill, exceeded limit)', async () => {
  const s = await makeServer({ demoShowcase: true });
  try {
    s.ctx.db.prepare("UPDATE earnings SET source = 'live:esef:USD:filing-1', revenue = 52.1e9, fcf = 6.8e9 WHERE ticker = 'TTE.PA'").run();
    s.ctx.db.prepare("UPDATE model_validation_runs SET brier_skill_score = 0.0018").run();
    await s.ctx.pipeline.runForCompany('TTE.PA', { horizon: '3M' });
    const expected = {
      'fr-FR': { limit: /Limite de risque dépassée : Taille d’une position 11,2 \/ 10/, amounts: ['52,10 Md USD', '6,80 Md USD'], risk: 'Prob. non estimée', noSkill: 'Pas de compétence démontrée', skill: 'Meilleur que le taux de base', titles: ['TotalEnergies SE', 'Prévisions &amp; Calibration'] },
      en: { limit: /Risk limit exceeded: Position size 11\.2 \/ 10/, amounts: ['52.10 bn USD', '6.80 bn USD'], risk: 'Prob. not estimated', noSkill: 'No demonstrated skill', skill: 'Better than the base rate', titles: ['TotalEnergies SE', 'Forecasts &amp; Calibration'] },
    };
    for (const [locale, e] of Object.entries(expected)) {
      const ui = await bootClient(s.base, '/', locale);
      await ui.waitFor(() => ui.root.innerHTML.includes('TTE.PA'), `accueil ${locale}`);
      assert.match(ui.root.innerHTML, e.limit);
      await ui.navigate('/analyses/TTE.PA', e.titles[0]);
      for (const amount of e.amounts) assert.ok(ui.root.innerHTML.includes(amount), `${locale} ${amount}`);
      assert.ok(!ui.root.innerHTML.includes('Md€'), locale);
      assert.ok(ui.root.innerHTML.includes(e.risk), `${locale} ${e.risk}`);
      await ui.navigate('/previsions', e.titles[1]);
      assert.ok(ui.root.innerHTML.includes(e.noSkill) && !ui.root.innerHTML.includes(e.skill), `${locale}: 0.0018 is not a demonstrated skill`);
      assert.doesNotMatch(ui.root.innerHTML, /t-up">0[.,]002/);
    }
  } finally {
    await new Promise((resolve) => s.server.close(resolve));
    s.ctx.close();
    fs.rmSync(s.tmp, { recursive: true, force: true });
  }
});

test('SPA : le shell SSR suit la locale du serveur et embarque les deux dictionnaires', async () => {
  const fr = await makeServer({ primaryLocale: 'fr-FR' });
  const en = await makeServer(); // English is the default
  try {
    const frHtml = await (await fetch(`${fr.base}/`)).text();
    assert.ok(frHtml.includes('<html lang="fr"'), 'langue fr-FR dans le shell');
    assert.ok(frHtml.includes('Centre de commande'), 'navigation française rendue côté serveur');
    const start = await (await fetch(`${fr.base}/start.js`)).text(); /** What the page downloads, for the language of the server and the one that the browser keeps. */
    const asked = (lang, saved) => { const list = []; vm.runInNewContext(start, { document: { currentScript: { dataset: { app: 'app', en: 'en', fr: 'fr-FR' } }, documentElement: { lang }, createElement: () => ({}), head: { append: (script) => list.push(script) } }, localStorage: { getItem: () => { if (saved === 'refused') throw new Error('refused'); return saved; } } }); assert.ok(list.every((script) => script.async === false)); return list.map((script) => script.src); };
    for (const [lang, saved, file] of [['fr', null, 'fr-FR'], ['en', null, 'en'], ['en', 'fr-FR', 'fr-FR'], ['fr', 'en', 'en'], ['fr', 'refused', 'fr-FR'], ['en', 'fr_FR', 'fr-FR'], ['fr', 'friulian', 'en']]) assert.deepEqual(asked(lang, saved), [file, 'app'], `${lang} ${saved}`);
    const loaded = {}; for (const file of ['fr-FR', 'en']) vm.runInNewContext(await (await fetch(`${fr.base}/texts.${file}.js`)).text(), loaded); const { words, ...languages } = JSON.parse(JSON.stringify(loaded.AEGIS_TEXTS)); assert.deepEqual(languages, JSON.parse(JSON.stringify(PAGE_CATALOG)), 'one after the other, both languages'); assert.equal(words['value.acheter'], 'Buy');
    const box = {}; vm.runInNewContext(await (await fetch(`${fr.base}/texts.js`)).text(), box); assert.deepEqual(JSON.parse(JSON.stringify(box.AEGIS_TEXTS)), JSON.parse(JSON.stringify(PAGE_CATALOG)), 'les deux langues');

    const enHtml = await (await fetch(`${en.base}/`)).text();
    assert.ok(enHtml.includes('<html lang="en"'), 'langue anglaise dans le shell');
    assert.ok(enHtml.includes('Command center'), 'navigation anglaise rendue côté serveur');
    assert.ok(enHtml.includes('Settings'), 'page paramètres annoncée');
  } finally {
    await Promise.all([fr, en].map(async (s) => {
      await new Promise((resolve) => s.server.close(resolve));
      s.ctx.close();
      fs.rmSync(s.tmp, { recursive: true, force: true });
    }));
  }
});

test('SPA : le choix de langue mémorisé l’emporte sur la locale serveur', async () => {
  const s = await makeServer();
  try {
    savedLocale = 'en';
    const ui = await bootClient(s.base, '/', 'fr-FR');
    await ui.waitFor(() => ui.root.innerHTML.includes('Forecast record'), 'tableau de bord anglais malgré le shell FR');
    assert.equal(ui.documentElement.getAttribute('lang'), 'en');
  } finally {
    savedLocale = null;
    await new Promise((resolve) => s.server.close(resolve));
    s.ctx.close();
    fs.rmSync(s.tmp, { recursive: true, force: true });
  }
});
