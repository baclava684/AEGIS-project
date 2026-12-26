// Fragment du client SPA — Vue globale, liste des analyses, fiche société.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  // ---------------------------------------------------------------------------
  // Vue globale & analyses
  // ---------------------------------------------------------------------------
  /** What the followed companies published officially in the last two weeks. Nothing at all when there is none. */
  const releasesPanel = (releases) => (!releases.length ? '' : panel(t('cc.releases'), `<ul class="c-reg-list" style="margin:0;">${releases.map((r) => `<li>
    <span class="t-micro"><a href="/analyses/${encodeURIComponent(r.ticker)}" data-link class="t-mono">${esc(r.ticker)}</a> · <time datetime="${esc(r.date)}">${dateFr(r.date)}</time></span>
    ${externalLink(r.url, `${esc(r.title)}<span class="u-sr-only"> — ${t('company.regOpen')}</span>`, { otherwise: `<span>${esc(r.title)}</span>` })}</li>`).join('')}</ul>`, { foot: t('cc.releasesNote') }));

  async function renderDashboard() {
    const [overview, health, cc, regimePayload] = await Promise.all([api('/api/v1/overview'), refreshHealth(), api('/api/v1/command-center'), api('/api/v1/regime').catch(() => null)]);
    const sc = overview.scorecard;
    root.innerHTML = `
      <div class="l-stack">
        ${pageHeader(t('dashboard.kicker'), t('dashboard.title'), `
          <a href="/decisions" data-link class="c-btn c-btn--primary c-btn--sm">${t('nav.decisions')}</a>
          <a href="/rapports" data-link class="c-btn c-btn--ghost c-btn--sm">${t('dashboard.weeklyReport')}</a>
          <a href="/cross-ref" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.crossref')}</a>
          <a href="/movers" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.movers')}</a>`)}
        ${collectionNotice(cc)}
        ${commandSections(cc, regimePayload)}

        ${releasesPanel(overview.releases?.[locale] ?? [])}

        ${panel(t('cc.forecastRecord'), strip([
          { k: t('dashboard.resolved'), v: sc.n_resolved, n: `${t('dashboard.open')}${t('common.colon')}${sc.n_open} · ${t('dashboard.attested')}${t('common.colon')}${sc.n_verified} · ${t('dashboard.excluded')}${t('common.colon')}${sc.n_unverified}` },
          { k: t('dashboard.correctDirection'), v: sc.hit_rate !== null ? `${fmt(sc.hit_rate, 1)} %` : missingTag(), n: `${t('dashboard.coverage')}${t('common.colon')}${sc.coverage_p10_p90 !== null ? `${fmt(sc.coverage_p10_p90, 1)} %` : t('common.na')}` },
          { k: t('dashboard.brierMean'), v: sc.brier_mean !== null ? fmt(sc.brier_mean, 3) : missingTag(), n: t('dashboard.contractualTarget') },
          { k: t('dashboard.companiesVault'), v: overview.companies.length, n: `${t('dashboard.vaultIntegrity')}${t('common.colon')}${t(`health.${['ok', 'degraded'].includes(health?.vault?.integrity) ? health.vault.integrity : 'unchecked'}`)}` },
        ]), { flush: true, link: seeLink('/registre') })}

        <h2>${t('cc.companies')}</h2>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${esc(t('dashboard.tableAria'))}">
          <table class="c-table c-dashboard-table">
            <thead><tr><th>${t('dashboard.ticker')}</th><th>${t('dashboard.company')}</th><th>${t('dashboard.sector')}</th><th class="is-num">${t('dashboard.price')}</th><th class="is-num">${t('dashboard.dayChange')}</th><th class="is-num">${t('dashboard.weekChange')}</th><th class="is-num">${t('dashboard.targetP50')}</th><th>${t('dashboard.reco')}</th></tr></thead>
            <tbody>
              ${overview.companies.map((c) => `<tr>
                <td class="t-mono" data-label="${esc(t('dashboard.ticker'))}"><a href="/analyses/${encodeURIComponent(c.ticker)}" data-link style="color:var(--accent);text-decoration:none;font-weight:600;">${esc(c.ticker)}</a></td>
                <td data-label="${esc(t('dashboard.company'))}">${esc(c.name)}</td>
                <td data-label="${esc(t('dashboard.sector'))}" style="color:var(--text-low);">${storedLabel(c.sector)}</td>
                <td class="is-num" data-label="${esc(t('dashboard.price'))}">${c.latest_close !== null ? `<span class="c-dash-price">${price(c.latest_close)} ${esc(c.currency)}</span><span class="t-micro c-dash-price__meta">${esc(c.latest_date || t('common.dateUnknown'))} · ${sourceLabel(c.latest_source)} · ${c.latest_close_verified ? t('common.closedVerified') : t('common.closedUnverified')}</span>` : t('common.missing')}</td>
                ${[['dashboard.dayChange', c.day_change_pct], ['dashboard.weekChange', c.week_change_pct]].map(([label, change]) => `<td class="is-num ${signedClass(change)}" data-label="${esc(t(label))}">${change === null ? t('common.dash') : signed(change, 2, ' %')}</td>`).join('')}
                <td class="is-num t-accent" data-label="${esc(t('dashboard.targetP50'))}">${c.latest_p50 !== null ? `${price(c.latest_p50)} ${esc(c.currency)}` : t('common.missing')}</td>
                <td data-label="${esc(t('dashboard.reco'))}">${c.latest_action ? `<span class="c-chip c-chip--estimation">${storedLabel(c.latest_action)}</span>` : t('common.missing')}${c.latest_review_flagged ? ` <span class="c-chip c-chip--warn">${t('common.review')}</span>` : ''}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <div class="c-card">
          <div class="c-card__label">${t('dashboard.upcomingDividends')}</div>
          ${overview.upcoming_dividends.length ? `<div class="c-dash-dividends">
            ${overview.upcoming_dividends.map((d) => `
              <div>
                <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;"><strong class="t-mono">${esc(d.ticker)}</strong><span class="t-mono t-accent">${perShare(d.amount)} ${esc(d.currency)} (${d.yield_pct ? `${fmt(d.yield_pct)} %` : t('common.na')})</span></div>
                <div class="t-micro">${t('dashboard.announcement')} ${esc(d.announce_date || t('common.na'))} · ${t('dashboard.exDate')} ${esc(d.ex_date || t('common.na'))} · ${t('dashboard.payment')} ${esc(d.pay_date || t('common.na'))}</div>
              </div>
            `).join('')}
          </div>` : `<p class="t-micro">${t('dashboard.noUpcoming')}</p>`}
        </div>
      </div>`;

    mountViz();
  }

  async function renderAnalyses() {
    const overview = await api('/api/v1/overview');
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        ${pageHeader(t('analyses.kicker', { n: overview.companies.length }), t('analyses.title'), `<a href="/methode" data-link class="c-btn c-btn--ghost c-btn--sm">${t('analyses.methodLink')}</a>`)}
        <p>${t('analyses.intro')}</p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
          <table class="c-table">
            <thead><tr><th>${t('dashboard.ticker')}</th><th>${t('dashboard.company')}</th><th>${t('dashboard.sector')}</th><th>${t('analyses.country')}</th><th class="is-num">${t('dashboard.price')}</th><th class="is-num">${t('analyses.p50')}</th><th>${t('analyses.recommendation')}</th><th>${t('analyses.review')}</th><th></th></tr></thead>
            <tbody>
              ${overview.companies.map((c) => `<tr>
                <td class="t-mono"><a href="/analyses/${encodeURIComponent(c.ticker)}" data-link style="color:var(--accent);text-decoration:none;font-weight:600;">${esc(c.ticker)}</a></td>
                <td>${esc(c.name)}<br><span class="t-micro">${esc(c.isin || t('analyses.isinMissing'))}</span></td>
                <td style="color:var(--text-low);">${storedLabel(c.sector)}</td>
                <td class="t-mono">${esc(c.country || t('common.dash'))}</td>
                <td class="is-num">${c.latest_close !== null ? `${price(c.latest_close)} ${esc(c.currency)}<br><span class="t-micro">${esc(c.latest_date || t('common.dateUnknown'))} · ${sourceLabel(c.latest_source)} · ${c.latest_close_verified ? t('common.closedVerified') : t('common.closedUnverified')}</span>` : t('common.missing')}</td>
                <td class="is-num t-accent">${c.latest_p50 !== null ? `${price(c.latest_p50)} ${esc(c.currency)}` : t('common.missing')}</td>
                <td>${c.latest_action ? `<span class="c-chip c-chip--estimation">${storedLabel(c.latest_action)}</span>` : t('common.missing')}</td>
                <td>${c.latest_review_flagged ? `<span class="c-chip c-chip--warn">${t('common.review')}</span>` : `<span class="t-micro">${t('common.dash')}</span>`}</td>
                <td class="is-num"><a class="c-btn c-btn--ghost c-btn--sm" href="/analyses/${encodeURIComponent(c.ticker)}" data-link>${t('analyses.open')}</a></td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  /** Information réglementée AMF (Info-financière) : métadonnées réelles, jamais de ligne fictive. */
  async function mountRegulatoryPublications(ticker) {
    const host = document.getElementById('company-regulatory');
    if (!host) return;
    let payload;
    try { payload = await api(`/api/v1/regulatory-publications?ticker=${encodeURIComponent(ticker)}&limit=12`); }
    catch { host.innerHTML = `<h2 id="company-reg-title">${t('company.regTitle')}</h2><p>${t('company.regError')}</p>`; return; }
    // Navigation entre-temps : la section n'est plus celle de la page affichée.
    if (document.getElementById('company-regulatory') !== host) return;
    const rows = payload.data || [];
    const label = (r) => (locale === 'en' ? (r.subtype_label_en || r.type_label_en) : null) || r.subtype_label_fr || r.type_label_fr || t('common.missing');
    host.innerHTML = `
      <h2 id="company-reg-title">${t('company.regTitle')}</h2>
      <p class="t-micro">${t('company.regIntro', { total: payload.meta?.total ?? 0 })}</p>
      ${rows.length ? `<ul class="c-reg-list">${rows.map((r) => `<li>
          <span class="t-micro"><time datetime="${esc(r.published_date)}" title="${esc(r.published_at_raw)}">${esc(r.published_date)}</time> · ${esc(label(r))}${r.update_status && r.update_status !== 'NEW' ? ` · <span class="c-chip c-chip--warn">${esc(r.update_status)}</span>` : ''}</span>
          ${externalLink(r.document_url, `${esc(r.title)}<span class="u-sr-only"> — ${t('company.regOpen')}</span>`, { otherwise: `<span>${esc(r.title)}</span> <span class="t-micro">${t('company.regNoDocument')}</span>` })}
        </li>`).join('')}</ul>` : `<p>${t('company.regNone')}</p>`}
      <p class="t-micro">${esc(payload.meta?.attribution || '')} · ${esc(payload.meta?.licence || '')} · ${t('company.regRetrieved', { at: rows[0]?.retrieved_at ? dateTimeFr(rows[0].retrieved_at) : t('common.na') })}</p>`;
  }

  /** What the price did over the last session and over the week; nothing for what is not known. */
  function priceChanges(data) {
    const known = [['dashboard.dayChange', data.day_change_pct], ['dashboard.weekChange', data.week_change_pct]].filter(([, change]) => change !== null && change !== undefined);
    return known.length ? `<br><span class="t-micro">${known.map(([label, change]) => `${t(label)} <span class="t-num ${signedClass(change)}">${signed(change, 2, ' %')}</span>`).join(' · ')}</span>` : '';
  }

  async function renderCompany(ticker) {
    const again = drawAgain(renderCompany);
    // Graphique chandeliers : lecture parallèle, repli silencieux (message « indisponible »).
    const [data, candlePayload] = await Promise.all([
      api(`/api/v1/companies/${encodeURIComponent(ticker)}`),
      api(`/api/v1/charts/${encodeURIComponent(ticker)}?sessions=120`).catch(() => null),
    ]);
    const candleOpts = { sma20: true, sma50: false, rsi: false };
    const c = data.company;
    const published = data.forecasts[0] || null; const shares = published?.shares_since ?? 1;
    // Made before a split: its prices, in the shares of today.
    const fc = published && shares !== 1 ? { ...published, ...Object.fromEntries(['p10', 'p50', 'p90', 'reference_price'].map((key) => [key, published[key] / shares])) } : published;
    const missingLayers = parseJson(fc?.missing_layers_json, []).filter((layer) => layer !== 'secteur'); // withdrawn for every stock (ADR-013)
    const rec = data.recommendations[0] || null;
    const div = data.dividends[0] || null;
    const dividendStatus = (status) => { const key = `dividends.status.${status}`; const label = t(key); return !status || label === key ? t('common.unknownStatus') : label; };
    const args = rec ? parseJson(rec.arguments_json, []) : [];
    const risks = rec ? parseJson(rec.risks_json, []) : [];
    const invs = fc ? parseJson(fc.invalidation_json, []) : [];

    root.innerHTML = `
      <div style="display:grid;gap:22px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:12px;">
          <div>
            <span class="t-micro">${storedLabel(c.sector)} · ISIN ${esc(c.isin || t('common.na'))} · ${data.vault_context ? t('company.relatedNotes', { n: data.vault_context.total_related_notes }) : t('company.notesUnavailable')}</span>
            <h1>${esc(c.ticker)} — ${esc(c.name)}</h1>
          </div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
            <span><span class="t-num" style="font-size:1.5rem;font-weight:600;">${data.quotes[0] ? `${price(data.quotes[0].close)} ${esc(c.currency)}` : t('common.missing')}</span>${data.quotes[0] ? `<br><span class="t-micro">${esc(data.quotes[0].date)} · ${sourceLabel(data.quotes[0].source)} · ${data.quotes[0].close_verified ? t('common.closedVerified') : t('common.closedUnverified')}</span>${priceChanges(data)}` : ''}</span>
            ${rec ? `<span class="c-chip c-chip--estimation">${storedLabel(rec.action)} · ${fmt(rec.conviction)}</span>` : ''}
            <button type="button" class="c-btn c-btn--primary c-btn--sm" id="run-analysis-btn">${t('company.restart')}</button>
          </div>
        </div>

        <div class="c-asym">
          <div class="c-card">
            <div class="c-card__label">${t('company.historyTitle')} <span class="t-accent">${fc ? t('company.horizon', { h: esc(fc.horizon) }) : ''}</span></div>
            ${renderChartShell(data.quotes, fc)}
            <div><a href="/api/v1/data/export?dataset=quotes&amp;ticker=${encodeURIComponent(c.ticker)}&amp;format=csv" class="c-btn c-btn--ghost c-btn--sm" download="aegis-quotes-${esc(c.ticker)}.csv">${t('company.exportHistory')}</a></div>
            <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;padding-top:10px;border-top:1px solid var(--line-subtle);">
              <div><div class="t-micro">${t('company.dividendStatus', { status: dividendStatus(div?.status) })}</div><div class="t-num">${div ? `${perShare(div.amount)} ${esc(div.currency)}` : t('common.missing')}</div></div>
              <div><div class="t-micro">${t('company.announceDate')}</div><div class="t-num">${dateFr(div?.announce_date) || t('common.missing')}</div></div>
              <div><div class="t-micro">${t('company.exDate')}</div><div class="t-num t-accent">${dateFr(div?.ex_date) || t('common.missing')}</div></div>
              <div><div class="t-micro">${t('company.paymentDate')}</div><div class="t-num">${dateFr(div?.pay_date) || t('common.missing')}</div></div>
            </div>
          </div>

          <div style="display:grid;gap:14px;">
            <div class="c-card">
              <div class="c-card__label">${t('company.forecastTitle')} ${reviewChip(fc)}</div>
              ${fc ? `
                <div class="c-grid-3">
                  <div><div class="t-micro">${t('company.p10')}</div><div class="t-num t-down">${price(fc.p10)} ${esc(c.currency)}</div></div>
                  <div><div class="t-micro">${t('company.p50', { x: fmt(fc.expected_return_pct) })}</div><div class="t-num t-accent">${price(fc.p50)} ${esc(c.currency)}</div></div>
                  <div><div class="t-micro">${t('company.p90')}</div><div class="t-num t-up">${price(fc.p90)} ${esc(c.currency)}</div></div>
                </div>
                ${shares === 1 ? '' : `<div class="t-micro" id="forecast-split">${t('company.beforeSplit', { n: fmt(shares, Number.isInteger(shares) ? 0 : 4) })}</div>`}
                ${reviewReasons(fc).length ? `<div class="t-micro">${t('company.reviewWhy', { list: reviewReasons(fc).join(', ') })}</div>` : ''}
                ${missingLayers.length ? `<div class="t-micro">${t('company.withoutLayers', { list: missingLayers.map((layer) => storedLabel(layer)).join(', ') })}</div>` : ''}
                <div style="font-size:13px;color:var(--text-mid);">${invs.map((i) => `<div>• <strong>${t('company.invalidation')}</strong> ${esc(storedSentence(i.condition))}</div>`).join('')}</div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="review-toggle-btn">${fc.review_flagged === 1 ? t('company.reviewClear') : t('company.reviewRequest')}</button>
                </div>
              ` : t('common.missing')}
            </div>

            <div class="c-card">
              <div class="c-card__label">${t('company.epistemicArgs')}</div>
              ${args.map((a) => `<div style="display:flex;gap:8px;align-items:flex-start;font-size:13px;"><span class="c-chip c-chip--${a.tag === 'FAIT' ? 'fait' : a.tag === 'ESTIMATION' ? 'estimation' : 'hypothese'}">${storedLabel(a.tag)}</span><span>${esc(storedSentence(a.text))}</span></div>`).join('') || t('common.missing')}
            </div>
          </div>
        </div>

        <section class="c-card" aria-label="${t('company.candlesTitle')}">
          <div class="c-card__label">${t('company.candlesTitle')}${candlePayload?.mode === 'demo' ? ` <span class="c-chip c-chip--warn">${t('company.candlesDemoChip')}</span>` : ''}</div>
          ${candlePayload && (candlePayload.candles || []).length >= 2 ? `
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;" role="group" aria-label="${t('company.candlesTitle')}">
              <button type="button" class="c-btn c-btn--sm c-btn--primary" id="tg-sma20" aria-pressed="true">${t('company.candlesSma20')}</button>
              <button type="button" class="c-btn c-btn--sm c-btn--ghost" id="tg-sma50" aria-pressed="false">${t('company.candlesSma50')}</button>
              <button type="button" class="c-btn c-btn--sm c-btn--ghost" id="tg-rsi" aria-pressed="false">${t('company.candlesRsi')}</button>
            </div>` : ''}
          <div class="c-chart" id="candle-chart">${renderCandleChart(candlePayload, candleOpts)}</div>
          <p class="t-micro" id="candle-caption" aria-live="polite" style="min-height:1.2em;margin:6px 0 0;"></p>
        </section>

        <section class="c-card" aria-label="${t('company.crossrefAria')}">
          <h2>${t('company.crossrefTitle')}</h2>
          <p>${t('company.crossrefCoverage', { insider: data.intelligence?.coverage?.insider ?? 0, political: data.intelligence?.coverage?.political ?? 0, news: data.intelligence?.coverage?.news ?? 0 })}</p>
          <p>${t('company.crossrefHatvp')}</p>
          <button class="c-btn" id="company-crossref" type="button">${t('company.crossrefButton')}</button>
        </section>

        <section class="c-card" data-factors hidden aria-labelledby="factors-title">
          <h2 id="factors-title">${t('factors.title')}</h2>
          <div data-factors-body></div>
        </section>

        ${accountsPanel(data)}

        <div class="c-grid-2">
          <div class="c-card">
            <div class="c-card__label">${t('company.risks')}</div>
            ${risks.map((r) => `<div style="font-size:13px;"><strong>${esc(storedSentence(r.description))}</strong><br><span class="t-micro">${t('company.probability')} ${Number.isFinite(r.probability) ? `${Math.round(r.probability * 100)} %` : t('company.notEstimated')} · ${t('company.impact')} ${storedLabel(r.impact)}</span></div>`).join('') || t('common.missing')}
          </div>
          <div class="c-card">
            <div class="c-card__label">${t('company.lessons', { n: data.vault_context?.counts.lessons ?? data.lessons.length })}${data.lessons.length < (data.vault_context?.counts.lessons ?? 0) ? ` · ${t('company.lessonsLatest', { n: data.lessons.length })}` : ''}</div>
            ${data.lessons.map((l) => `<div style="font-size:13px;"><span class="t-micro">${esc(l.date)} · ${storedLabel(l.responsible_layer)}</span><p>${esc(l.description)}</p></div>`).join('') || `<p style="font-size:13px;">${t('company.noLessons')}</p>`}
          </div>
        </div>

        <section class="c-card" aria-labelledby="company-reg-title" id="company-regulatory">
          <h2 id="company-reg-title">${t('company.regTitle')}</h2>
          <p class="t-micro">${t('common.loading')}</p>
        </section>
      </div>`;
    mountRegulatoryPublications(ticker);

    // Graphique interactif monté après rendu (amélioration progressive, sans bloquer la page).
    // Facteurs Alpha158 : carte masquée si aucune étude n'existe pour ce titre.
    renderFactorCard(root.querySelector('[data-factors]'), c.ticker).catch(() => {});
    // En cas d'échec, le repli SVG reste affiché.
    mountPriceChart(root.querySelector('[data-chart]'), { ticker: c.ticker, currency: c.currency, fc }).catch(() => {});
    // ---- Graphique en chandeliers : peinture initiale + bascules d'indicateurs ----
    const paintCandles = () => {
      const container = document.getElementById('candle-chart');
      if (!container) return;
      candleOpts.width = container.clientWidth;
      container.innerHTML = renderCandleChart(candlePayload, candleOpts);
      wireCandleCrosshair(container, document.getElementById('candle-caption'), candlePayload, candleOpts);
    };
    paintCandles();
    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(([e], observer) => {
        if (!e.target.isConnected) observer.disconnect();
        else if (Math.abs(e.contentRect.width - candleOpts.width) > 24) requestAnimationFrame(paintCandles);
      }).observe(document.getElementById('candle-chart'));
    }
    const bindCandleToggle = (id, key) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.addEventListener('click', () => {
        candleOpts[key] = !candleOpts[key];
        btn.setAttribute('aria-pressed', String(candleOpts[key]));
        btn.className = `c-btn c-btn--sm ${candleOpts[key] ? 'c-btn--primary' : 'c-btn--ghost'}`;
        paintCandles();
      });
    };
    bindCandleToggle('tg-sma20', 'sma20');
    bindCandleToggle('tg-sma50', 'sma50');
    bindCandleToggle('tg-rsi', 'rsi');

    document.getElementById('company-crossref').addEventListener('click', () => {
      navigate(`/cross-ref/${encodeURIComponent(ticker)}`);
    });
    document.getElementById('run-analysis-btn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = t('company.restarting');
      try {
        await api(`/api/v1/companies/${encodeURIComponent(ticker)}/analyze`, { method: 'POST', body: JSON.stringify({ horizon: '3M' }) });
        notify(t('company.restartDone'), 'ok');
        await again(ticker);
      } catch (err) {
        notify(err.message, 'error');
        btn.disabled = false;
        btn.textContent = t('company.restart');
      }
    });

    const reviewBtn = document.getElementById('review-toggle-btn');
    if (reviewBtn && fc) {
      reviewBtn.addEventListener('click', async () => {
        reviewBtn.disabled = true;
        try {
          await api(`/api/v1/forecasts/${encodeURIComponent(fc.id)}/review`, {
            method: 'POST',
            body: JSON.stringify({ flagged: fc.review_flagged !== 1, reason: t('company.reviewReason') }),
          });
          notify(fc.review_flagged === 1 ? t('company.reviewFlagCleared') : t('company.reviewRequested'), 'ok');
          await again(ticker);
        } catch (err) {
          notify(err.message, 'error');
          reviewBtn.disabled = false;
        }
      });
    }
  }

