// Fragment du client SPA — Journal, méthode, accès, styleguide.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  // ---------------------------------------------------------------------------
  // Journal
  // ---------------------------------------------------------------------------
  /** The profile of a request is stored as its form sends it. */
  const accessProfile = (value) => { const name = { particulier: 'private', professionnel: 'professional', institutionnel: 'institutional', presse: 'press' }[value]; return name ? t(`access.profile.${name}`) : esc(value); };
  const JOURNAL_PAGE = 20;
  async function renderJournal(offset = 0) {
    const data = await api(`/api/v1/journal?limit=${JOURNAL_PAGE}&offset=${offset}`);
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        ${pageHeader(t('journal.kicker'), t('journal.title'), `<a href="/methode" data-link class="c-btn c-btn--ghost c-btn--sm">${t('journal.methodLink')}</a>`)}
        ${data.posts.length ? `<div class="c-grid-2">
          ${data.posts.map((p) => `
            <article class="c-card">
              <div class="c-card__label"><span>${esc(dateFr(p.published_at) || p.published_at)}</span><span>${esc(p.source || '')}</span></div>
              <h2><a href="/journal/${encodeURIComponent(p.slug)}" data-link style="color:var(--text-hi);text-decoration:none;">${esc(p.title)}</a></h2>
              <p>${esc(p.excerpt)}</p>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">${(p.tags || []).map((t) => `<span class="c-chip c-chip--fait">${esc(t)}</span>`).join('')}</div>
            </article>`).join('')}
        </div>` : `<section class="c-panel">${emptyState(t('journal.noPosts'), t('journal.noPostsHint'))}</section>`}
        ${data.posts.length ? `<p class="t-micro">${data.pagination.total > data.posts.length ? t('journal.shown', { from: offset + 1, to: offset + data.posts.length, total: data.pagination.total }) : t('journal.articles', { total: data.pagination.total })}</p>` : ''}
        ${data.pagination.total > JOURNAL_PAGE ? `<div style="display:flex;gap:12px;"><button type="button" class="c-btn" id="journal-prev" ${offset === 0 ? 'disabled' : ''}>${t('common.previous')}</button><button type="button" class="c-btn" id="journal-next" ${data.pagination.has_more ? '' : 'disabled'}>${t('common.next')}</button></div>` : ''}
      </div>`;
    const turn = (to) => renderJournal(Math.max(0, to)).then(() => { window.scrollTo(0, 0); }).catch((err) => notify(err.message, 'error'));
    document.getElementById('journal-prev')?.addEventListener('click', () => turn(offset - JOURNAL_PAGE)); document.getElementById('journal-next')?.addEventListener('click', () => turn(offset + JOURNAL_PAGE));
  }

  async function renderJournalPost(slug) {
    const { post } = await api(`/api/v1/journal/${encodeURIComponent(slug)}`);
    root.innerHTML = `
      <article style="display:grid;gap:18px;max-width:78ch;">
        <div>
          <a href="/journal" data-link class="c-btn c-btn--ghost c-btn--sm">${t('journal.back')}</a>
        </div>
        <header style="display:grid;gap:8px;">
          <span class="t-micro">${esc(dateFr(post.published_at) || post.published_at)} · ${esc(post.source || '')}</span>
          <h1>${esc(post.title)}</h1>
          <p>${esc(post.excerpt)}</p>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">${(post.tags || []).map((t) => `<span class="c-chip c-chip--fait">${esc(t)}</span>`).join('')}</div>
        </header>
        <div class="c-card c-prose">${renderMarkdown(post.body_md)}</div>
      </article>`;
  }

  // ---------------------------------------------------------------------------
  // Méthode, accès, styleguide
  // ---------------------------------------------------------------------------
  function renderMethode() {
    root.innerHTML = `
      <div style="display:grid;gap:22px;max-width:92ch;">
        <h1>${t('method.title')}</h1>
        <p>${t('method.intro')}</p>

        <section class="c-card">
          <div class="c-card__label">${t('method.pipelineTitle')}</div>
          <ol style="margin:0;padding-left:20px;display:grid;gap:6px;color:var(--text-mid);">
            <li><strong>INGEST</strong> — ${t('method.stage.ingest')}</li>
            <li><strong>CONTEXT</strong> — ${t('method.stage.context')}</li>
            <li><strong>ANALYZE</strong> — ${t('method.stage.analyze')}</li>
            <li><strong>FORECAST</strong> — ${t('method.stage.forecast')}</li>
            <li><strong>PERSIST</strong> — ${t('method.stage.persist')}</li>
          </ol>
        </section>

        <section class="c-card">
          <div class="c-card__label">${t('method.layersTitle')}</div>
          <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
            <table class="c-table">
              <thead><tr><th>${t('method.layer')}</th><th class="is-num">${t('method.weight')}</th><th class="is-num">${t('method.halfLife')}</th><th>${t('method.role')}</th></tr></thead>
              <tbody>
                <tr><td>${t('method.layer.fundamentals')}</td><td class="is-num">25 %</td><td class="is-num">90</td><td>${t('method.role.fundamentals')}</td></tr>
                <tr><td>${t('method.layer.dividends')}</td><td class="is-num">12 %</td><td class="is-num">180</td><td>${t('method.role.dividends')}</td></tr>
                <tr><td>${t('method.layer.macro')}</td><td class="is-num">15 %</td><td class="is-num">60</td><td>${t('method.role.macro')}</td></tr>
                <tr><td>${t('method.layer.news')}</td><td class="is-num">15 %</td><td class="is-num">21</td><td>${t('method.role.news')}</td></tr>
                <tr><td>${t('method.layer.policy')}</td><td class="is-num">10 %</td><td class="is-num">120</td><td>${t('method.role.policy')}</td></tr>
                <tr><td>${t('method.layer.sector')}</td><td class="is-num">13 %</td><td class="is-num">90</td><td>${t('method.role.sector')}</td></tr>
                <tr><td>${t('method.layer.discord')}</td><td class="is-num">10 %</td><td class="is-num">14</td><td>${t('method.role.discord')}</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="c-grid-2">
          <div class="c-card">
            <div class="c-card__label">${t('method.calibration')}</div>
            <p>${t('method.calibrationBody')}</p>
          </div>
          <div class="c-card">
            <div class="c-card__label">${t('method.modelTitle')}</div>
            <p>${t('method.modelBody')}</p>
          </div>
          <div class="c-card">
            <div class="c-card__label">${t('method.discordTitle')}</div>
            <p>${t('method.discordBody')}</p>
          </div>
        </section>

        <section class="c-card">
          <div class="c-card__label">${t('method.riskTitle')}</div>
          <p>${t('method.riskBody')}</p>
        </section>

        <section class="c-card">
          <div class="c-card__label">${t('method.memoryTitle')}</div>
          <p>${t('method.memoryBody')}</p>
        </section>

        <section class="c-card">
          <div class="c-card__label">${t('method.missingTitle')}</div>
          <p>${t('method.missingBody')}</p>
        </section>
      </div>`;
  }

  async function renderAcces() {
    root.innerHTML = `
      <div style="display:grid;gap:20px;max-width:72ch;">
        <h1>${t('access.title')}</h1>
        <p>${t('access.intro')}</p>
        <form class="c-card" id="access-form" novalidate>
          <div class="c-card__label">${t('access.formTitle')}</div>
          <div class="c-grid-2">
            <div class="c-field"><label for="ac-prenom">${t('access.firstName')}</label><input id="ac-prenom" name="prenom" autocomplete="given-name" required></div>
            <div class="c-field"><label for="ac-nom">${t('access.lastName')}</label><input id="ac-nom" name="nom" autocomplete="family-name" required></div>
          </div>
          <div class="c-grid-2">
            <div class="c-field"><label for="ac-email">${t('access.email')}</label><input id="ac-email" name="email" type="email" autocomplete="email" required></div>
            <div class="c-field"><label for="ac-tel">${t('access.phone')}</label><input id="ac-tel" name="telephone" type="tel" autocomplete="tel"></div>
          </div>
          ${choiceGroup({ name: 'profil', id: 'ac-profil', label: t('access.profile'), selected: null, required: true, options: [{ value: 'particulier', label: t('access.profile.private') }, { value: 'professionnel', label: t('access.profile.professional') }, { value: 'institutionnel', label: t('access.profile.institutional') }, { value: 'presse', label: t('access.profile.press') }] })}
          <div class="c-field"><label for="ac-objectif">${t('access.objective')}</label><textarea id="ac-objectif" name="objectif" rows="3" maxlength="240" required placeholder="${t('access.objectivePlaceholder')}"></textarea></div>
          <div class="c-field c-honeypot" aria-hidden="true"><label for="ac-company">${t('access.companyHoneypot')}</label><input id="ac-company" name="_company" tabindex="-1" autocomplete="off"></div>
          <label style="display:flex;gap:10px;align-items:flex-start;font-size:13px;"><input id="ac-rgpd" type="checkbox" required> <span>${t('access.rgpd')}</span></label>
          <div style="display:flex;justify-content:flex-end;gap:10px;">
            <button type="submit" class="c-btn c-btn--primary" id="ac-submit">${t('access.submit')}</button>
          </div>
          <div id="ac-result" role="status" aria-live="polite"></div>
        </form>
      </div>`;

    const form = document.getElementById('access-form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const result = document.getElementById('ac-result');
      const submit = document.getElementById('ac-submit');
      const payload = {
        prenom: document.getElementById('ac-prenom').value.trim(),
        nom: document.getElementById('ac-nom').value.trim(),
        email: document.getElementById('ac-email').value.trim(),
        telephone: document.getElementById('ac-tel').value.trim() || null,
        profil: choiceValue(form, 'profil'),
        objectif: document.getElementById('ac-objectif').value.trim(),
        rgpd: document.getElementById('ac-rgpd').checked,
        _company: document.getElementById('ac-company').value,
      };
      submit.disabled = true;
      try {
        const res = await api('/api/v1/access-requests', { method: 'POST', body: JSON.stringify(payload) });
        result.innerHTML = `<div class="c-card" style="border-color:var(--accent-line);"><div class="c-card__label">${t('access.saved')}</div><p>${t('access.reference')} <strong class="t-mono t-accent">${esc(res.reference)}</strong> · ${t('access.status')} ${t(`access.state.${res.status}`)}. ${t('access.keepReference')}</p></div>`;
        form.reset();
      } catch (err) {
        result.innerHTML = `<p class="t-down">${esc(err.message)}</p>`;
      } finally {
        submit.disabled = false;
      }
    });
  }

  function renderStyleguide() {
    const swatch = (name, value) => `<div style="display:grid;gap:6px;"><div style="height:56px;border-radius:6px;border:1px solid var(--line-base);background:${value};"></div><span class="t-micro">${name}</span><code style="font-size:11px;color:var(--text-low);">${value}</code></div>`;
    root.innerHTML = `
      <div style="display:grid;gap:26px;">
        <h1>${t('styleguide.title')}</h1>
        <p>${t('styleguide.intro')}</p>

        <section class="c-card">
          <div class="c-card__label">${t('styleguide.colors')}</div>
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:12px;">
            ${swatch(t('styleguide.swatch.background'), 'var(--bg-base)')}
            ${swatch(t('styleguide.swatch.elev1'), 'var(--bg-elev-1)')}
            ${swatch(t('styleguide.swatch.elev2'), 'var(--bg-elev-2)')}
            ${swatch(t('styleguide.swatch.text'), 'var(--text-hi)')}
            ${swatch(t('styleguide.swatch.textMid'), 'var(--text-mid)')}
            ${swatch(t('styleguide.swatch.accent'), 'var(--accent)')}
            ${swatch(t('styleguide.swatch.up'), 'var(--up)')}
            ${swatch(t('styleguide.swatch.down'), 'var(--down)')}
            ${swatch(t('styleguide.swatch.warn'), 'var(--warn)')}
            ${swatch(t('styleguide.swatch.info'), 'var(--info)')}
          </div>
        </section>

        <section class="c-card">
          <div class="c-card__label">${t('styleguide.brand')}</div>
          <div class="c-list__row" style="justify-content:flex-start;gap:24px;align-items:center;">${['dark', 'light'].map((v) => `<img src="/brand/aegis-primary-${v}.svg" alt="" height="44" style="padding:14px 18px;background:${v === 'dark' ? '#0A0F14' : '#FFFFFF'};border:1px solid var(--line-base);">`).join('')}<img src="/brand/aegis-app-icon.svg" alt="" width="64" height="64"></div>
        </section>
        <section class="c-card">
          <div class="c-card__label">${t('styleguide.dataKinds')}</div>
          <div class="c-list__row" style="justify-content:flex-start;gap:18px;">${['real', 'historical', 'simulated', 'estimated', 'demo', 'missing'].map(kindTag).join('')}</div>
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:12px;">${[1, 2, 3, 4].map((n) => swatch(t('styleguide.series', { n }), `var(--cat-${n})`)).join('')}</div>
        </section>
        <section class="c-card">
          <div class="c-card__label">${t('styleguide.typography')}</div>
          <h1>${t('styleguide.h1')}</h1>
          <h2>${t('styleguide.h2')}</h2>
          <h3>${t('styleguide.h3')}</h3>
          <p>${t('styleguide.body')}</p>
          <span class="t-micro">${t('styleguide.micro')}</span>
        </section>

        <section class="c-card">
          <div class="c-card__label">${t('styleguide.buttons')}</div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
            <button type="button" class="c-btn c-btn--primary">${t('styleguide.primaryAction')}</button>
            <button type="button" class="c-btn c-btn--ghost">${t('styleguide.secondaryAction')}</button>
            <button type="button" class="c-btn c-btn--ghost c-btn--sm">${t('styleguide.smallButton')}</button>
            <button type="button" class="c-btn c-btn--primary" disabled>${t('styleguide.disabled')}</button>
            <a href="/styleguide" data-link class="c-btn c-btn--ghost c-btn--sm">${t('styleguide.internalLink')}</a>
          </div>
        </section>

        <section class="c-card">
          <div class="c-card__label">${t('styleguide.labels')}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <span class="c-chip c-chip--fait">${t('common.fact')}</span>
            <span class="c-chip c-chip--estimation">${t('common.estimate')}</span>
            <span class="c-chip c-chip--hypothese">${t('common.hypothesis')}</span>
            <span class="c-chip c-chip--up">${t('common.rise')}</span>
            <span class="c-chip c-chip--down">${t('common.fall')}</span>
            <span class="c-chip c-chip--warn">${t('common.review')}</span>
            ${t('common.missing')}
          </div>
          <div style="display:flex;gap:16px;flex-wrap:wrap;">
            <span class="c-status c-status--ok"><span class="c-status__dot"></span>${t('common.operational')}</span>
            <span class="c-status c-status--degraded"><span class="c-status__dot"></span>${t('common.degraded')}</span>
            <span class="c-status c-status--down"><span class="c-status__dot"></span>${t('common.unavailable')}</span>
          </div>
        </section>

        <section class="c-card">
          <div class="c-card__label">${t('styleguide.formFields')}</div>
          <div class="c-grid-2">
            <div class="c-field"><label for="sg-input">${t('styleguide.textField')}</label><input id="sg-input" placeholder="${t('styleguide.textPlaceholder')}"></div>
            ${choiceGroup({ name: 'sg-choice', id: 'sg-select', label: t('styleguide.listField'), options: [{ value: 'a', label: 'Option A' }, { value: 'b', label: 'Option B' }] })}
          </div>
        </section>

        <section class="c-card">
          <div class="c-card__label">${t('styleguide.table')}</div>
          <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
            <table class="c-table">
              <thead><tr><th>${t('styleguide.column')}</th><th class="is-num">${t('styleguide.numeric')}</th><th>${t('common.status')}</th></tr></thead>
              <tbody>
                <tr><td>${t('styleguide.exampleRow')}</td><td class="is-num">172,90 €</td><td><span class="c-chip c-chip--up">OK</span></td></tr>
                <tr><td>${t('styleguide.otherRow')}</td><td class="is-num">${t('common.missing')}</td><td><span class="c-chip c-chip--warn">${t('common.review')}</span></td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="c-card">
          <div class="c-card__label">${t('styleguide.a11y')}</div>
          <ul style="margin:0;padding-left:20px;color:var(--text-mid);display:grid;gap:6px;">
            <li>${t('styleguide.a11y.skip')}</li>
            <li>${t('styleguide.a11y.keyboard')}</li>
            <li>${t('styleguide.a11y.status')}</li>
            <li>${t('styleguide.a11y.theme')}</li>
          </ul>
        </section>
      </div>`;
  }

