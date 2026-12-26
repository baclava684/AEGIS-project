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
    const L = (key) => t(`settings.${key}`);
    const opts = (field, keys) => PREF_CHOICES[field].map((value, i) => ({ value, label: L(`${field}.${keys ? keys[i] : value}`) }));
    const homeOptions = PREF_CHOICES.home.map((value) => ({ value, label: esc(navLinks.find((a) => a.getAttribute('href') === value)?.textContent.trim() || value) }));
    const swatches = ACCENT_PRESETS.map((p) => {
      const color = p[effectiveTheme()];
      const on = prefs.accent === p.id;
      return `<button type="button" class="c-swatch" role="radio" aria-checked="${on}" data-accent="${p.id}" style="background:${color};" aria-label="${L(`accent.${p.id}`)}" title="${L(`accent.${p.id}`)}"></button>`;
    }).join('');
    const customValue = HEX_RE.test(prefs.accent) ? prefs.accent : resolveAccent().color;
    root.innerHTML = `
      <div style="display:grid;gap:20px;" data-motion="off">
        ${pageHeader(t('settings.kicker'), t('settings.title'))}
        <p style="max-width:80ch;">${L('introFull')}</p>
        <div id="desktop-card"></div>
        <form id="prefs-form" class="c-settings-grid" novalidate>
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
            <p>${L('themeHelpFull')}</p>
            ${choiceGroup({ name: 'theme', label: t('settings.theme'), options: opts('theme'), selected: prefs.theme })}
          </section>
          <section class="c-card">
            <div class="c-card__label">${L('accentTitle')}</div>
            <p>${L('accentHelp')}</p>
            <div class="c-swatches" role="radiogroup" aria-label="${L('accentTitle')}">
              ${swatches}
              <label style="display:inline-flex;align-items:center;gap:8px;font-size:13px;">${L('accentCustom')}
                <input type="color" class="c-color-input" id="pref-accent-custom" value="${esc(customValue)}"></label>
            </div>
            <p class="t-micro" id="pref-contrast" aria-live="polite"></p>
          </section>
          <section class="c-card">
            <div class="c-card__label">${L('marketTitle')}</div>
            <p>${L('marketHelp')}</p>
            ${choiceGroup({ name: 'market', label: L('marketTitle'), options: opts('market'), selected: prefs.market })}
          </section>
          <section class="c-card">
            <div class="c-card__label">${L('layoutTitle')}</div>
            ${choiceGroup({ name: 'density', label: L('densityLabel'), options: opts('density'), selected: prefs.density })}
            ${choiceGroup({ name: 'width', label: L('widthLabel'), options: opts('width'), selected: prefs.width })}
            ${choiceGroup({ name: 'sidebar', label: L('sidebarLabel'), options: opts('sidebar'), selected: prefs.sidebar })}
            ${choiceGroup({ name: 'radius', label: L('radiusLabel'), options: opts('radius'), selected: prefs.radius })}
          </section>
          <section class="c-card">
            <div class="c-card__label">${L('typeTitle')}</div>
            ${choiceGroup({ name: 'fontScale', label: L('fontScaleLabel'), options: PREF_CHOICES.fontScale.map((v) => ({ value: v, label: `${v} %` })), selected: prefs.fontScale })}
            ${choiceGroup({ name: 'font', label: L('fontLabel'), options: opts('font'), selected: prefs.font })}
          </section>
          <section class="c-card">
            <div class="c-card__label">${L('motionTitle')}</div>
            <p>${L('motionHelp')}</p>
            ${choiceGroup({ name: 'motion', label: L('motionLabel'), options: opts('motion'), selected: prefs.motion })}
            ${choiceGroup({ name: 'cardTilt', label: L('tiltLabel'), options: opts('cardTilt'), selected: prefs.cardTilt })}
          </section>
          <section class="c-card">
            <div class="c-card__label">${L('startTitle')}</div>
            ${choiceGroup({ name: 'home', label: L('homeLabel'), options: homeOptions, selected: prefs.home, compact: true })}
            ${choiceGroup({ name: 'refresh', label: L('refreshLabel'), options: opts('refresh'), selected: prefs.refresh })}
          </section>
          <section class="c-card">
            <div class="c-card__label">${L('previewTitle')}</div>
            <div class="c-preview">
              <button type="button" class="c-btn c-btn--primary c-btn--sm" tabindex="-1">${L('previewButton')}</button>
              <span class="c-chip c-chip--up">+2,41 %</span>
              <span class="c-chip c-chip--down">−1,18 %</span>
              <span class="t-accent">${L('previewAccent')}</span>
              <span class="t-up">▲ 128,40</span><span class="t-down">▼ 96,12</span>
            </div>
          </section>
          <section class="c-card">
            <div class="c-card__label">${L('backupTitle')}</div>
            <p>${L('backupHelp')}</p>
            <div style="display:flex;flex-wrap:wrap;gap:8px;">
              <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="prefs-export">${L('export')}</button>
              <label class="c-btn c-btn--ghost c-btn--sm" style="cursor:pointer;">${L('import')}<input type="file" id="prefs-import" accept="application/json,.json" hidden></label>
              <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="prefs-reset">${L('reset')}</button>
            </div>
          </section>
        </form>
        <section class="c-card" id="settings-obsidian"></section>
        <section class="c-card">
          <div class="c-card__label">${L('opsTitle')}</div>
          <p>${L('opsHelp')}</p>
          <div><a href="/operations" data-link class="c-btn c-btn--ghost c-btn--sm">${L('opsLink')}</a> <a href="/admin" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.adminConsole')}</a></div>
        </section>
      </div>`;

    const form = root.querySelector('#prefs-form');
    const contrastEl = root.querySelector('#pref-contrast');
    const showContrast = () => {
      const a = resolveAccent();
      const ratio = a.ratio.toFixed(2).replace('.', locale === 'en' ? '.' : ',');
      contrastEl.textContent = a.adjusted
        ? L('contrastAdjusted').replace('{from}', a.requested).replace('{to}', a.color).replace('{ratio}', ratio)
        : L('contrastOk').replace('{ratio}', ratio);
    };
    mountDesktopCard(document.getElementById('desktop-card'));
    const syncSwatches = () => root.querySelectorAll('[data-accent]').forEach((b) => b.setAttribute('aria-checked', String(prefs.accent === b.dataset.accent)));
    showContrast();
    form.addEventListener('submit', (e) => e.preventDefault());
    form.addEventListener('change', (e) => {
      if (!e.target || e.target.type !== 'radio') return;
      if (!Object.hasOwn(PREF_CHOICES, e.target.name)) return;
      savePrefs({ [e.target.name]: e.target.value });
      showContrast();
      if (e.target.name === 'theme') renderSettings();
    });
    root.querySelectorAll('[data-accent]').forEach((btn) => btn.addEventListener('click', () => {
      savePrefs({ accent: btn.dataset.accent });
      syncSwatches();
      showContrast();
    }));
    root.querySelector('#pref-accent-custom').addEventListener('input', (e) => {
      if (!HEX_RE.test(e.target.value)) return;
      savePrefs({ accent: e.target.value.toUpperCase() });
      syncSwatches();
      showContrast();
    });
    root.querySelector('#prefs-export').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify({ format: 'aegis-prefs', version: 1, prefs, locale }, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'aegis-preferences.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    root.querySelector('#prefs-import').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        if (file.size > 64 * 1024) throw new Error(L('importTooLarge'));
        const data = JSON.parse(await file.text());
        if (!data || !/^[a-z]+-prefs$/.test(data.format)) throw new Error(L('importInvalid'));
        savePrefs(data.prefs);
        if (data.locale && normalizeLocale(data.locale) !== locale) await switchLocale(data.locale);
        else renderSettings();
        notify(L('importDone'), 'ok');
      } catch (err) {
        notify(err.message || L('importInvalid'), 'error');
      }
    });
    root.querySelector('#prefs-reset').addEventListener('click', () => {
      savePrefs({ ...PREF_DEFAULTS });
      renderSettings();
      notify(L('resetDone'), 'ok');
    });
    root.querySelectorAll('[data-locale]').forEach((btn) => btn.addEventListener('click', () => { switchLocale(btn.dataset.locale); }));
    const obsidian = root.querySelector('#settings-obsidian');
    if (typeof renderObsidianSettings === 'function') {
      Promise.resolve(renderObsidianSettings(obsidian)).catch((err) => { obsidian.innerHTML = errorCard(err); });
    } else {
      obsidian.hidden = true;
    }
  }

  /** The texts of the other language are downloaded when they are asked for. */
  const textsOf = (language) => (I18N[language] ? Promise.resolve(true) : new Promise((resolve) => {
    const script = document.createElement('script'); script.src = document.querySelector('script[data-app]').dataset[language === 'en' ? 'en' : 'fr'];
    script.onload = () => resolve(Boolean(I18N[language])); script.onerror = () => { script.remove(); resolve(false); };
    document.head.append(script);
  }));

  async function switchLocale(next) {
    const normalized = normalizeLocale(next);
    if (normalized === locale) return;
    if (!(await textsOf(normalized))) return notify(t('settings.languageUnavailable'), 'error');
    locale = normalized;
    document.documentElement.setAttribute('lang', normalized === 'en' ? 'en' : 'fr');
    try { localStorage.setItem('aegis_locale', normalized); } catch { /* stockage indisponible */ }
    syncDesktopLocale();
    applyStaticLabels();
    refreshHealth(); refreshSessionBadge(); // the state of the service, its notice and the name of the session are written in the language too
    await navigate(window.location.pathname, false);
    notify(t('settings.languageSaved', { lang: t(normalized === 'en' ? 'common.english' : 'common.french') }), 'ok');
  }

  /** Réglages propres à l'application installée ; absents dans un navigateur. */
  /** Menus et écran de lancement de l'application de bureau dans la langue de l'interface. */
  function syncDesktopLocale() { window.aegisDesktop?.update({ locale: locale === 'en' ? 'en' : 'fr' }); }

  async function mountDesktopCard(host) {
    const desk = window.aegisDesktop;
    if (!desk || !host) return;
    const s = await desk.settings();
    if (!s) return;
    const up = s.updates; // null: a version run from the sources does not update itself
    const version = (v) => (v ? `${esc(v.commit)}${v.date ? ` · ${dateTimeFr(v.date)}` : ''}${v.title ? `<br><span class="t-micro">${esc(v.title)}</span>` : ''}` : '');
    const state = up && (up.pending ? 'ready' : up.status); const button = ([id, k, main]) => `<button type="button" class="c-btn c-btn--sm${main ? ' c-btn--primary' : ''}" data-desk="${id}">${t(`desktop.${k}`)}</button>`;
    host.innerHTML = panel(t('desktop.title'), `
      ${choiceGroup({ name: 'desk-intro', label: t('desktop.intro'), options: ['full', 'short', 'none'].map((v) => ({ value: v, label: t(`desktop.intro.${v}`) })), selected: s.intro })}
      ${choiceGroup({ name: 'desk-bg', label: t('desktop.background'), options: ['on', 'off'].map((v) => ({ value: v, label: t(`desktop.background.${v}`) })), selected: s.background ? 'on' : 'off' })}
      ${up ? choiceGroup({ name: 'desk-updates', label: t('desktop.updates'), options: ['on', 'off'].map((v) => ({ value: v, label: t(`desktop.updates.${v}`) })), selected: up.enabled ? 'on' : 'off' }) : ''}
      <dl class="c-kv" style="max-width:680px;"><dt>${t('desktop.folder')}</dt><dd style="overflow-wrap:anywhere;">${esc(s.workspace || '')}</dd><dt>${t('desktop.version')}</dt><dd>${esc(s.version)}${up?.current ? ` · ${version(up.current)}` : ''}</dd>${up ? `<dt>${t('desktop.update')}</dt><dd id="desk-update" role="status">${t(`desktop.update.${state}`)}${up.pending ? `<br>${version(up.pending)}` : up.checkedAt ? `<br><span class="t-micro">${t('desktop.checkedAt', { date: dateTimeFr(up.checkedAt) })}</span>` : ''}</dd>` : ''}</dl>
      ${up ? `<div class="c-list__row" style="justify-content:flex-start;">${[...(up.pending ? [['update-apply', 'updateApply', true]] : []), ...(state === 'signin' ? [['update-signin', 'updateSignin', true]] : []), ['update-check', 'updateCheck']].map(button).join('')}</div>` : ''}
      <div class="c-list__row" style="justify-content:flex-start;">${[['data', 'openFolder'], ['folder', 'changeFolder'], ['log', 'openLog'], ['quit', 'quit']].map(button).join('')}</div>`, { foot: t('desktop.note', desk.platform === 'darwin' ? { full: 'Ctrl Cmd F', quit: 'Cmd Q' } : { full: 'F11', quit: 'Ctrl Q' }) });
    host.onchange = async () => { await desk.update({ intro: choiceValue(host, 'desk-intro'), background: choiceValue(host, 'desk-bg') === 'on', ...(up ? { updates: choiceValue(host, 'desk-updates') === 'on' } : {}) }); notify(t('desktop.saved'), 'ok'); };
    host.querySelectorAll('[data-desk]').forEach((b) => b.addEventListener('click', async () => {
      const looking = ['update-check', 'update-signin'].includes(b.dataset.desk);
      if (looking) { b.disabled = true; document.getElementById('desk-update').textContent = t('desktop.update.checking'); }
      await desk.act(b.dataset.desk);
      if (looking && host.isConnected) await mountDesktopCard(host);
    }));
  }

  function applyStaticLabels() {
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(key);
    });
    document.querySelectorAll('[data-i18n-aria]').forEach((el) => el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria'))));
    document.title = t('app.title', { brand: config.brandName });
  }

