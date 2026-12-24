// Fragment du client SPA — IA locale et index de connaissances (section de la page Opérations).
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  // ---------------------------------------------------------------------------
  // Local AI
  // ---------------------------------------------------------------------------
  const AI_STATE_CHIP = { ready: 'c-chip--up', disabled: 'c-chip--missing', unchecked: 'c-chip--missing' };
  const aiGigabytes = (mb) => (num(mb) === null ? t('common.missing') : `${fmt(mb / 1024, 1)} ${t('ai.unit.gb')}`);

  function aiFacts(rows) {
    return `<dl style="display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,150px),1fr));gap:10px;margin:0;">${rows
      .map(([key, value]) => `<div style="min-width:0;overflow-wrap:anywhere;"><dt class="t-micro">${t(key)}</dt><dd style="margin:0;">${value}</dd></div>`).join('')}</dl>`;
  }

  function aiCard(title, state, body) {
    return `<article class="c-card"><div class="c-card__label"><span>${title}</span><span class="c-chip ${AI_STATE_CHIP[state] || 'c-chip--warn'}">${opsLabel(`ai.state.${state}`, state)}</span></div>${body}</article>`;
  }

  function aiModelRow(model) {
    const speed = model.speed?.tokens_per_second;
    return `<tr><th scope="row">${esc(model.name)}</th><td>${esc(model.quantization || t('common.missing'))}</td><td class="is-num">${num(model.size_bytes) === null ? t('common.missing') : aiGigabytes(model.size_bytes / 1048576)}</td>
      <td>${opsLabel(`ai.fit.${model.remote ? 'remote' : model.fit.verdict}`, model.fit.verdict)}</td><td class="is-num">${num(speed) === null ? t('common.missing') : fmt(speed, 1)}</td></tr>`;
  }

  function aiSectionHtml(d) {
    const { runtime, knowledge, hardware, queue } = d;
    const gpu = hardware.gpus?.length ? hardware.gpus.map((g) => `${esc(g.name)} (${aiGigabytes(g.memory_mb)})`).join(', ') : t(hardware.unified_memory ? 'ai.gpu.unified' : 'ai.gpu.unknown');
    const models = d.models.filter((m) => m.available).map((m) => ({ ...m, speed: d.inference.find((i) => i.model === m.name && num(i.tokens_per_second) !== null) }));
    const none = `<p class="t-micro" style="margin:0;">${t('ai.off')}</p>`;
    return `<h2 id="ops-group-ai" style="margin:0;font-size:18px;">${t('ai.title')}</h2>
      <p style="margin:0;max-width:82ch;">${t('ai.intro')}</p>
      <div class="c-grid-2" style="align-items:start;">
        ${aiCard(t('ai.model'), runtime.state, runtime.state === 'disabled' ? none : `${runtime.problem ? `<p style="margin:0;">${esc(runtime.problem)}</p>` : ''}${aiFacts([
          ['ai.chatModel', esc(runtime.roles.chat.model || t('ai.notChosen'))], ['ai.embedModel', esc(runtime.roles.embed.model || t('ai.notChosen'))],
          ['ai.waiting', fmt(queue.pending + queue.running, 0)], ['ai.setAside', fmt(queue.dead, 0)]])}`)}
        ${aiCard(t('ai.index'), knowledge.state, knowledge.state !== 'ready' ? none : aiFacts([
          ['ai.documents', fmt(knowledge.documents, 0)], ['ai.passages', fmt(knowledge.passages, 0)], ['ai.vectors', fmt(knowledge.vectors, 0)],
          ['ai.lastPass', knowledge.last_pass_at ? dateTimeFr(knowledge.last_pass_at) : t('common.missing')]]))}
      </div>
      <article class="c-card"><div class="c-card__label">${t('ai.computer')}</div>${aiFacts([
        ['ai.memory', aiGigabytes(hardware.memory_mb)], ['ai.threads', num(hardware.cpu.threads) === null ? t('common.missing') : fmt(hardware.cpu.threads, 0)], ['ai.gpu', gpu],
        ['ai.disk', aiGigabytes(hardware.disk_free_mb)], ['ai.largest', aiGigabytes((hardware.largest_model_gb.gpu ?? hardware.largest_model_gb.cpu) * 1024)]])}
        <p class="t-micro" style="margin:0;">${t('ai.estimate')}</p>
        ${models.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('ai.models')}"><table class="c-table"><thead><tr>${['ai.col.model', 'ai.col.quantization', 'ai.col.size', 'ai.col.fit', 'ai.col.speed'].map((key) => `<th scope="col">${t(key)}</th>`).join('')}</tr></thead><tbody>${models.map(aiModelRow).join('')}</tbody></table></div>` : ''}
      </article>`;
  }

  /** Read apart: a slow or absent model server must not hold back the page. */
  async function fillLocalAi(section) {
    try {
      const html = aiSectionHtml(await api('/api/v1/admin/local-ai'));
      if (section.isConnected) section.innerHTML = html;
    } catch { section.remove(); }
  }
