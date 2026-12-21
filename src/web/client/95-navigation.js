// Fragment du client SPA — Navigation, badges, démarrage.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  async function navigate(pathname, push = true) {
    const clean = pathname.replace(/\/+$/, '') || '/';
    if (push && window.location.pathname !== clean) {
      window.history.pushState({}, '', clean);
    }
    navLinks.forEach((a) => {
      const href = a.getAttribute('href');
      const active = href === '/' ? clean === '/' : clean === href || clean.startsWith(`${href}/`);
      if (active) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    closeNav();
    navToggles.forEach((button) => {
      const panel = document.getElementById(button.getAttribute('aria-controls'));
      button.classList.toggle('is-active', Boolean(panel.querySelector('[aria-current="page"]')));
    });
    disposeCharts();
    const match = ROUTES.map(([re, fn]) => [re.exec(clean), fn]).find(([m]) => m);
    try {
      if (match) await match[1](match[0]);
      else renderNotFound();
    } catch (err) {
      root.innerHTML = errorCard(err);
    } finally {
      // Un splash ne doit jamais masquer un terminal rendu (ou son erreur).
      const splash = document.getElementById('app-splash');
      if (splash) { splash.hidden = true; splash.setAttribute('aria-hidden', 'true'); }
    }
  }

  /** Nombre de déclenchements non lus dans le lien de navigation « Alertes » (session avec read:data). */
  async function refreshAlertsBadge(scopes) {
    const link = document.getElementById('nav-alerts-link');
    if (!link) return;
    const base = t('nav.alerts');
    const canRead = Array.isArray(scopes) && (scopes.includes('read:data') || scopes.includes('admin:jobs'));
    let unread = 0;
    if (canRead) {
      try { unread = (await api('/api/v1/alerts/events?unread=1&limit=1')).unread || 0; } catch { unread = 0; }
    }
    link.textContent = unread > 0 ? `${base} (${unread})` : base;
    if (unread > 0) link.setAttribute('aria-label', t('nav.alertsUnread', { n: unread }));
    else link.removeAttribute('aria-label');
  }

  async function refreshSessionBadge() {
    const badge = document.getElementById('session-badge');
    if (!badge) return;
    try {
      const me = await api('/api/v1/auth/me');
      badge.textContent = me.authenticated ? t('common.sessionNamed', { name: me.principal.name }) : t('common.notConnected');
      badge.className = `c-chip ${me.authenticated ? 'c-chip--up' : 'c-chip--fait'}`;
      refreshAlertsBadge(me.authenticated ? (me.principal.scopes || []) : null);
    } catch {
      badge.textContent = t('common.unknownSession');
    }
  }

  const navToggles = [...document.querySelectorAll('.c-nav__toggle')];
  function closeNav(except = null) {
    navToggles.forEach((button) => {
      if (button === except) return;
      button.setAttribute('aria-expanded', 'false');
      document.getElementById(button.getAttribute('aria-controls')).hidden = true;
    });
  }
  navToggles.forEach((button) => button.addEventListener('click', () => {
    const expanded = button.getAttribute('aria-expanded') !== 'true';
    closeNav();
    button.setAttribute('aria-expanded', String(expanded));
    document.getElementById(button.getAttribute('aria-controls')).hidden = !expanded;
  }));
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const open = navToggles.find((button) => button.getAttribute('aria-expanded') === 'true');
    closeNav();
    if (open) open.focus();
  });
  document.addEventListener('focusin', (event) => {
    if (!event.target.closest('#main-nav')) closeNav();
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#main-nav') || e.target.closest('a[data-link]')) closeNav();
    const a = e.target.closest('a[data-link]');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(a.getAttribute('href'));
  });
  window.addEventListener('popstate', () => navigate(window.location.pathname, false));

  const themeBtn = document.getElementById('app-theme-btn');
  const SUN_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
  const MOON_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
  function applyTheme(theme) {
    const selected = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', selected);
    if (themeBtn) {
      themeBtn.innerHTML = selected === 'dark' ? SUN_ICON : MOON_ICON;
      const label = selected === 'dark' ? t('common.themeToLight') : t('common.themeToDark');
      themeBtn.setAttribute('aria-label', label);
      themeBtn.setAttribute('title', label);
    }
  }
  const savedTheme = localStorage.getItem('meridien_theme') || config.themeDefault || 'dark';
  applyTheme(savedTheme);
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      try { localStorage.setItem('meridien_theme', next); } catch { /* stockage indisponible */ }
    });
  }
  applyStaticLabels();

  // --- Interactions 3D : inclinaison douce des cartes au survol (désactivée si mouvement réduit) ---
  const prefersReducedMotion = typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!prefersReducedMotion && typeof document.addEventListener === 'function') {
    let tiltedCard = null;
    const resetTilt = (card) => {
      if (card) card.style.transform = '';
      if (tiltedCard && tiltedCard !== card) tiltedCard = null;
    };
    document.addEventListener('pointermove', (e) => {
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
      // Inclinaison réactive de la scène 3D du globe selon le pointeur (profondeur)
      const scene = document.querySelector('.c-hero3d__scene');
      if (scene) {
        const r = scene.getBoundingClientRect();
        if (r.width && r.height) {
          const dx = (e.clientX - r.left) / r.width - 0.5;
          const dy = (e.clientY - r.top) / r.height - 0.5;
          scene.style.transform = `perspective(900px) rotateX(${(-dy * 6).toFixed(2)}deg) rotateY(${(dx * 6).toFixed(2)}deg)`;
        }
      }
    });
    document.addEventListener('pointerleave', () => {
      document.querySelectorAll('.c-card').forEach((card) => { card.style.transform = ''; });
      tiltedCard = null;
      const scene = document.querySelector('.c-hero3d__scene');
      if (scene) scene.style.transform = '';
    }, true);
  }

  refreshSessionBadge();
  refreshHealth();
  navigate(config.initialRoute || window.location.pathname, false);
