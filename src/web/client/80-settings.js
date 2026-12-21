// Fragment du client SPA — Page introuvable, paramètres.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  function renderNotFound() {
    root.innerHTML = `
      <div style="display:grid;gap:16px;max-width:60ch;">
        <span class="t-micro">${t('notfound.kicker')}</span>
        <h1>${t('notfound.title')}</h1>
        <p>${t('notfound.body')}</p>
        <div><a href="/" data-link class="c-btn c-btn--primary">${t('notfound.back')}</a></div>
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // Paramètres
  // ---------------------------------------------------------------------------
  function renderSettings() {
    const currentTheme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    root.innerHTML = `
      <div style="display:grid;gap:20px;max-width:82ch;" data-motion="off">
        ${pageHeader(t('settings.kicker'), t('settings.title'))}
        <section class="c-card">
          <div class="c-card__label">${t('settings.language')}</div>
          <p>${t('settings.languageHelp')}</p>
          <div class="c-seg" role="radiogroup" aria-label="${t('settings.language')}">
            <button type="button" class="c-seg__btn ${locale === 'fr-FR' ? 'is-active' : ''}" data-locale="fr-FR" role="radio" aria-checked="${locale === 'fr-FR'}">${t('common.french')}</button>
            <button type="button" class="c-seg__btn ${locale === 'en' ? 'is-active' : ''}" data-locale="en" role="radio" aria-checked="${locale === 'en'}">${t('common.english')}</button>
          </div>
          <p class="t-micro">${t('settings.note')}</p>
        </section>
        <section class="c-card">
          <div class="c-card__label">${t('settings.theme')}</div>
          <p>${t('settings.themeHelp')}</p>
          <div class="c-seg" role="radiogroup" aria-label="${t('settings.theme')}">
            <button type="button" class="c-seg__btn ${currentTheme === 'dark' ? 'is-active' : ''}" data-theme-setting="dark" role="radio" aria-checked="${currentTheme === 'dark'}">${t('settings.themeDark')}</button>
            <button type="button" class="c-seg__btn ${currentTheme === 'light' ? 'is-active' : ''}" data-theme-setting="light" role="radio" aria-checked="${currentTheme === 'light'}">${t('settings.themeLight')}</button>
          </div>
        </section>
      </div>`;
    root.querySelectorAll('[data-locale]').forEach((btn) => btn.addEventListener('click', () => { switchLocale(btn.dataset.locale); }));
    root.querySelectorAll('[data-theme-setting]').forEach((btn) => btn.addEventListener('click', () => {
      const next = btn.dataset.themeSetting === 'light' ? 'light' : 'dark';
      applyTheme(next);
      try { localStorage.setItem('meridien_theme', next); } catch { /* stockage indisponible */ }
      notify(t('settings.themeSaved', { theme: t(next === 'dark' ? 'settings.themeDark' : 'settings.themeLight') }), 'ok');
    }));
  }

  async function switchLocale(next) {
    const normalized = normalizeLocale(next);
    if (!normalized || normalized === locale || !I18N[normalized]) return;
    locale = normalized;
    document.documentElement.setAttribute('lang', normalized === 'en' ? 'en' : 'fr');
    try { localStorage.setItem('meridien_locale', normalized); } catch { /* stockage indisponible */ }
    applyStaticLabels();
    await navigate(window.location.pathname, false);
    notify(t('settings.languageSaved', { lang: t(normalized === 'en' ? 'common.english' : 'common.french') }), 'ok');
  }

  function applyStaticLabels() {
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(key);
    });
    const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    const label = current === 'dark' ? t('common.themeToLight') : t('common.themeToDark');
    if (themeBtn) {
      themeBtn.setAttribute('aria-label', label);
      themeBtn.setAttribute('title', label);
    }
    document.title = t('app.title', { brand: config.brandName });
  }

