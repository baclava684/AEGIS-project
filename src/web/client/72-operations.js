// Fragment du client SPA — Opérations d'exploitation (sauvegardes, diagnostics, imports, études) sans console.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  // ---------------------------------------------------------------------------
  // Opérations
  // ---------------------------------------------------------------------------
  const OPS_GROUPS = ['data', 'quality', 'research'];
  const OPS_STATUS_CHIP = { running: 'c-chip--warn', succeeded: 'c-chip--up', failed: 'c-chip--down', interrupted: 'c-chip--missing' };

  /** Libellé traduit d'une clé dynamique, avec repli sur la valeur brute. */
  const opsLabel = (key, fallback) => {
    const value = t(key);
    return value === key ? esc(fallback) : value;
  };

  const opsSize = (bytes) => (num(bytes) === null ? t('common.missing') : `${fmt(bytes / 1048576, 2)} ${t('ops.unit.mb')}`);

  function opsValue(key, value) {
    if (value === null || value === undefined || value === '') return t('common.missing');
    if (typeof value === 'boolean') return value ? t('ops.opt.yes') : t('ops.opt.no');
    if (key.endsWith('bytes')) return opsSize(value);
    if (key.endsWith('_at')) return dateTimeFr(value);
    if (key === 'status' || key === 'mode') return opsLabel(`ops.value.${value}`, value);
    return esc(String(value));
  }

  function opsParamField(op, param, backups) {
    const label = opsLabel(`ops.param.${param.name}`, param.name);
    const id = `ops-${op.id}-${param.name}`;
    if (param.type === 'choice') {
      return choiceGroup({
        name: param.name, id, label, compact: true, selected: param.default,
        options: param.options.map((o) => ({ value: o.value, label: opsLabel(`ops.opt.${o.value}`, o.value) })),
      });
    }
    if (param.type === 'snapshot') {
      if (!backups.length) return `<p class="t-micro">${t('ops.noBackup')}</p>`;
      return choiceGroup({
        name: param.name, id, label, compact: true,
        options: backups.slice(0, 14).map((b) => ({ value: b.name, label: `${dateTimeFr(b.created_at)} · ${opsSize(b.bytes)}` })),
      });
    }
    const attrs = `id="${id}" name="${esc(param.name)}"`;
    let input;
    if (param.type === 'int') input = `<input ${attrs} type="number" min="${param.min}" max="${param.max}" value="${param.default ?? ''}">`;
    else if (param.type === 'date') input = `<input ${attrs} type="date">`;
    else if (param.type === 'json_file') input = `<input ${attrs} type="file" accept=".json,application/json">`;
    else input = `<input ${attrs} type="text" maxlength="320" placeholder="${t('ops.tickersPlaceholder')}" autocomplete="off">`;
    return `<div class="c-field"><label for="${id}">${label}</label>${input}</div>`;
  }

  function opsStatusChip(run) {
    if (!run) return `<span class="c-chip c-chip--missing">${t('ops.neverRun')}</span>`;
    return `<span class="c-chip ${OPS_STATUS_CHIP[run.status] || ''}">${opsLabel(`ops.status.${run.status}`, run.status)}</span>`;
  }

  function opsRunHtml(run) {
    if (!run) return '';
    const result = run.result || {};
    const when = run.ended_at || run.started_at;
    const parts = [`<p class="t-micro" style="margin:0;">${t('ops.lastRun', { when: dateTimeFr(when) })}</p>`];
    if (run.status === 'running') {
      const p = run.progress;
      const seconds = Math.max(0, Math.round((Date.now() - Date.parse(run.started_at)) / 1000));
      parts.push(`<progress style="width:100%;" ${p?.total ? `max="${p.total}" value="${p.done}"` : ''} aria-label="${t('ops.status.running')}"></progress>`);
      parts.push(`<p class="t-micro" style="margin:0;">${p?.total ? `${p.done} / ${p.total} · ${opsLabel(`ops.step.${p.step}`, p.step)} · ` : ''}${t('ops.elapsed', { seconds })}</p>`);
    }
    if (run.error) parts.push(`<p class="t-down" role="alert" style="margin:0;">${esc(storedSentence(run.error))}</p>`);
    for (const notice of result.notices || []) parts.push(`<p style="margin:0;"><strong>${opsLabel(`ops.notice.${notice}`, notice)}</strong></p>`);
    const metrics = Object.entries(result.metrics || {});
    if (metrics.length) {
      parts.push(`<dl style="display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,160px),1fr));gap:10px;margin:0;">${metrics
        .map(([key, value]) => `<div style="min-width:0;overflow-wrap:anywhere;"><dt class="t-micro">${opsLabel(`ops.metric.${key}`, key)}</dt><dd style="margin:0;">${opsValue(key, value)}</dd></div>`).join('')}</dl>`);
    }
    if (result.messages?.length) parts.push(`<ul style="margin:0;padding-left:18px;">${result.messages.map((m) => `<li>${/^[a-z][a-z0-9_]*$/.test(m) ? jobLabel(m) : esc(storedSentence(m))}</li>`).join('')}</ul>`);
    if (result.report_markdown) parts.push(`<div tabindex="0" role="region" aria-label="${t('ops.report')}" style="max-height:360px;overflow:auto;border:1px solid var(--line-base);border-radius:6px;padding:0 12px;">${renderMarkdown(result.report_markdown)}</div>`);
    if (result.detail) {
      parts.push(`<pre class="c-code" data-ops-detail-body tabindex="0" aria-label="${t('ops.showDetail')}" style="max-height:320px;overflow:auto;">${esc(JSON.stringify(result.detail, null, 2))}</pre>`);
    }
    return parts.join('');
  }

  function opsCardHtml(op, backups) {
    return `<article class="c-card" data-ops-card="${esc(op.id)}">
      <div class="c-card__label"><span>${opsLabel(`ops.group.${op.group}`, op.group)}${op.destructive ? ` · <span class="c-chip c-chip--warn">${t('ops.destructive')}</span>` : ''}</span><span data-ops-chip>${opsStatusChip(op.last_run)}</span></div>
      <h3 style="margin:0;font-size:16px;">${opsLabel(op.label_key, op.id)}</h3>
      <p style="margin:0;font-size:13px;">${opsLabel(op.description_key, '')}</p>
      <form data-ops-form="${esc(op.id)}" novalidate style="display:grid;gap:10px;">
        ${op.params.map((p) => opsParamField(op, p, backups)).join('')}
        <div data-ops-confirm hidden role="alertdialog" aria-label="${t('ops.confirmTitle')}" style="border:1px solid var(--warn);background:var(--warn-soft);border-radius:6px;padding:12px;">
          <p style="margin:0 0 8px;"><strong>${t('ops.confirmTitle')}</strong> ${opsLabel(`ops.op.${op.id}.confirm`, '')}</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="c-btn c-btn--primary c-btn--sm" data-ops-yes>${t('ops.confirm')}</button>
            <button type="button" class="c-btn c-btn--ghost c-btn--sm" data-ops-no>${t('ops.cancel')}</button>
          </div>
        </div>
        ${op.allowed ? '' : `<p class="t-micro">${t('ops.ownerOnly')}</p>`}
        <div><button type="submit" class="c-btn c-btn--primary c-btn--sm" data-ops-launch ${op.allowed && !(op.params.some((p) => p.type === 'snapshot') && !backups.length) ? '' : 'disabled'}>${t('ops.run')}</button></div>
      </form>
      <div data-ops-result role="status" aria-live="polite" style="display:grid;gap:10px;min-width:0;">${opsRunHtml(op.last_run)}</div>
    </article>`;
  }

  async function opsReadParams(op, form) {
    const params = {};
    for (const param of op.params) {
      if (param.type === 'choice' || param.type === 'snapshot') {
        const value = choiceValue(form, param.name);
        if (value) params[param.name] = value;
        continue;
      }
      const input = form.querySelector(`[name="${param.name}"]`);
      if (param.type === 'json_file') {
        const file = input.files?.[0];
        if (!file) throw new Error(t('ops.fileRequired'));
        if (file.size > param.max_bytes) throw new Error(t('ops.fileTooLarge', { max: opsSize(param.max_bytes) }));
        try { params[param.name] = JSON.parse(await file.text()); } catch { throw new Error(t('ops.fileInvalid')); }
        continue;
      }
      const value = String(input.value || '').trim();
      if (value) params[param.name] = param.type === 'int' ? Number(value) : value;
    }
    return params;
  }

  function opsPaint(card, run) {
    card.querySelector('[data-ops-chip]').innerHTML = opsStatusChip(run);
    const out = card.querySelector('[data-ops-result]');
    out.innerHTML = opsRunHtml(run);
  }

  /** Suit une exécution jusqu'à sa fin ; s'arrête si la carte quitte l'écran. */
  async function opsFollow(op, card, run) {
    const button = card.querySelector('[data-ops-launch]');
    let current = run;
    let delay = 700;
    button.disabled = true;
    opsPaint(card, current);
    while (current.status === 'running') {
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay = Math.min(3000, delay + 300);
      if (!card.isConnected) return;
      try { current = (await api(`/api/v1/admin/operations/runs/${encodeURIComponent(current.id)}`)).run; }
      catch (err) { if (err.status === 401 || err.status === 403) { notify(err.message, 'error'); return; } continue; }
      // Redessiner la zone de résultat seulement tant qu'elle change : progression ou fin.
      opsPaint(card, current);
    }
    button.disabled = !op.allowed;
    notify(`${opsLabel(op.label_key, op.id)}${t('common.colon')}${opsLabel(`ops.status.${current.status}`, current.status)}`, current.status === 'succeeded' ? 'ok' : 'error');
    if (current.status !== 'succeeded' || current.result?.shutting_down) return;
    // Une nouvelle sauvegarde ou une restauration préparée modifie les choix et bandeaux de la page.
    if (['backup', 'restore_prepare', 'restore_cancel'].includes(op.id) && card.isConnected) await renderOperations({ keep: { id: op.id, run: current } });
  }

  async function opsLaunch(op, card, confirmed) {
    const form = card.querySelector('[data-ops-form]');
    const button = card.querySelector('[data-ops-launch]');
    button.disabled = true;
    try {
      const params = await opsReadParams(op, form);
      const body = confirmed ? { params, confirm: op.id } : { params };
      const { run } = await api(`/api/v1/admin/operations/${encodeURIComponent(op.id)}/run`, { method: 'POST', body: JSON.stringify(body) });
      await opsFollow(op, card, run);
    } catch (err) {
      notify(err.message, 'error');
      button.disabled = false;
    }
  }

  function opsRestoreBanner(data) {
    const lines = [];
    if (data.pending_restore) lines.push(t('ops.restore.pending', { file: esc(data.pending_restore.snapshot) }));
    const last = data.last_restore;
    if (last) {
      lines.push(last.applied
        ? t('ops.restore.applied', { when: dateTimeFr(last.at), file: esc(last.snapshot) })
        : t('ops.restore.failed', { when: dateTimeFr(last.at), error: esc(storedSentence(last.error || '')) }));
    }
    return lines.length ? `<div class="c-card">${lines.map((l) => `<p style="margin:0;">${l}</p>`).join('')}</div>` : '';
  }

  async function renderOperations({ keep = null } = {}) {
    let data;
    try {
      data = await api('/api/v1/admin/operations');
    } catch (err) {
      if (![401, 403].includes(err.status)) throw err;
      root.innerHTML = authGate(t('ops.title'), err.status === 401 ? t('ops.loginRequired') : esc(err.message));
      return;
    }
    const elsewhere = [['/admin', 'jobs'], ['/recherche', 'research'], ['/donnees', 'quality']];
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        ${pageHeader(t('ops.kicker'), t('ops.title'))}
        <p style="margin:0;max-width:82ch;">${t('ops.intro')}</p>
        ${opsRestoreBanner(data)}
        ${OPS_GROUPS.map((group) => `<section aria-labelledby="ops-group-${group}" style="display:grid;gap:12px;">
          <h2 id="ops-group-${group}" style="margin:0;font-size:18px;">${t(`ops.group.${group}`)}</h2>
          <div class="c-grid-2" style="align-items:start;">${data.operations.filter((op) => op.group === group).map((op) => opsCardHtml(op, data.backups)).join('')}</div>
        </section>`).join('')}
        <section data-local-ai aria-labelledby="ops-group-ai" style="display:grid;gap:12px;"><h2 id="ops-group-ai" style="margin:0;font-size:18px;">${t('ai.title')}</h2></section>
        <section class="c-card">
          <div class="c-card__label">${t('ops.elsewhere')}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">${elsewhere.map(([href, key]) => `<a href="${href}" data-link class="c-btn c-btn--ghost c-btn--sm">${t(`ops.link.${key}`)}</a>`).join('')}</div>
        </section>
      </div>`;
    fillLocalAi(root.querySelector('[data-local-ai]'));
    for (const op of data.operations) {
      const card = root.querySelector(`[data-ops-card="${op.id}"]`);
      if (!card) continue;
      const form = card.querySelector('[data-ops-form]');
      const confirmation = card.querySelector('[data-ops-confirm]');
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        if (op.destructive) { confirmation.hidden = false; card.querySelector('[data-ops-no]').focus(); return; }
        opsLaunch(op, card, false);
      });
      card.querySelector('[data-ops-yes]').addEventListener('click', () => { confirmation.hidden = true; opsLaunch(op, card, true); });
      card.querySelector('[data-ops-no]').addEventListener('click', () => { confirmation.hidden = true; card.querySelector('[data-ops-launch]').focus(); });
      const run = keep?.id === op.id ? keep.run : op.last_run;
      if (run?.status === 'running') opsFollow(op, card, run);
      else opsPaint(card, run);
    }
  }
