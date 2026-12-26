// Fragment du client SPA — Croisements, initiés, Discord, rapports, santé.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  async function renderCrossRef(filters = {}) {
    const ticker = filters.ticker || '';
    const result = ticker ? await api(`/api/v1/cross-ref/${encodeURIComponent(ticker)}?${new URLSearchParams({ days: filters.days || '90' })}`) : null;
    root.innerHTML = `<section style="display:grid;gap:20px;">
      <h1>${t('crossref.title')}</h1>
      <p>${t('crossref.intro')}</p>
      <form id="crossref-filters" class="c-card c-filters"><label class="c-field">${t('crossref.exactTicker')} <input name="ticker" required maxlength="24" value="${esc(ticker)}" placeholder="MC.PA"></label><label class="c-field">${t('crossref.windowDays')} <input type="number" name="days" min="1" max="366" value="${esc(filters.days || '90')}"></label><button type="submit" class="c-btn">${t('crossref.run')}</button></form>
      ${result ? `<h2>${esc(result.ticker)} · ${esc(result.from_date)} → ${esc(result.as_of)}</h2>
        <div class="c-grid-3"><div class="c-card">${t('crossref.insiders', { n: result.coverage.insider })}</div><div class="c-card">${t('crossref.politics', { n: result.coverage.political })}</div><div class="c-card">${t('crossref.news', { n: result.coverage.news })}</div></div>
        <p>${result.coverage.truncated ? t('crossref.truncated') : t('crossref.maxRows')} ${t('crossref.disclaimer')}</p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}"><table class="c-table"><caption>${t('crossref.caption')}</caption><thead><tr><th>${t('crossref.colFamily')}</th><th>${t('crossref.colDocument')}</th><th>${t('crossref.colTransaction')}</th><th>${t('crossref.colDisclosed')}</th><th>${t('crossref.colSource')}</th></tr></thead><tbody>${result.entries.map((r) => `<tr><td>${storedLabel(r.type)}</td><td>${esc(r.label)}</td><td>${dateFr(r.event_date) || t('common.missing')}</td><td>${dateFr(r.disclosed_at) || t('common.missing')}</td><td>${dateTimeFr(r.retrieved_at) || t('common.missing')}<br>${esc(r.source)} · ${intelligenceSource(r.source_url)}</td></tr>`).join('') || `<tr><td colspan="5">${t('crossref.empty')}</td></tr>`}</tbody></table></div>
        <div class="c-card">${result.warnings.map((w) => `<p>${storedLabel(w)}</p>`).join('')}</div>
        <a href="/api/v1/cross-ref/${encodeURIComponent(result.ticker)}?days=${encodeURIComponent(result.days)}">${t('crossref.openJson')}</a>` : `<p>${t('crossref.prompt')}</p>`}
    </section>`;
    document.getElementById('crossref-filters').addEventListener('submit', (e) => {
      e.preventDefault(); const form = new FormData(e.currentTarget);
      renderCrossRef({ ticker: String(form.get('ticker')).trim().toUpperCase(), days: String(form.get('days') || '90') }).catch((err) => notify(err.message));
    });
  }

  /** Notes de bas de page d'un Formulaire 4 (texte de la déclaration, jamais interprété). */
  const insiderNotes = (r) => { try { return r.footnotes_json ? JSON.parse(r.footnotes_json) : []; } catch { return []; } };
  const insiderFootnoted = (r, field) => insiderNotes(r).some((n) => Array.isArray(n.fields) && n.fields.includes(field));
  const insiderFootnotes = (r) => {
    const notes = insiderNotes(r);
    if (!notes.length) return '';
    return `<div style="margin-top:4px;min-width:200px;"><span class="t-micro">${t('insider.notes', { n: notes.length })}</span><ul style="margin:4px 0 0;padding-left:16px;font-size:12px;">${notes.map((n) => `<li><strong>${esc(n.id)}</strong> (${esc((n.fields || []).join(', '))}) : ${n.text ? esc(n.text) : t('common.missing')}</li>`).join('')}</ul></div>`;
  };

  async function renderInsider(filters = {}, offset = 0) {
    const query = new URLSearchParams({ limit: '50', offset: String(offset), ...filters });
    const [result, amfResult] = await Promise.all([
      api(`/api/v1/insider?${query}`),
      api(`/api/v1/insider/amf?${new URLSearchParams({ limit: '25', ...(filters.ticker ? { ticker: filters.ticker } : {}) })}`).catch(() => ({ data: [], total: 0 })),
    ]);
    const rows = result.data || [];
    const amfRows = amfResult.data || [];
    const amfLink = (url) => externalLink(url, t('insider.amfPdf'), { hosts: ['bdif.amf-france.org'], otherwise: t('common.missing') });
    const sourceLink = (url) => externalLink(url, t('common.form4Link'), { hosts: ['www.sec.gov'], otherwise: t('common.missing') });
    root.innerHTML = `
      <section style="display:grid;gap:20px;">
        <h1>${t('insider.title')}</h1>
        <p>${t('insider.intro')}</p>
        <form id="insider-filters" class="c-card c-filters">
          <label class="c-field">${t('insider.symbol')} <input name="ticker" value="${esc(filters.ticker || '')}" placeholder="MC.PA" maxlength="24"></label>
          ${choiceGroup({ name: 'transaction_code', label: t('insider.operation'), selected: filters.transaction_code || '', options: [{ value: '', label: t('insider.all') }, { value: 'P', label: t('insider.buys') }, { value: 'S', label: t('insider.sells') }] })}
          <button class="c-btn" type="submit">${t('insider.filter')}</button>
        </form>
        <section class="c-card" aria-labelledby="amf-bdif-title">
          <h2 id="amf-bdif-title">${t('insider.amfTitle')}</h2>
          <p class="t-micro" style="margin:0;">${t('insider.amfHint')}</p>
          <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('insider.amfTitle')}"><table class="c-table">
            <thead><tr><th>${t('insider.amfColIssuer')}</th><th>${t('insider.amfColRef')}</th><th>${t('insider.amfColType')}</th><th>${t('insider.amfColDate')}</th><th>${t('insider.amfColDoc')}</th></tr></thead>
            <tbody>${amfRows.map((r) => `<tr><td>${esc(r.issuer_name)}${r.ticker ? `<br><span class="t-mono">${esc(r.ticker)}</span>` : ''}</td><td class="t-mono">${esc(r.source_id)}</td><td>${esc(r.document_type)}${r.language ? ` · ${esc(r.language)}` : ''}</td><td>${r.publication_date ? esc(dateFr(r.publication_date) || r.publication_date) : t('common.missing')}</td><td>${amfLink(r.document_url)}</td></tr>`).join('') || `<tr><td colspan="5">${t('insider.amfEmpty')}</td></tr>`}</tbody>
          </table></div>
        </section>
        <h2 style="margin:0;">${t('insider.usTitle')}</h2>
        <p>${t('insider.summary', { total: esc(result.meta.total) })}</p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}"><table class="c-table">
          <caption>${t('insider.caption')}</caption>
          <thead><tr><th>${t('insider.colCompany')}</th><th>${t('insider.colOwner')}</th><th>${t('insider.colOperation')}</th><th>${t('insider.colCode')}</th><th>${t('insider.colShares')}</th><th>${t('insider.colPrice')}</th><th>${t('insider.colValue')}</th><th>${t('insider.colSource')}</th></tr></thead>
          <tbody>${rows.map((r) => `<tr><td>${esc(r.ticker)}<br>${esc(r.issuer_name)}</td><td>${esc(r.reporting_owner_name)}<br>${esc(r.officer_title || '')}${r.ownership_nature === 'Indirect' ? `<br><span class="t-micro">${r.nature_of_ownership ? t('insider.indirectNature', { nature: esc(r.nature_of_ownership) }) : t('insider.indirect')}</span>` : ''}</td><td>${dateFr(r.transaction_date) || t('common.missing')}<br>${dateFr(r.filing_date) || t('common.missing')}${r.transaction_timeliness === 'L' ? `<br><span class="c-chip c-chip--warn">${t('insider.late')}</span>` : ''}</td><td>${esc(r.transaction_code)}${r.acquired_disposed ? ` · ${t(r.acquired_disposed === 'A' ? 'insider.acquired' : 'insider.disposed')}` : ''}<br>${r.instrument_type === 'derivative' ? t('insider.derivative') : t('insider.nonDerivative')}${r.security_title ? `<br><span class="t-micro">${esc(r.security_title)}</span>` : ''}${insiderFootnotes(r)}</td><td>${r.shares === null ? t('common.missing') : fmt(r.shares)}</td><td>${r.price_per_share === null ? t('common.missing') : fmt(r.price_per_share)}${insiderFootnoted(r, 'transactionPricePerShare') ? `<br><span class="t-micro">${t('insider.seeNote')}</span>` : ''}</td><td>${r.total_value === null ? t('common.missing') : fmt(r.total_value)}</td><td>${sourceLink(r.filing_url)}<br>${esc(r.created_at)}</td></tr>`).join('') || `<tr><td colspan="8">${t('insider.empty')}</td></tr>`}</tbody>
        </table></div>
        <div style="display:flex;gap:12px;"><button class="c-btn" id="insider-prev" ${offset === 0 ? 'disabled' : ''}>${t('common.previous')}</button><button class="c-btn" id="insider-next" ${offset + rows.length >= result.meta.total ? 'disabled' : ''}>${t('common.next')}</button></div>
        <p>${t('insider.coverage')}</p>
      </section>`;
    document.getElementById('insider-prev').addEventListener('click', () => renderInsider(filters,Math.max(0,offset-50)).catch((err) => notify(err.message)));
    document.getElementById('insider-next').addEventListener('click', () => renderInsider(filters,offset+50).catch((err) => notify(err.message)));
    document.getElementById('insider-filters').addEventListener('submit', (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      renderInsider({ ticker: String(form.get('ticker') || '').trim().toUpperCase(), transaction_code: String(form.get('transaction_code') || '') })
        .catch((err) => notify(err.message));
    });
  }

  async function renderDiscord() {
    const data = await api('/api/v1/discord');
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        <p class="t-micro" style="margin:0;"><a href="/strategies" data-link>${t('nav.strategies')}</a> › ${t('strategies.subnavDiscord')}</p>
        <h1>${t('discord.title')}</h1>
        ${strategySubnav('/discord')}
        <p>${t('discord.intro')}</p>
        <p class="t-micro" style="margin:0;">${t('discord.importHint')} <a href="/assistant" data-link>${t('assistant.import.cta')} →</a></p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
          <table class="c-table">
            <thead><tr><th>${t('discord.contributor')}</th><th>${t('discord.server')}</th><th class="is-num">${t('discord.resolved')}</th><th class="is-num">${t('discord.hitRate')}</th><th class="is-num">${t('discord.estimator')}</th><th class="is-num">${t('discord.weight')}</th><th>${t('discord.tier')}</th></tr></thead>
            <tbody>
              ${data.contributors.map((c) => `<tr>
                <td class="t-mono">${esc(c.handle)}</td>
                <td>${c.server === 'unknown' ? t('common.dash') : esc(c.server)}</td>
                <td class="is-num">${c.n_resolved}</td>
                <td class="is-num">${c.hit_rate !== null ? `${fmt(c.hit_rate * 100, 1)} %` : t('common.missing')}</td>
                <td class="is-num t-accent">${fmt(c.shrunk_score, 3)}</td>
                <td class="is-num">${fmt(c.layer_weight, 3)}</td>
                <td><span class="c-chip ${c.n_resolved < 20 ? 'c-chip--warn' : c.reliability_tier === 'reliable' ? 'c-chip--up' : 'c-chip--fait'}">${c.n_resolved < 20 ? t('discord.insufficientSample') : storedLabel(c.reliability_tier)}</span></td>
              </tr>`).join('') || emptyRow(7, t('discord.noContributor'))}
            </tbody>
          </table>
        </div>
        <div class="c-grid-2">
          <div class="c-card">
            <div class="c-card__label">${t('discord.sources')}</div>
            ${data.sources.map((s) => `<div style="font-size:13px;display:grid;gap:2px;">
              <strong>${esc(s.server)} · <span class="t-mono">${esc(s.channel)}</span></strong>
              <span class="t-micro">${t('discord.mode')} ${esc(s.access_mode)} · ${t('discord.lastSync')} ${s.last_synced_at ? esc(dateTimeFr(s.last_synced_at)) : t('discord.never')}${s.channel_id ? ` · ${t('discord.channel', { id: esc(s.channel_id) })}` : ''}</span>
            </div>`).join('') || t('common.missing')}
            <p style="font-size:12.5px;">${t('discord.syncNote')}</p>
          </div>
          <div class="c-card">
            <div class="c-card__label">${t('discord.recentSignals')}</div>
            ${data.forecasts.slice(0, 8).map((f) => `<div style="font-size:13px;display:grid;gap:2px;">
              <span class="t-micro">${esc(dateTimeFr(f.posted_at))} · ${esc(f.author)}${f.source_slug ? ` · ${esc(f.source_slug)}` : ''}</span>
              <span>${esc(f.ticker || t('common.dash'))} ${storedLabel(f.direction)} · ${t('discord.reference')} ${price(f.reference_price)}${f.target_price === null ? '' : ` · ${t('discord.target')} ${price(f.target_price)}`} · ${storedLabel(f.status)}</span>
              <span class="t-micro" style="overflow-wrap:anywhere;">${t('discord.message', { text: `${esc([...f.raw_text].slice(0, 160).join(''))}${[...f.raw_text].length > 160 ? '…' : ''}` })}</span>
              <span class="t-micro">${f.not_counted ? t('discord.notCounted', { why: t(`discord.why.${f.not_counted}`) }) : t('discord.counted')}</span>
            </div>`).join('') || `<p style="font-size:13px;">${t('discord.noSignals')}</p>`}
          </div>
        </div>
      </div>`;
  }

  const REPORT_KINDS = { FACT: 'fait', FAIT: 'fait', ESTIMATE: 'estimation', ESTIMATION: 'estimation', HYPOTHESIS: 'hypothese', 'HYPOTHÈSE': 'hypothese' };
  /** The report as a page: what is a fact, an estimate or a hypothesis is a tag, and days and months are written as elsewhere. The file to download does not change; code and links neither. */
  function reportHtml(markdown) {
    let kept = '';
    return renderMarkdown(markdown).split(/(<[^>]+>)/).map((part) => {
      if (part.startsWith('<')) { const tag = /^<(\/?)(code|pre|a)\b/.exec(part); if (tag) kept = tag[1] ? '' : tag[2]; return part; }
      return kept ? part : part.replace(/^\[([A-ZÈ]+)\]/, (text, word) => (REPORT_KINDS[word] ? `<span class="c-chip c-chip--${REPORT_KINDS[word]}">${word[0]}${word.slice(1).toLowerCase()}</span>` : text))
        .replace(/(?<=^|[\s(])\d{4}-\d{2}(?:-\d{2})?(?=$|[\s.,;:)])/g, periodText);
    }).join('');
  }

  async function renderReports(week = null) {
    const again = drawAgain(renderReports);
    const data = await api(`/api/v1/reports?language=${locale}`);
    const latest = data.reports.find((r) => r.week_iso === week) || data.reports[0] || null;
    const sections = latest ? [...latest.markdown.matchAll(/^## (.+)$/gm)].map((x) => x[1].trim()) : [];
    root.innerHTML = `
      <div class="l-stack">
        ${pageHeader(t('reports.kicker'), t('reports.title'), `${latest ? `<a class="c-btn c-btn--ghost c-btn--sm" href="/api/v1/reports/${encodeURIComponent(latest.week_iso)}/markdown?language=${locale}" download="RAPPORT--${esc(latest.week_iso)}.md">${t('reports.download')}</a>` : ''}<button type="button" class="c-btn c-btn--primary c-btn--sm" id="gen-rep-btn">${t('reports.generate')}</button>`)}
        ${latest ? `<div class="c-doc">
          <article class="c-panel c-prose" id="report-body">${reportHtml(latest.markdown)}</article>
          <aside class="l-stack" style="gap:12px;">
            ${panel(esc(latest.week_iso), `<dl class="c-kv"><dt>${t('reports.statusCol')}</dt><dd>${storedLabel(latest.status)}</dd><dt>${t('reports.lengthCol')}</dt><dd>${t('reports.words', { n: fmt(latest.word_count, 0) })}</dd></dl>`)}
            ${panel(t('reports.contents'), `<nav aria-label="${t('reports.contents')}"><ol class="c-toc">${sections.map((s, i) => `<li><a href="#section-${i + 1}" data-toc="${i}">${esc(s.replace(/^\d+\.\s*/, ''))}</a></li>`).join('')}</ol></nav>`)}
            ${data.reports.length > 1 ? panel(t('reports.history'), `<ul class="c-list">${data.reports.map((r) => `<li class="c-list__row"><button type="button" class="c-btn c-btn--ghost c-btn--sm" data-report="${esc(r.week_iso)}"${r === latest ? ' aria-current="true"' : ''}>${esc(r.week_iso)}</button><span class="t-micro">${t('reports.words', { n: fmt(r.word_count, 0) })} · ${storedLabel(r.status)}</span></li>`).join('')}</ul>`) : ''}
          </aside>
        </div>` : panel(t('reports.title'), emptyState(t('reports.noReport')))}
      </div>`;
    const headings = [...root.querySelectorAll('#report-body h3')];
    root.querySelectorAll('[data-toc]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); headings[Number(a.dataset.toc)]?.scrollIntoView({ behavior: reducedMotionWanted() ? 'auto' : 'smooth', block: 'start' }); }));
    root.querySelectorAll('[data-report]').forEach((b) => b.addEventListener('click', () => renderReports(b.dataset.report)));
    document.getElementById('gen-rep-btn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        await api('/api/v1/reports/generate', { method: 'POST', body: '{}' });
        notify(t('reports.saved'), 'ok');
        await again();
      } catch (err) {
        notify(err.message, 'error');
        btn.disabled = false;
      }
    });
  }

  const JOB_TONE = { ok: 'up', failed: 'down', down: 'down', degraded: 'warn', running: 'accent' };
  const jobChip = (s) => `<span class="c-chip c-chip--${JOB_TONE[s] || 'missing'}">${['ok', 'failed', 'down', 'degraded', 'running', 'never_run', 'unchecked'].includes(s) ? t(`health.${s}`) : esc(s)}</span>`;

  /** Names of the sources, each once: the ECB answers at two addresses. */
  const sourceNames = (codes) => [...new Map((codes || []).map((code) => [sourceLabel(code).replace(/<[^>]+>/g, ''), sourceLabel(code)])).values()].join(', ');

  /** The jobs to check come first; the others keep the order of the day. */
  const urgency = (job) => ['degraded', 'failed'].indexOf(job.last_status);

  /** Why a job failed or is incomplete, in plain words. */
  function jobReason(job) {
    if (job.last_error && !job.reasons?.length) return t('reason.failed');
    return (job.reasons || []).map(({ code, count, items = [] }) => t(`reason.${code}`, { n: count, items: code === 'sources_down' ? sourceNames(items) : items.map(storedLabel).join(', ') })).join('<br>') || t('common.dash');
  }

  async function renderStatus() {
    const h = await refreshHealth();
    if (!h) throw new Error('API unavailable');
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        ${pageHeader(t('nav.g.command'), t('nav.status'), `<a href="/operations" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.operations')}</a><a href="/donnees" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.data')}</a>`)}
        ${strip([
          { k: t('status.global'), v: healthLabel(h), n: ['low', 'full'].includes(h.drive?.state) ? t('status.driveNeeds', { free: fmt(h.drive.free_mb, 0), needed: fmt(h.drive.needed_mb, 0) }) : `${t('status.version')} ${esc(h.version)} · ${t('status.db')} ${esc(h.db)} · ${externalLink(`https://github.com/baclava684/AEGIS-project/blob/stable/docs/WHATS-NEW${locale.startsWith('fr') ? '.fr' : ''}.md`, t('status.whatsNew'), { hosts: ['github.com'] })}`, text: true },
          { k: t('status.vault'), v: jobChip(h.vault.integrity), n: `${t('status.pendingFile')} ${h.vault.pending_writes} · ${t('status.mode')} ${esc(h.vault.mode)}`, text: true },
          { k: t('status.externalSources'), v: jobChip(h.sources.overall), n: `${t('status.sourcesDownShort')}${t('common.colon')}${sourceNames(h.sources.sourcesDown) || t('status.noneDown')}`, text: true },
          { k: t('status.jobsIssues'), v: (h.jobs_with_issues || []).length, n: (h.jobs_with_issues || []).map(jobLabel).join(', ') },
        ])}
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
          <table class="c-table">
            <thead><tr><th>${t('status.job')}</th><th>${t('status.window')}</th><th>${t('status.lastStatus')}</th><th class="is-num">${t('status.rows')}</th><th>${t('status.lastEnd')}</th><th>${t('status.error')}</th></tr></thead>
            <tbody>
              ${Object.entries(h.jobs).sort(([, a], [, b]) => urgency(b) - urgency(a)).map(([name, j]) => `<tr>
                <td>${jobLabel(name)} <span class="t-micro t-mono">${esc(name)}</span></td>
                <td>${storedLabel(j.window)}</td>
                <td>${jobChip(j.last_status)}</td>
                <td class="is-num">${j.last_ended_at ? fmt(j.last_rows, 0) : t('common.dash')}</td>
                <td class="t-num" style="white-space:nowrap;">${j.last_ended_at ? dateTimeFr(j.last_ended_at) : t('common.dash')}</td>
                <td style="font-size:12px;color:var(--text-low);">${jobReason(j)}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
  }

