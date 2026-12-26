// Fragment du client SPA — Navigation, badges, démarrage.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  async function navigate(pathname, push = true) {
    navigationId += 1;
    const mine = navigationId;
    const clean = pathname.replace(/\/+$/, '') || '/';
    if (push && window.location.pathname !== clean) {
      window.history.pushState({}, '', clean);
    }
    // Le lien le plus précis gagne : /risque/resistance n'allume pas aussi /risque.
    const owner = navLinks.map((a) => a.getAttribute('href')).filter((h) => (h === '/' ? clean === '/' : clean === h || clean.startsWith(`${h}/`))).sort((a, b) => b.length - a.length)[0];
    navLinks.forEach((a) => {
      const href = a.getAttribute('href');
      const active = href === owner;
      if (active) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    navGroups.forEach((group) => {
      const active = Boolean(group.querySelector('[aria-current="page"]'));
      group.classList.toggle('is-active', active);
      if (active && clean !== '/') setGroupOpen(group, true);
    });
    updateCrumb(clean);
    updateTitle(clean);
    setDrawer(false);
    disposeCharts();
    const match = ROUTES.map(([re, fn]) => [re.exec(clean), fn]).find(([m]) => m);
    // Le terminal s'affiche tout de suite : la page de garde ne couvre que le chargement du code, le squelette celui des données.
    root.innerHTML = skeleton();
    hideSplash();
    try {
      if (match) await match[1](match[0]);
      else renderNotFound();
    } catch (err) {
      // Lectures privées protégées sur cette installation : on propose de se connecter, ce n'est pas une panne.
      const title = navLinks.find((link) => link.getAttribute('href') === owner)?.textContent || '';
      if (mine === navigationId) root.innerHTML = err?.status === 401 ? authGate(esc(title), t('cc.private')) : errorCard(err);
    }
    // Première page affichée avec ses données : l'application de bureau attend ce signal pour lever l'écran de lancement.
    if (mine !== navigationId) return;
    updateTitle(clean);
    document.documentElement.setAttribute('data-ready', '1');
  }

  function hideSplash() {
    const splash = document.getElementById('app-splash');
    if (!splash) return;
    splash.setAttribute('aria-hidden', 'true');
    splash.classList.add('is-hidden');
    setTimeout(() => { splash.hidden = true; }, 240);
  }

  /** Nombre de déclenchements non lus dans le lien de navigation « Alertes » (session avec read:data). */
  async function refreshAlertsBadge(scopes) {
    const link = document.getElementById('nav-alerts-link');
    if (!link) return;
    const base = t('nav.alerts');
    const canRead = Array.isArray(scopes) && (scopes.includes('read:data') || scopes.includes('admin:jobs'));
    let unread = 0;
    if (canRead) {
      try { unread = (await api('/api/v1/alerts/events?unread=1&limit=1', { background: true })).unread || 0; } catch { unread = 0; }
    }
    link.textContent = unread > 0 ? `${base} (${unread})` : base;
    if (unread > 0) link.setAttribute('aria-label', t('nav.alertsUnread', { n: unread }));
    else link.removeAttribute('aria-label');
  }

  async function refreshSessionBadge() {
    const badge = document.getElementById('session-badge');
    if (!badge) return;
    try {
      const me = await api('/api/v1/auth/me', { background: true });
      badge.textContent = me.authenticated ? t('common.sessionNamed', { name: me.principal.name }) : t('common.notConnected');
      badge.className = `c-session${me.authenticated ? ' is-on' : ''}`;
      refreshAlertsBadge(me.authenticated ? (me.principal.scopes || []) : null);
    } catch {
      badge.textContent = t('common.unknownSession');
    }
  }

  const navGroups = [...document.querySelectorAll('.c-nav__group')];

  // --- Catégories dépliables : une seule ouverte à la fois, état conservé d'une session à l'autre ---
  const NAV_KEY = 'aegis_nav_open';
  const navToggle = (group) => group.querySelector('.c-nav__toggle');
  function setGroupOpen(group, open) {
    navGroups.forEach((g) => {
      const on = g === group ? open : open ? false : g.classList.contains('is-open');
      g.classList.toggle('is-open', on);
      const toggle = navToggle(g);
      if (toggle) toggle.setAttribute('aria-expanded', String(on));
    });
    try { window.localStorage.setItem(NAV_KEY, open ? group.id : ''); } catch { /* sans stockage */ }
  }
  navGroups.forEach((group) => {
    const toggle = navToggle(group);
    if (toggle) toggle.addEventListener('click', () => setGroupOpen(group, !group.classList.contains('is-open')));
  });
  const mainNav = document.getElementById('main-nav');
  if (mainNav) mainNav.addEventListener('keydown', (e) => {
    const visible = navGroups.flatMap((g) => [navToggle(g), ...(g.classList.contains('is-open') ? g.querySelectorAll('a') : [])]);
    const i = visible.indexOf(document.activeElement);
    if (i < 0) return;
    const group = visible[i].closest('.c-nav__group');
    const target = { ArrowDown: visible[i + 1], ArrowUp: visible[i - 1], Home: visible[0], End: visible.at(-1) }[e.key];
    if (target) target.focus();
    else if (e.key === 'ArrowRight' && !group.classList.contains('is-open')) setGroupOpen(group, true);
    else if (e.key === 'ArrowLeft' && group.classList.contains('is-open')) { setGroupOpen(group, false); navToggle(group).focus(); }
    else return;
    e.preventDefault();
  });

  /** Last part of an address, for a page under the one of the menu: the stock of `/analyses/AIR.PA`. A `%` typed by hand must not stop the page. */
  const lastPart = (link, pathname) => {
    if (!link || pathname === link.getAttribute('href')) return '';
    const raw = pathname.split('/').at(-1);
    try { return decodeURIComponent(raw); } catch { return raw; }
  };

  function updateCrumb(pathname) {
    const crumb = document.getElementById('crumb');
    const link = navLinks.find((a) => a.getAttribute('aria-current') === 'page');
    const group = navGroups.find((g) => g.classList.contains('is-active'));
    if (!crumb) return;
    const tail = lastPart(link, pathname);
    crumb.innerHTML = [group && navToggle(group)?.textContent, link?.textContent, tail].filter(Boolean).map((s) => `<span>${esc(s)}</span>`).join('');
  }

  /** Name of the page in the tab, in the history of the browser and for a screen reader: `AIR.PA · Sociétés — AEGIS`. A page without a link in the menu has its own title. */
  function updateTitle(pathname) {
    const link = navLinks.find((a) => a.getAttribute('aria-current') === 'page');
    const name = link ? [lastPart(link, pathname), link.dataset.i18n ? t(link.dataset.i18n) : link.textContent].filter(Boolean).join(' · ') : root.querySelector('h1')?.textContent.trim();
    document.title = name && pathname !== '/' ? `${name} — ${config.brandName}` : t('app.title', { brand: config.brandName });
  }

  // --- Panneau de navigation des fenêtres étroites ---
  const burger = document.getElementById('nav-burger');
  const side = document.getElementById('app-side');
  function setDrawer(open) {
    if (!burger || !side) return;
    side.classList.toggle('is-open', open);
    burger.setAttribute('aria-expanded', String(open));
  }
  if (burger) burger.addEventListener('click', () => setDrawer(burger.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setDrawer(false);
    if ((e.ctrlKey || e.metaKey) && !e.altKey && String(e.key).toLowerCase() === 'k') { e.preventDefault(); openFinder(); }
  });

  // --- Accès direct (Ctrl+K) : toutes les pages, y compris celles des catégories repliées ---
  const plain = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  /** Companies of the database, for the direct access. Read once in five minutes, at the first opening. */
  let known = null;
  async function knownCompanies() {
    if (known && Date.now() - known.at < 300_000) return known.list;
    const list = []; for (let more = true; more && list.length < 5_000;) { const { companies, pagination } = await api(`/api/v1/companies?order=followed&limit=500&offset=${list.length}`, { background: true }); list.push(...companies); more = pagination.has_more && companies.length > 0; }
    known = { at: Date.now(), list: list.map(({ ticker, name }) => ({ ticker, name, search: [plain(ticker), plain(name)] })) }; return known.list;
  }
  /** The ticker first (“air” is AIR.PA), then the names that begin so, then the others. */
  const rankOf = ({ search: [ticker, name] }, q) => (ticker === q || ticker.split('.')[0] === q ? 0 : name.startsWith(q) ? 1 : ticker.startsWith(q) ? 2 : name.includes(q) ? 3 : 4);
  function openFinder() {
    if (document.querySelector('.c-finder')) return;
    const pages = navGroups.flatMap((g) => [...g.querySelectorAll('a')].map((a) => ({ href: a.getAttribute('href'), label: a.textContent, group: navToggle(g).textContent })));
    const dialog = document.createElement('dialog');
    dialog.className = 'c-dialog c-finder';
    dialog.setAttribute('aria-label', t('nav.find'));
    dialog.innerHTML = `<input type="text" role="combobox" aria-expanded="true" aria-controls="finder-list" aria-label="${t('nav.find')}" placeholder="${t('nav.findHint')}" autocomplete="off" spellcheck="false"><ul id="finder-list" role="listbox"></ul>`;
    document.body.appendChild(dialog);
    const input = dialog.querySelector('input'); const list = dialog.querySelector('ul');
    let hits = []; let at = 0; let companies = known?.list ?? [];
    const ready = knownCompanies().then((list) => { companies = list; if (dialog.open) draw(); }).catch(() => { /* the pages are still found */ });
    const draw = () => {
      const q = plain(input.value).trim();
      const found = pages.filter((p) => !q || plain(`${p.group} ${p.label}`).includes(q)); const begins = (p) => plain(p.label).startsWith(q);
      // Only companies that exist: “airbus” led to an error page.
      const stocks = q.length < 2 ? [] : companies.map((c) => ({ ...c, rank: rankOf(c, q) })).filter((c) => c.rank < 4).sort((a, b) => a.rank - b.rank).slice(0, 8).map((c) => ({ href: `/analyses/${encodeURIComponent(c.ticker)}`, label: `${c.ticker} — ${c.name}`, group: t('nav.findTicker') }));
      hits = [...found.filter(begins), ...stocks, ...found.filter((p) => !begins(p))];
      at = 0; mark();
    };
    const mark = () => {
      list.innerHTML = hits.length ? hits.map((p, i) => `<li role="option" id="finder-${i}" aria-selected="${i === at}" data-href="${esc(p.href)}"><span>${esc(p.label)}</span><small>${esc(p.group)}</small></li>`).join('') : `<li class="is-empty">${t('nav.findNone')}</li>`;
      input.setAttribute('aria-activedescendant', hits.length ? `finder-${at}` : '');
      list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    };
    const go = (href) => { dialog.close(); if (href) navigate(href); };
    input.addEventListener('input', draw);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % Math.max(1, hits.length); mark(); }
      if (e.key === 'Enter') { e.preventDefault(); ready.then(() => go(hits[at]?.href)); }
    });
    dialog.addEventListener('click', (e) => { const li = e.target.closest('[data-href]'); if (li) go(li.dataset.href); else if (e.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => dialog.remove());
    draw();
    dialog.showModal();
  }
  const finderButton = document.getElementById('nav-find');
  if (finderButton) finderButton.addEventListener('click', openFinder);
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-link]');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(a.getAttribute('href'));
  });
  window.addEventListener('popstate', () => navigate(window.location.pathname, false));

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
  }
  applyPreferences();
  applyStaticLabels();

  // --- Interactions 3D : inclinaison douce des cartes au survol ---
  // Option des Paramètres (désactivée par défaut, toujours coupée en mouvement réduit), limitée à une
  // mesure par image (requestAnimationFrame) pour ne pas forcer de recalcul de mise en page à chaque
  // événement de pointeur.
  if (typeof document.addEventListener === 'function') {
    let tiltedCard = null;
    const resetTilt = (card) => {
      if (card) card.style.transform = '';
      if (tiltedCard && tiltedCard !== card) tiltedCard = null;
    };
    let tiltFrame = 0;
    let lastPointer = null;
    document.addEventListener('pointermove', (ev) => {
      lastPointer = ev;
      if (tiltFrame || typeof requestAnimationFrame !== 'function') return;
      tiltFrame = requestAnimationFrame(() => { tiltFrame = 0; tiltAt(lastPointer); });
    });
    const tiltAt = (e) => {
      if (prefs.cardTilt !== 'on' || reducedMotionWanted()) {
        resetTilt(tiltedCard);
        return;
      }
      // Inclinaison douce des cartes au survol ; les zones qui demandent
      // du calme (paramètres) restent stables, et une carte quittée est
      // remise à plat au lieu d'être laissée inclinée.
      const card = e.target && e.target.closest ? e.target.closest('.c-card') : null;
      const staticCard = card && (card.classList.contains('c-login__card') || card.closest('[data-motion="off"]'));
      if (!card || staticCard) {
        resetTilt(tiltedCard);
        return;
      }
      if (card !== tiltedCard) {
        resetTilt(tiltedCard);
        tiltedCard = card;
      }
      const r = card.getBoundingClientRect();
      if (r.width && r.height) {
        const dx = (e.clientX - r.left) / r.width - 0.5;
        const dy = (e.clientY - r.top) / r.height - 0.5;
        card.style.transform = `perspective(900px) rotateY(${(dx * 4).toFixed(2)}deg) rotateX(${(-dy * 4).toFixed(2)}deg) translateY(-3px)`;
      }
    };
    document.addEventListener('pointerleave', () => {
      document.querySelectorAll('.c-card').forEach((card) => { card.style.transform = ''; });
      tiltedCard = null;
    }, true);
  }

  try {
    const remembered = navGroups.find((g) => g.id === window.localStorage.getItem(NAV_KEY));
    if (remembered && !navGroups.some((g) => g.classList.contains('is-open'))) setGroupOpen(remembered, true);
  } catch { /* sans stockage */ }
  refreshSessionBadge();
  refreshHealth();
  syncDesktopLocale();
  const startRoute = config.initialRoute || window.location.pathname;
  navigate(startRoute === '/' && prefs.home !== '/' ? prefs.home : startRoute, startRoute === '/' && prefs.home !== '/');
