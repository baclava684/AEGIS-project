// Fragment du client SPA — Alertes de marché, moniteurs et webhooks.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  async function renderAlerts() {
    let rules, events, me;
    try {
      [rules, events, me] = await Promise.all([api('/api/v1/alerts/rules'), api('/api/v1/alerts/events?limit=100'), api('/api/v1/auth/me').catch(() => ({ authenticated: false }))]);
    } catch (err) {
      if (![401, 403].includes(err.status)) throw err;
      root.innerHTML = `<section class="c-card" style="max-width:60ch;"><h1>${t('alerts.title')}</h1><p>${err.status === 401 ? t('alerts.loginRequired') : esc(err.message)}</p><a href="/admin" data-link class="c-btn">${t('research.lockedCta')}</a></section>`;
      return;
    }
    const kindLabel = (k) => t(`alerts.kind.${k}`);
    const canWatchJobs = Boolean(me && me.authenticated && (me.principal.scopes || []).includes('admin:jobs'));
    const formKinds = ['price_change_pct', 'volume_ratio', 'price_cross', 'forecast_band_exit', 'insider_filing', 'insider_cluster', 'political_transaction',
      'disclosure_delay', 'dividend_event', 'regulatory_publication', ...(canWatchJobs ? ['job_health'] : [])];
    const isJob = (k) => k === 'job_health';
    const describe = (r) => {
      const p = r.params;
      if (r.kind === 'forecast_band_exit') return t('alerts.desc.band', { side: t(`alerts.side.${p.side}`), horizon: p.horizon ? esc(p.horizon) : t('alerts.anyHorizon') });
      if (r.kind === 'regulatory_publication') return t('alerts.desc.regulatory', { days: p.window_days, types: p.type_codes ? esc(p.type_codes.join(', ')) : t('alerts.allTypes') });
      if (r.kind === 'job_health') return t('alerts.desc.jobHealth', { jobs: p.jobs ? esc(p.jobs.join(', ')) : t('alerts.allJobs'), degraded: p.include_degraded ? t('alerts.withDegraded') : '' });
      if (r.kind === 'price_change_pct') return t('alerts.desc.change', { pct: fmt(p.threshold_pct, 2), dir: t(`alerts.dir.${p.direction}`) });
      if (r.kind === 'volume_ratio') return t('alerts.desc.volume', { ratio: fmt(p.min_ratio, 2), n: p.lookback });
      if (r.kind === 'insider_filing') return t('alerts.desc.insiderFiling', { days: p.window_days, codes: p.codes ? esc(p.codes.join(', ')) : t('alerts.allCodes') });
      if (r.kind === 'insider_cluster') return t('alerts.desc.insiderCluster', { n: p.min_owners, days: p.window_days });
      if (r.kind === 'political_transaction') return t('alerts.desc.political', { days: p.window_days });
      if (r.kind === 'disclosure_delay') return t('alerts.desc.delay', { n: p.max_days, scope: t(`alerts.scope.${p.scope}`), days: p.window_days });
      if (r.kind === 'dividend_event') return `${t('alerts.desc.dividend', { days: p.horizon_days })}${p.sources && p.sources !== 'any' ? ` · ${t(`alerts.sources.${p.sources}`)}` : ''}`;
      return t('alerts.desc.cross', { level: fmt(p.level, 4), dir: t(`alerts.dir.${p.direction}`) });
    };
    const isInsider = (k) => k === 'insider_filing' || k === 'insider_cluster';
    const isDocument = (k) => ['political_transaction', 'disclosure_delay', 'dividend_event', 'regulatory_publication', 'job_health'].includes(k);
    const safeLink = (url, label) => {
      try { const u = new URL(url); return u.protocol === 'https:' ? `<a href="${esc(u.href)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>` : ''; } catch { return ''; }
    };
    const range = (r) => (r.min === null && r.max === null ? t('common.missing') : `${r.min !== null ? fmt(r.min, 0) : '?'} – ${r.max !== null ? fmt(r.max, 0) : '?'} ${esc(r.currency || '')}`);
    const documentCells = (e) => {
      const d = e.details;
      if (e.kind === 'political_transaction') {
        return [`${t('alerts.publishedOn')} ${esc(dateFr(e.observation_date) || e.observation_date)}`,
          d.disclosures.map((x) => `${esc(x.person)}${x.role ? ` (${esc(x.role)})` : ''} · ${esc(x.transaction_type || '')} · ${t('alerts.declaredRange')} ${range(x.amount_range)}<br><span class="t-micro">${t('alerts.transactedOn')} ${esc(x.transaction_date || '?')} · ${t('alerts.filedOn')} ${esc(x.filing_date || '?')}${x.disclosure_delay_days !== null ? ` · ${t('alerts.delay', { n: x.disclosure_delay_days })}` : ''}</span> ${safeLink(x.source_url, t('alerts.document'))}`).join('<br>')];
      }
      if (e.kind === 'regulatory_publication') {
        return [`${t('alerts.publishedOn')} ${esc(dateFr(e.observation_date) || e.observation_date)}`,
          d.publications.map((x) => `${esc(x.title)}<br><span class="t-micro">${esc([x.type_label, x.subtype_label].filter(Boolean).join(' · ') || x.type_code || '')} · ${esc(x.source)}</span> ${x.document_url ? safeLink(x.document_url, t('alerts.document')) : ''}`).join('<br>')];
      }
      if (e.kind === 'job_health') {
        return [`${esc(dateTimeFr(d.ended_at) || d.ended_at || e.observation_date)}<br><span class="t-micro">${t('alerts.attempt', { n: d.attempt ?? '?' })}${d.correlation_id ? ` · ${esc(d.correlation_id)}` : ''}</span>`,
          `${d.error ? esc(d.error) : t('common.missing')}<br><a href="/admin" data-link>${t('alerts.openAdmin')}</a>`];
      }
      if (e.kind === 'disclosure_delay') {
        return [`${t('alerts.filedOn')} ${esc(dateFr(e.observation_date) || e.observation_date)}`,
          d.late.map((x) => `${esc(x.who)} · ${t(`alerts.scope.${x.kind}`)} · ${t('alerts.delay', { n: x.delay_days })}<br><span class="t-micro">${t('alerts.transactedOn')} ${esc(x.transaction_date)}</span> ${x.url ? safeLink(x.url, t('alerts.document')) : ''}`).join('<br>')];
      }
      return [`${t('alerts.exDate')} ${esc(dateFr(d.ex_date) || d.ex_date)}<br><span class="t-micro">${t('alerts.inDays', { n: d.days_until_ex })}${d.pay_date ? ` · ${t('alerts.payDate')} ${esc(dateFr(d.pay_date) || d.pay_date)}` : ''}</span>`,
        `${(Array.isArray(d.sources) && d.sources.length ? d.sources.map((x) => x.source) : [d.source]).map((x) => esc(x)).join('<br>')}<br><span class="t-micro">${esc(t(`dividends.status.${['announced', 'paid', 'estimated', 'cancelled'].includes(d.status) ? d.status : 'unknown'}`))}</span>`];
    };
    // Dividendes : montant consolidé lu dans les détails (null si sources divergentes → montants par source).
    const dividendAmount = (d) => {
      if (d.concordance === 'divergent') {
        return `<span class="c-chip c-chip--warn">${t('alerts.sources.divergent')}</span><br><span class="t-micro">${(d.sources || []).map((x) => `${esc(x.source)} : ${x.amount === null || x.amount === undefined ? t('common.missing') : `${fmt(x.amount, 4)} ${esc(x.currency || '')}`}`).join('<br>')}</span>`;
      }
      const amount = d.amount === null || d.amount === undefined ? t('common.missing') : `${fmt(d.amount, 4)} ${esc(d.currency || '')}`;
      return d.concordance === 'concordant' ? `${amount}<br><span class="t-micro">${t('alerts.sources.concordantN', { n: d.source_count })}</span>` : amount;
    };
    const measured = (e) => (e.kind === 'dividend_event' ? dividendAmount(e.details)
      : e.kind === 'regulatory_publication' ? t('alerts.publications', { n: e.measured_value })
      : e.kind === 'job_health' ? `<span class="c-chip ${e.details.status === 'failed' ? 'c-chip--down' : 'c-chip--warn'}">${t(`alerts.jobStatus.${e.details.status === 'failed' ? 'failed' : 'degraded'}`)}</span>`
      : e.kind === 'forecast_band_exit' ? `${fmt(e.measured_value, 2)}<br><span class="t-micro">${t('alerts.bandRange', { p10: fmt(e.details.forecast.p10, 2), p90: fmt(e.details.forecast.p90, 2), horizon: esc(e.details.forecast.horizon) })}</span>`
      : e.kind === 'political_transaction' ? t('alerts.filings', { n: e.measured_value })
        : e.kind === 'disclosure_delay' ? t('alerts.delay', { n: e.measured_value }) : e.kind === 'price_change_pct' ? `${fmt(e.measured_value, 2)} %` : e.kind === 'volume_ratio' ? `× ${fmt(e.measured_value, 2)}`
      : e.kind === 'insider_filing' ? t('alerts.filings', { n: e.measured_value }) : e.kind === 'insider_cluster' ? t('alerts.owners', { n: e.measured_value }) : fmt(e.measured_value, 4));
    const secLink = (url) => {
      try { const u = new URL(url); return u.protocol === 'https:' && u.hostname === 'www.sec.gov' ? `<a href="${esc(u.href)}" target="_blank" rel="noopener noreferrer">Form 4 ↗</a>` : ''; } catch { return ''; }
    };
    const observationCell = (e) => (isInsider(e.kind)
      ? `${t('alerts.filedOn')} ${esc(dateFr(e.details.filing_dates.from) || e.details.filing_dates.from)}${e.details.filing_dates.to !== e.details.filing_dates.from ? ` → ${esc(dateFr(e.details.filing_dates.to) || e.details.filing_dates.to)}` : ''}<br><span class="t-micro">${t('alerts.transactedOn')} ${esc(dateFr(e.details.transaction_dates.from) || e.details.transaction_dates.from)}${e.details.transaction_dates.to !== e.details.transaction_dates.from ? ` → ${esc(dateFr(e.details.transaction_dates.to) || e.details.transaction_dates.to)}` : ''}</span>${e.details.amendments ? `<br><span class="c-chip c-chip--warn">${t('alerts.amended')}</span>` : ''}`
      : `${esc(dateFr(e.details.previous_date) || e.details.previous_date)} → ${esc(dateFr(e.observation_date) || e.observation_date)}<br><span class="t-micro">${t('alerts.evaluatedAt')} ${esc(dateTimeFr(e.triggered_at) || e.triggered_at)}</span>${e.details.gap_days > 4 ? `<br><span class="c-chip c-chip--warn">${t('alerts.gap', { n: e.details.gap_days })}</span>` : ''}`);
    const sourceCell = (e) => (isInsider(e.kind)
      ? `${e.details.owners.map((o) => `${esc(o.name)}${o.title ? ` (${esc(o.title)})` : ''}`).join('<br>')}<br><span class="t-micro">${t('alerts.codes')} ${esc(e.details.codes.join(', '))}</span><br>${e.details.filing_urls.map(secLink).filter(Boolean).join(' ')}`
      : `${esc(e.details.source)}<br>${e.details.close_attested ? t('common.closedVerified') : t('common.closedUnverified')}`);
    root.innerHTML = `<section style="display:grid;gap:20px;">
      <h1>${t('alerts.title')}</h1>
      <p>${t('alerts.intro')}</p>
      <section class="c-card" aria-labelledby="alerts-new-title">
        <h2 id="alerts-new-title">${t('alerts.newRule')}</h2>
        <form id="alert-form" style="display:flex;gap:12px;flex-wrap:wrap;align-items:end;" novalidate>
          <div class="c-field"><label for="al-name">${t('alerts.name')}</label><input id="al-name" name="name" maxlength="120" required></div>
          <div class="c-field"><label for="al-kind">${t('alerts.kindLabel')}</label><select id="al-kind" name="kind">${formKinds.map((k) => `<option value="${k}">${kindLabel(k)}</option>`).join('')}</select></div>
          <div class="c-field"><label for="al-ticker">${t('alerts.ticker')}</label><input id="al-ticker" name="ticker" maxlength="24" placeholder="${t('alerts.tickerPlaceholder')}"></div>
          <div class="c-field" data-kind-field="price_change_pct"><label for="al-pct">${t('alerts.thresholdPct')}</label><input id="al-pct" name="threshold_pct" type="number" min="0.1" max="100" step="0.1" value="5"></div>
          <div class="c-field" data-kind-field="price_change_pct"><label for="al-dir">${t('alerts.direction')}</label><select id="al-dir" name="direction">${['up', 'down', 'either'].map((d) => `<option value="${d}">${t(`alerts.dir.${d}`)}</option>`).join('')}</select></div>
          <div class="c-field" data-kind-field="volume_ratio" hidden><label for="al-ratio">${t('alerts.minRatio')}</label><input id="al-ratio" name="min_ratio" type="number" min="1" max="100" step="0.1" value="3"></div>
          <div class="c-field" data-kind-field="volume_ratio" hidden><label for="al-lookback">${t('alerts.lookback')}</label><input id="al-lookback" name="lookback" type="number" min="5" max="60" step="1" value="20"></div>
          <div class="c-field" data-kind-field="price_cross" hidden><label for="al-level">${t('alerts.level')}</label><input id="al-level" name="level" type="number" min="0" step="any"></div>
          <div class="c-field" data-kind-field="disclosure_delay" hidden><label for="al-maxdays">${t('alerts.maxDelay')}</label><input id="al-maxdays" name="max_days" type="number" min="1" max="365" step="1" value="45"></div>
          <div class="c-field" data-kind-field="disclosure_delay" hidden><label for="al-scope">${t('alerts.scopeLabel')}</label><select id="al-scope" name="scope">${['both', 'insider', 'political'].map((v) => `<option value="${v}">${t(`alerts.scope.${v}`)}</option>`).join('')}</select></div>
          <div class="c-field" data-kind-field="dividend_event" hidden><label for="al-horizon">${t('alerts.horizonDays')}</label><input id="al-horizon" name="horizon_days" type="number" min="1" max="90" step="1" value="14"></div>
          <div class="c-field" data-kind-field="dividend_event" hidden><label for="al-div-sources">${t('alerts.sources.label')}</label><select id="al-div-sources" name="div_sources">${['any', 'concordant', 'divergent'].map((v) => `<option value="${v}">${t(`alerts.sources.${v}`)}</option>`).join('')}</select></div>
          <div class="c-field" data-kind-field="insider_filing insider_cluster political_transaction disclosure_delay" hidden><label for="al-window">${t('alerts.windowDays')}</label><input id="al-window" name="window_days" type="number" min="1" max="90" step="1" value="7"></div>
          <div class="c-field" data-kind-field="forecast_band_exit" hidden><label for="al-band-side">${t('alerts.sideLabel')}</label><select id="al-band-side" name="band_side">${['either', 'above', 'below'].map((v) => `<option value="${v}">${t(`alerts.side.${v}`)}</option>`).join('')}</select></div>
          <div class="c-field" data-kind-field="forecast_band_exit" hidden><label for="al-band-horizon">${t('alerts.horizonLabel')}</label><select id="al-band-horizon" name="band_horizon"><option value="">${t('alerts.anyHorizon')}</option>${['1M', '3M', '6M', '1A'].map((v) => `<option value="${v}">${v}</option>`).join('')}</select></div>
          <div class="c-field" data-kind-field="regulatory_publication" hidden><label for="al-reg-window">${t('alerts.windowDays')}</label><input id="al-reg-window" name="reg_window_days" type="number" min="1" max="30" step="1" value="3"></div>
          <div class="c-field" data-kind-field="regulatory_publication" hidden><label for="al-reg-types">${t('alerts.typeCodes')}</label><input id="al-reg-types" name="reg_type_codes" maxlength="200" placeholder="${t('alerts.typeCodesPlaceholder')}"></div>
          <div class="c-field" data-kind-field="job_health" hidden><label for="al-jobs">${t('alerts.jobsLabel')}</label><input id="al-jobs" name="jobs" maxlength="400" placeholder="${t('alerts.jobsPlaceholder')}"></div>
          <label class="c-field" data-kind-field="job_health" hidden style="flex-direction:row;gap:6px;align-items:center;"><input type="checkbox" name="include_degraded"> ${t('alerts.includeDegraded')}</label>
          <div class="c-field" data-kind-field="insider_cluster" hidden><label for="al-owners">${t('alerts.minOwners')}</label><input id="al-owners" name="min_owners" type="number" min="2" max="20" step="1" value="3"></div>
          <fieldset class="c-field" data-kind-field="insider_filing" hidden style="border:1px solid var(--line-base);border-radius:6px;padding:6px 10px;"><legend class="t-micro">${t('alerts.codesLegend')}</legend>
            <div style="display:flex;gap:10px;flex-wrap:wrap;">${['P', 'S', 'A', 'M', 'F', 'G'].map((c) => `<label style="display:flex;gap:4px;align-items:center;"><input type="checkbox" name="codes" value="${c}"> ${c}</label>`).join('')}</div></fieldset>
          <div class="c-field" data-kind-field="price_cross" hidden><label for="al-cross-dir">${t('alerts.direction')}</label><select id="al-cross-dir" name="cross_direction">${['above', 'below'].map((d) => `<option value="${d}">${t(`alerts.dir.${d}`)}</option>`).join('')}</select></div>
          <button type="submit" class="c-btn c-btn--primary">${t('alerts.create')}</button>
        </form>
        <p class="t-micro" data-kind-field="price_change_pct volume_ratio price_cross">${t('alerts.formNote')}</p>
        <p class="t-micro" data-kind-field="insider_filing insider_cluster political_transaction disclosure_delay dividend_event regulatory_publication" hidden>${t('alerts.formNoteDocuments')}</p>
        <p class="t-micro" data-kind-field="forecast_band_exit" hidden>${t('alerts.formNoteBand')}</p>
        <p class="t-micro" data-kind-field="job_health" hidden>${t('alerts.formNoteJobs')}</p>
      </section>
      <section class="c-card" aria-labelledby="alerts-rules-title">
        <h2 id="alerts-rules-title">${t('alerts.myRules', { n: rules.rules.length })}</h2>
        <ul style="list-style:none;margin:0;padding:0;display:grid;gap:8px;">${rules.rules.map((r) => `<li style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between;border-bottom:1px solid var(--line-base);padding:8px 0;">
          <span><strong>${esc(r.name)}</strong> · ${kindLabel(r.kind)} · ${isJob(r.kind) ? t('alerts.systemScope') : r.ticker ? esc(r.ticker) : t('alerts.watchlist')}<br><span style="font-size:12.5px;color:var(--text-mid);">${describe(r)}</span></span>
          <span style="display:flex;gap:6px;flex-wrap:wrap;"><span class="c-chip ${r.active ? 'c-chip--up' : 'c-chip--missing'}">${r.active ? t('alerts.active') : t('alerts.paused')}</span>
            <button type="button" class="c-btn c-btn--ghost c-btn--sm" data-alert-toggle="${esc(r.id)}" data-active="${r.active ? '1' : '0'}" aria-label="${r.active ? t('alerts.pause') : t('alerts.resume')} — ${esc(r.name)}">${r.active ? t('alerts.pause') : t('alerts.resume')}</button>
            <button type="button" class="c-btn c-btn--ghost c-btn--sm" data-alert-delete="${esc(r.id)}" aria-label="${t('alerts.delete')} — ${esc(r.name)}">${t('alerts.delete')}</button></span>
        </li>`).join('') || `<li>${t('alerts.noRules')}</li>`}</ul>
      </section>
      <section class="c-card" aria-labelledby="alerts-events-title">
        <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center;">
          <h2 id="alerts-events-title" style="margin:0;">${t('alerts.events', { unread: events.unread })}</h2>
          <span style="display:flex;gap:6px;flex-wrap:wrap;"><button type="button" class="c-btn c-btn--ghost c-btn--sm" id="alerts-evaluate">${t('alerts.evaluateNow')}</button>
          <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="alerts-read-all" ${events.unread ? '' : 'disabled'}>${t('alerts.markAllRead')}</button></span>
        </div>
        <p id="alerts-status" role="status" aria-live="polite" class="t-micro"></p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('alerts.eventsTable')}"><table class="c-table">
          <thead><tr><th>${t('alerts.colRule')}</th><th>${t('alerts.colTicker')}</th><th class="is-num">${t('alerts.colMeasured')}</th><th>${t('alerts.colObservation')}</th><th>${t('alerts.colSource')}</th><th></th></tr></thead>
          <tbody>${events.data.map((e) => `<tr>
            <td>${esc(e.rule_name)}<br><span class="t-micro">${kindLabel(e.kind)}</span></td>
            <td>${isJob(e.kind) ? esc(e.details.job) : `<a href="/analyses/${encodeURIComponent(e.ticker)}" data-link>${esc(e.ticker)}</a>`}</td>
            <td class="is-num">${measured(e)}${isInsider(e.kind) || isDocument(e.kind) ? '' : `<br><span class="t-micro">${t('alerts.threshold')} ${e.kind === 'price_change_pct' ? `${fmt(e.threshold, 2)} %` : e.kind === 'volume_ratio' ? `× ${fmt(e.threshold, 2)}` : fmt(e.threshold, 4)}</span>`}</td>
            <td>${isDocument(e.kind) ? documentCells(e)[0] : observationCell(e)}</td>
            <td style="font-size:12px;">${isDocument(e.kind) ? documentCells(e)[1] : sourceCell(e)}</td>
            <td>${e.read_at ? `<span class="c-chip c-chip--fait">${t('alerts.read')}</span>` : `<button type="button" class="c-btn c-btn--ghost c-btn--sm" data-alert-read="${esc(e.id)}" aria-label="${t('alerts.markRead')} — ${esc(e.ticker)}">${t('alerts.markRead')}</button>`}</td>
          </tr>`).join('') || `<tr><td colspan="6">${t('alerts.noEvents')}</td></tr>`}</tbody></table></div>
        ${events.pagination.has_more ? `<p class="t-micro">${t('alerts.truncated', { shown: events.data.length, total: events.pagination.total })}</p>` : ''}
        <p class="t-micro">${t('alerts.causalityNote')}</p>
      </section>
      <section class="c-card" id="alerts-webhooks-card" aria-labelledby="alerts-webhooks-title">
        <h2 id="alerts-webhooks-title">${t('alerts.webhooksTitle')}</h2>
        <p class="t-micro">${t('alerts.webhooksHint')}</p>
        <div id="alerts-webhooks-body"></div>
      </section>
    </section>`;
    // Chargement non bloquant des webhooks sortants chiffrés (scopés à la clé).
    const mountWebhooks = async () => {
      const box = document.getElementById('alerts-webhooks-body');
      if (!box) return;
      try {
        const wh = await api('/api/v1/alerts/webhooks');
        const notes = [
          !wh.enabled_globally ? `<span class="c-chip c-chip--warn">${t('alerts.webhooksDisabledGlobal')}</span>` : '',
          !wh.secrets_ready ? `<span class="c-chip c-chip--warn">${t('alerts.webhooksNoKey')}</span>` : '',
        ].filter(Boolean).join(' ');
        box.innerHTML = `${notes ? `<p style="display:flex;gap:6px;flex-wrap:wrap;margin:0 0 8px;">${notes}</p>` : ''}
          <ul style="list-style:none;margin:0 0 10px;padding:0;display:grid;gap:6px;">${(wh.webhooks || []).map((w) => `<li style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;border-bottom:1px solid var(--line-base);padding:6px 0;">
            <span><strong>${esc(w.label)}</strong> · ${esc(w.kind)} · <code class="t-mono">${esc(w.fingerprint)}</code>${w.last_status ? ` · <span class="t-micro">${esc(w.last_status)}</span>` : ''}</span>
            <span style="display:flex;gap:6px;"><button type="button" class="c-btn c-btn--ghost c-btn--sm" data-wh-test="${esc(w.id)}">${t('alerts.webhookTest')}</button>
            <button type="button" class="c-btn c-btn--ghost c-btn--sm" data-wh-toggle="${esc(w.id)}" data-enabled="${w.enabled ? '1' : '0'}">${w.enabled ? t('alerts.pause') : t('alerts.resume')}</button>
            <button type="button" class="c-btn c-btn--ghost c-btn--sm" data-wh-delete="${esc(w.id)}">${t('alerts.delete')}</button></span>
          </li>`).join('') || `<li class="t-micro">${t('alerts.webhookEmpty')}</li>`}</ul>
          <form id="webhook-form" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;">
            <label class="c-field">${t('alerts.webhookLabel')} <input name="label" required maxlength="100" placeholder="Discord Desk" ${wh.secrets_ready ? '' : 'disabled'}></label>
            <label class="c-field">${t('alerts.webhookKind')} <select name="kind" ${wh.secrets_ready ? '' : 'disabled'}><option value="discord">Discord</option><option value="slack">Slack</option><option value="generic">HTTPS JSON (HMAC)</option></select></label>
            <label class="c-field" style="flex:1;min-width:220px;">${t('alerts.webhookUrl')} <input name="url" type="url" required placeholder="https://discord.com/api/webhooks/..." autocomplete="off" ${wh.secrets_ready ? '' : 'disabled'}></label>
            <button type="submit" class="c-btn c-btn--primary c-btn--sm" ${wh.secrets_ready ? '' : 'disabled'}>${t('alerts.webhookAdd')}</button>
          </form>`;
        box.querySelector('#webhook-form')?.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const f = new FormData(ev.currentTarget);
          try {
            const out = await api('/api/v1/alerts/webhooks', { method: 'POST', body: JSON.stringify({ label: f.get('label'), kind: f.get('kind'), url: f.get('url') }) });
            notify(t('alerts.webhookSaved', { fp: out.webhook.fingerprint }), 'ok');
            await mountWebhooks();
          } catch (err) { notify(err.message, 'error'); }
        });
        box.querySelectorAll('[data-wh-test]').forEach((b) => b.addEventListener('click', async () => {
          b.disabled = true;
          try {
            const out = await api(`/api/v1/alerts/webhooks/${encodeURIComponent(b.dataset.whTest)}/test`, { method: 'POST', body: '{}' });
            notify(t('alerts.webhookTested', { status: out.result.status }), out.result.status === 'ok' ? 'ok' : 'error');
            await mountWebhooks();
          } catch (err) { notify(err.message, 'error'); b.disabled = false; }
        }));
        box.querySelectorAll('[data-wh-toggle]').forEach((b) => b.addEventListener('click', async () => {
          try { await api(`/api/v1/alerts/webhooks/${encodeURIComponent(b.dataset.whToggle)}/enabled`, { method: 'POST', body: JSON.stringify({ enabled: b.dataset.enabled !== '1' }) }); await mountWebhooks(); }
          catch (err) { notify(err.message, 'error'); }
        }));
        box.querySelectorAll('[data-wh-delete]').forEach((b) => b.addEventListener('click', async () => {
          try { await api(`/api/v1/alerts/webhooks/${encodeURIComponent(b.dataset.whDelete)}/delete`, { method: 'POST', body: '{}' }); notify(t('alerts.webhookDeleted'), 'ok'); await mountWebhooks(); }
          catch (err) { notify(err.message, 'error'); }
        }));
      } catch { /* non bloquant si lecture restreinte */ }
    };
    mountWebhooks();
    // Badge de navigation aligné sur l'état affiché (création, évaluation, lecture).
    refreshSessionBadge();
    const kindSelect = document.getElementById('al-kind');
    const syncKind = () => root.querySelectorAll('[data-kind-field]').forEach((el) => { el.hidden = !el.dataset.kindField.split(' ').includes(kindSelect.value); });
    kindSelect.addEventListener('change', syncKind);
    const status = document.getElementById('alerts-status');
    const act = async (fn, okMessage) => {
      try { await fn(); await renderAlerts(); if (okMessage) notify(okMessage, 'ok'); }
      catch (err) { notify(err.message, 'error'); if (status) status.textContent = err.message; }
    };
    document.getElementById('alert-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const kind = String(f.get('kind'));
      const num = (name) => (String(f.get(name) ?? '').trim() === '' ? null : Number(f.get(name)));
      const codes = f.getAll('codes').map(String);
      const list = (name) => { const v = String(f.get(name) || '').split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean); return v.length ? v : null; };
      const params = kind === 'price_change_pct' ? { threshold_pct: num('threshold_pct'), direction: String(f.get('direction')) }
        : kind === 'volume_ratio' ? { min_ratio: num('min_ratio'), lookback: num('lookback') }
          : kind === 'insider_filing' ? { window_days: num('window_days'), codes: codes.length ? codes : null }
            : kind === 'insider_cluster' ? { window_days: num('window_days'), min_owners: num('min_owners') }
              : kind === 'political_transaction' ? { window_days: num('window_days') }
                : kind === 'disclosure_delay' ? { max_days: num('max_days'), scope: String(f.get('scope')), window_days: num('window_days') }
                  : kind === 'dividend_event' ? { horizon_days: num('horizon_days'), sources: String(f.get('div_sources') || 'any') }
                    : kind === 'forecast_band_exit' ? { side: String(f.get('band_side') || 'either'), horizon: String(f.get('band_horizon') || '') || null }
                      : kind === 'regulatory_publication' ? { window_days: num('reg_window_days'), type_codes: list('reg_type_codes') }
                        : kind === 'job_health' ? { jobs: list('jobs'), include_degraded: f.get('include_degraded') === 'on' }
              : { level: num('level'), direction: String(f.get('cross_direction')) };
      const ticker = String(f.get('ticker') || '').trim().toUpperCase();
      act(() => api('/api/v1/alerts/rules', { method: 'POST', body: JSON.stringify({ name: String(f.get('name') || '').trim(), kind, ticker: ticker || null, params }) }), t('alerts.created'));
    });
    root.querySelectorAll('[data-alert-toggle]').forEach((btn) => btn.addEventListener('click', () => {
      act(() => api(`/api/v1/alerts/rules/${encodeURIComponent(btn.dataset.alertToggle)}/active`, { method: 'POST', body: JSON.stringify({ active: btn.dataset.active !== '1' }) }));
    }));
    root.querySelectorAll('[data-alert-delete]').forEach((btn) => btn.addEventListener('click', () => {
      if (!window.confirm(t('alerts.confirmDelete'))) return;
      act(() => api(`/api/v1/alerts/rules/${encodeURIComponent(btn.dataset.alertDelete)}/delete`, { method: 'POST', body: '{}' }), t('alerts.deleted'));
    }));
    root.querySelectorAll('[data-alert-read]').forEach((btn) => btn.addEventListener('click', () => {
      act(() => api('/api/v1/alerts/events/read', { method: 'POST', body: JSON.stringify({ ids: [btn.dataset.alertRead] }) }));
    }));
    document.getElementById('alerts-read-all').addEventListener('click', () => act(() => api('/api/v1/alerts/events/read', { method: 'POST', body: JSON.stringify({ all: true }) })));
    document.getElementById('alerts-evaluate').addEventListener('click', async () => {
      try {
        const out = await api('/api/v1/alerts/evaluate', { method: 'POST', body: '{}' });
        await renderAlerts();
        const msg = t('alerts.evaluated', { triggered: out.report.triggered, checked: out.report.checked, insufficient: out.report.skipped.insufficient_data, stale: out.report.skipped.stale_observation, open: out.report.skipped.session_not_closed });
        const st = document.getElementById('alerts-status');
        if (st) st.textContent = msg;
        notify(msg, 'ok');
      } catch (err) { notify(err.message, 'error'); }
    });
  }

  /**
   * Dividendes : deux onglets (calendrier, rendements). Aucune date future fabriquée, rendement
   * recalculé côté serveur avec son calcul affiché ; un rendement élevé est signalé, jamais valorisé.
   */
