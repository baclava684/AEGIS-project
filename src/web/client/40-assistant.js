// Fragment du client SPA — Assistant de stratégie.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  let assistantView = 0; // an answer that arrives late does not bring back the conversation that was left meanwhile
  async function renderAssistant(selectedId = null) {
    const again = drawAgain(renderAssistant);
    const view = (assistantView += 1);
    let list;
    try { list = await api('/api/v1/assistant/conversations'); }
    catch (err) {
      if (![401, 403].includes(err.status)) throw err;
      root.innerHTML = authGate(t('assistant.title'), err.status === 401 ? t('assistant.loginRequired') : esc(err.message));
      return;
    }
    const currentId = selectedId || list.conversations[0]?.id || null;
    const conv = currentId ? (await api(`/api/v1/assistant/conversations/${encodeURIComponent(currentId)}`)).conversation : null;
    if (view !== assistantView) return;
    const actionLabel = (a) => (a.kind === 'save_strategy'
      ? t('assistant.action.save', { risk: storedLabel(a.payload.risk_level), horizon: t(`assistant.years.${a.payload.horizon}`), dd: fmt(a.payload.max_drawdown_pct, 0) })
      : t('assistant.action.run', { ticker: esc(a.payload.ticker), windows: esc(a.payload.windows.join('/')) }));
    const statusChip = (st) => `<span class="c-chip ${st === 'executed' ? 'c-chip--up' : st === 'failed' ? 'c-chip--down' : st === 'rejected' ? 'c-chip--missing' : 'c-chip--warn'}">${t(`assistant.status.${st}`)}</span>`;
    const resultText = (a) => {
      if (!a.result) return '';
      if (a.result.error) return `<br><span class="t-micro">${esc(storedSentence(a.result.error))}</span>`;
      if (a.kind === 'save_strategy') return `<br><a href="/strategies" data-link>${t('assistant.savedAs', { slug: esc(a.result.strategy_slug) })}</a>`;
      return `<br><span class="t-micro">${t('assistant.experimentResult', { id: esc(a.result.experiment_id), decision: labDecision(a.result.decision), n: a.result.candidates_generated })}</span> <a href="/recherche/${encodeURIComponent(a.result.experiment_id)}" data-link>${t('assistant.openLab')}</a>`;
    };
    /** What the assistant answers, in the language of the page: the sentence kept with the conversation is in English. */
    const assistantSays = (m) => {
      const p = m.structured; if (!p) return m.content; if (p.refusal) return storedSentence(p.refusal);
      const { tickers, sectors, hypothesis_families: families } = p.understanding; const found = [...tickers, ...sectors.map((sector) => storedText(sector))].join(', '); const conflicts = p.discord_import?.contradictions?.length;
      return [p.discord_import && t('assistant.said.imported'), found ? t('assistant.said.understood', { found }) : t('assistant.said.nothing'), families.length && t('assistant.said.families', { families: families.map((name) => storedText(name)).join(', ') }),
        p.actions.length && t('assistant.said.actions', { n: p.actions.length }), p.missing.length && t('assistant.said.missing', { n: p.missing.length }), conflicts && t('assistant.said.conflicts', { n: conflicts })].filter(Boolean).join(' ');
    };
    const structuredCard = (m) => {
      const p = m.structured;
      if (!p || p.refusal) return '';
      const actions = conv.actions.filter((a) => a.message_id === m.id);
      return `<div style="display:grid;gap:8px;margin-top:8px;">
        ${p.data_requirements.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('assistant.dataTable')}"><table class="c-table"><thead><tr><th>${t('assistant.colTicker')}</th><th class="is-num">${t('assistant.colQuotes')}</th><th>${t('assistant.colPeriod')}</th><th class="is-num">${t('assistant.colDividends')}</th><th>${t('assistant.colReady')}</th></tr></thead><tbody>
          ${p.data_requirements.map((d) => `<tr><td>${esc(d.ticker)}</td><td class="is-num">${fmt(d.eligible_quotes, 0)}${d.excluded_quotes ? `<br><span class="t-micro">${t('assistant.excluded', { n: fmt(d.excluded_quotes, 0) })}</span>` : ''}</td><td>${d.first_date ? `${dateFr(d.first_date)} → ${dateFr(d.last_date)}` : t('common.missing')}</td><td class="is-num">${d.eligible_dividends}</td><td>${d.research_ready ? t('assistant.ready') : t('assistant.notReady')}</td></tr>`).join('')}
        </tbody></table></div>` : ''}
        <p style="margin:0;font-size:13px;"><strong>${t('assistant.config')}</strong> ${t('assistant.configLine', { risk: storedLabel(p.proposed_configuration.risk_level), horizon: t(`assistant.years.${p.proposed_configuration.horizon}`), dd: fmt(p.proposed_configuration.max_drawdown_pct, 0), sectors: esc(p.proposed_configuration.sectors.join(', ') || '—'), excl: esc(p.proposed_configuration.exclusions.join(', ') || '—') })}</p>
        ${p.missing.length ? `<div><strong style="font-size:13px;">${t('assistant.missing')}</strong><ul style="margin:4px 0 0;padding-left:18px;font-size:13px;">${p.missing.map((x) => `<li>${esc(storedSentence(x))}</li>`).join('')}</ul></div>` : ''}
        <div><strong style="font-size:13px;">${t('assistant.assumptions')}</strong><ul style="margin:4px 0 0;padding-left:18px;font-size:13px;">${p.assumptions.map((x) => `<li>${storedLabel(x)}</li>`).join('')}</ul></div>
        ${actions.length ? `<ul style="list-style:none;margin:0;padding:0;display:grid;gap:6px;">${actions.map((a) => `<li style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;border:1px solid var(--line-base);border-radius:6px;padding:8px;">
          <span style="font-size:13px;">${actionLabel(a)} ${statusChip(a.status)}${resultText(a)}</span>
          ${a.status === 'proposed' ? `<span style="display:flex;gap:6px;"><button type="button" class="c-btn c-btn--primary c-btn--sm" data-action-confirm="${esc(a.id)}" data-action-label="${esc(actionLabel(a))}">${t('assistant.confirm')}</button><button type="button" class="c-btn c-btn--ghost c-btn--sm" data-action-reject="${esc(a.id)}">${t('assistant.reject')}</button></span>` : ''}
        </li>`).join('')}</ul>` : ''}
      </div>`;
    };
    // Lien vers le message d'origine : uniquement un lien de message Discord https (validé aussi côté serveur).
    const discordHosts = ['', 'ptb.', 'canary.'].flatMap((edition) => [`${edition}discord.com`, `${edition}discordapp.com`]);
    const discordLink = (url) => externalLink(url, `${t('assistant.import.openOriginal')} ↗`, { hosts: discordHosts });
    const listBlock = (title, items, warn = false) => (items.length
      ? `<div><strong style="font-size:13px;">${title}</strong>${warn ? ` <span class="c-chip c-chip--warn">${items.length}</span>` : ''}<ul style="margin:4px 0 0;padding-left:18px;font-size:13px;">${items.map((x) => `<li>${x}</li>`).join('')}</ul></div>` : '');
    const originCard = (o) => {
      const x = o.extraction;
      const v = o.verification;
      const meta = [
        [t('assistant.import.server'), o.server_label ? esc(o.server_label) : t('common.missing')],
        [t('assistant.import.author'), o.author_label ? esc(o.author_label) : t('common.missing')],
        [t('assistant.import.postedAt'), o.posted_at ? esc(dateTimeFr(o.posted_at) || o.posted_at) : t('common.missing')],
        [t('assistant.import.importedAt'), `${esc(dateTimeFr(o.imported_at) || o.imported_at)} · ${esc(o.imported_by)}`],
        [t('assistant.import.link'), o.message_url ? discordLink(o.message_url) || esc(o.message_url) : t('common.missing')],
      ];
      const levelText = (l) => `${t(`assistant.import.level.${l.kind}`)} ${price(l.value)} <span class="t-micro">(${t('common.quoted', { text: esc(l.text) })})</span>`;
      return `<section aria-labelledby="assistant-origin-title" style="display:grid;gap:10px;border:1px solid var(--line-base);border-radius:8px;padding:12px;">
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;">
          <h3 id="assistant-origin-title" style="margin:0;font-size:15px;">${t('assistant.import.originTitle')}</h3>
          <span><span class="c-chip c-chip--warn">${t('assistant.import.notValidated')}</span> <span class="c-chip ${v.status === 'teste' ? 'c-chip--up' : 'c-chip--missing'}">${t(`assistant.import.verification.${v.status}`)}</span></span>
        </div>
        <p class="t-micro" style="margin:0;">${esc(storedSentence(x.validation.label))} ${esc(storedSentence(v.note))}</p>
        <dl style="display:grid;grid-template-columns:max-content 1fr;gap:4px 12px;margin:0;font-size:13px;">${meta.map(([k, val]) => `<dt style="color:var(--text-lo);">${k}</dt><dd style="margin:0;min-width:0;overflow-wrap:anywhere;">${val}</dd>`).join('')}</dl>
        <blockquote style="margin:0;padding:8px 12px;border-left:3px solid var(--line-strong);white-space:pre-wrap;overflow-wrap:anywhere;max-height:16em;overflow:auto;font-size:13px;" tabindex="0" aria-label="${t('assistant.import.originalText')}">${esc(o.original_text)}</blockquote>
        <p style="margin:0;font-size:13px;"><strong>${t('assistant.import.direction')}</strong> ${t(`assistant.import.dir.${x.direction}`)} · <strong>${t('assistant.import.symbols')}</strong> ${x.symbols.tracked.length ? esc(x.symbols.tracked.join(', ')) : t('common.missing')}${x.symbols.unknown.length ? ` <span class="t-micro">(${t('assistant.import.unknownSymbols', { list: esc(x.symbols.unknown.join(', ')) })})</span>` : ''}</p>
        ${listBlock(t('assistant.import.levels'), x.levels.map(levelText))}
        ${listBlock(t('assistant.import.entry'), x.entry_conditions.map(esc))}
        ${listBlock(t('assistant.import.exit'), x.exit_conditions.map(esc))}
        ${listBlock(t('assistant.import.contradictions'), x.contradictions.map(esc), true)}
        ${listBlock(t('assistant.import.promises'), x.unverifiable_promises.map((w) => t('common.quoted', { text: esc(w) })), true)}
        ${listBlock(t('assistant.import.priceChecks'), x.price_checks.map((c) => t('assistant.import.priceCheck', { level: levelText(c), close: price(c.last_close), date: esc(c.last_close_date), gap: fmt(c.gap_pct, 1) })), true)}
        ${listBlock(t('assistant.import.missing'), x.missing.map(esc))}
        ${listBlock(t('assistant.import.related'), x.related_strategies.map((r) => `${esc(r.name)} <span class="t-micro">${esc([...r.shared_sectors, ...r.mentioned_tickers].join(', '))}</span>`))}
        ${listBlock(t('assistant.import.links'), x.links.map((l) => `<code style="overflow-wrap:anywhere;">${esc(l)}</code>`))}
        <div><strong style="font-size:13px;">${t('assistant.import.biases')}</strong><ul style="margin:4px 0 0;padding-left:18px;font-size:13px;">${x.potential_biases.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>
      </section>`;
    };
    root.innerHTML = `<section style="display:grid;gap:20px;">
      <p class="t-micro" style="margin:0;"><a href="/strategies" data-link>${t('nav.strategies')}</a> › ${t('strategies.subnavAssistant')}</p>
      <h1>${t('assistant.title')}</h1>
      ${strategySubnav('/assistant')}
      <p>${t('assistant.intro')}</p>
      <div style="display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));align-items:start;">
        <nav class="c-card" aria-label="${t('assistant.conversations')}" style="display:grid;gap:8px;">
          <h2 style="margin:0;font-size:16px;">${t('assistant.conversations')}</h2>
          <form id="assistant-new" style="display:flex;gap:6px;flex-wrap:wrap;"><label class="c-field" style="flex:1;min-width:140px;"><span>${t('assistant.newTitle')}</span><input name="title" maxlength="120" placeholder="${t('assistant.newPlaceholder')}"></label><button class="c-btn c-btn--ghost c-btn--sm" type="submit" style="align-self:end;">${t('assistant.newConversation')}</button></form>
          <div id="assistant-import-box"><h3 style="margin:0;font-size:14px;">${t('assistant.import.cta')}</h3>
            <form id="assistant-import" style="display:grid;gap:6px;margin-top:8px;">
              <p class="t-micro" style="margin:0;">${t('assistant.import.hint')}</p>
              <label class="c-field"><span>${t('assistant.import.text')}</span><textarea name="text" rows="5" maxlength="4000" required></textarea></label>
              <label class="c-field"><span>${t('assistant.import.link')} <span class="t-micro">(${t('assistant.import.optional')})</span></span><input name="message_url" type="url" inputmode="url" placeholder="https://discord.com/channels/…"></label>
              <label class="c-field"><span>${t('assistant.import.server')} <span class="t-micro">(${t('assistant.import.optional')})</span></span><input name="server_label" maxlength="120"></label>
              <label class="c-field"><span>${t('assistant.import.author')} <span class="t-micro">(${t('assistant.import.optional')})</span></span><input name="author_label" maxlength="120"></label>
              <label class="c-field"><span>${t('assistant.import.postedAt')} <span class="t-micro">(${t('assistant.import.optional')})</span></span><input name="posted_at" type="date"></label>
              <div><button class="c-btn c-btn--primary c-btn--sm" type="submit">${t('assistant.import.submit')}</button></div>
            </form>
          </div>
          <ul style="list-style:none;margin:0;padding:0;display:grid;gap:4px;">${list.conversations.map((c) => `<li><a href="/assistant" data-conv="${esc(c.id)}" ${c.id === currentId ? 'aria-current="true"' : ''} style="color:var(--text-hi);${c.id === currentId ? 'font-weight:600;' : ''}">${esc(c.title)}</a><br><span class="t-micro">${esc(dateTimeFr(c.updated_at) || c.updated_at)}</span></li>`).join('') || `<li class="t-micro">${t('assistant.noConversation')}</li>`}</ul>
        </nav>
        <section class="c-card" aria-labelledby="assistant-thread-title" style="display:grid;gap:12px;grid-column:span 2;min-width:0;">
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:baseline;justify-content:space-between;">
            <h2 id="assistant-thread-title" style="margin:0;font-size:16px;">${conv ? esc(conv.title) : t('assistant.startHint')}</h2>
            ${conv ? `<span class="t-micro">${t('assistant.export')} <a href="/api/v1/assistant/conversations/${encodeURIComponent(conv.id)}/export" download>Markdown</a> · <a href="/api/v1/assistant/conversations/${encodeURIComponent(conv.id)}/export?format=json" download>JSON</a> · <button type="button" id="assistant-delete" class="c-btn c-btn--ghost c-btn--sm">${t('assistant.delete')}</button></span>` : ''}
          </div>
          ${conv?.origin ? originCard(conv.origin) : ''}
          <ol style="list-style:none;margin:0;padding:0;display:grid;gap:10px;" aria-live="polite">${conv ? conv.messages.map((m) => `<li style="border-left:3px solid ${m.role === 'user' ? 'var(--line-strong)' : 'var(--accent-line)'};padding:4px 10px;">
            <span class="t-micro">${m.role === 'user' ? t('assistant.you') : t('assistant.assistant')} · ${esc(dateTimeFr(m.created_at) || m.created_at)}</span>
            <p style="margin:4px 0 0;white-space:pre-wrap;overflow-wrap:anywhere;">${conv.origin && m.role === 'user' && m.content === conv.origin.original_text ? `<em>${t('assistant.import.seeAbove')}</em>` : esc(m.role === 'assistant' ? assistantSays(m) : m.content)}</p>${m.role === 'assistant' ? structuredCard(m) : ''}
          </li>`).join('') : ''}</ol>
          ${conv ? `<form id="assistant-form" style="display:grid;gap:8px;"><label class="c-field"><span>${t('assistant.yourIdea')}</span><textarea name="text" rows="3" maxlength="2000" required placeholder="${t('assistant.placeholder')}"></textarea></label><div><button class="c-btn c-btn--primary" type="submit">${t('assistant.send')}</button></div></form>` : ''}
          <p class="t-micro" style="margin:0;">${t('assistant.boundary')}</p>
        </section>
      </div>
    </section>`;
    root.querySelectorAll('[data-conv]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); renderAssistant(a.dataset.conv).catch((err) => notify(err.message, 'error')); }));
    document.getElementById('assistant-new').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const out = await api('/api/v1/assistant/conversations', { method: 'POST', body: JSON.stringify({ title: String(new FormData(e.currentTarget).get('title') || '').trim() }) });
        await again(out.conversation.id);
      } catch (err) { notify(err.message, 'error'); }
    });
    document.getElementById('assistant-import').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const field = (name) => String(f.get(name) || '').trim() || null;
      const btn = e.currentTarget.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        const out = await api('/api/v1/assistant/imports/discord', { method: 'POST', body: JSON.stringify({ text: field('text'), message_url: field('message_url'), server_label: field('server_label'), author_label: field('author_label'), posted_at: field('posted_at') }) });
        await again(out.conversation.id);
        notify(t('assistant.import.done'), 'ok');
      } catch (err) { notify(err.message, 'error'); btn.disabled = false; }
    });
    document.getElementById('assistant-delete')?.addEventListener('click', async (e) => {
      if (!window.confirm(t('assistant.confirmDelete', { title: conv.title }))) return;
      const btn = e.currentTarget;
      btn.disabled = true;
      try { await api(`/api/v1/assistant/conversations/${encodeURIComponent(currentId)}`, { method: 'DELETE' }); await again(); notify(t('assistant.deleted'), 'ok'); }
      catch (err) { notify(err.message, 'error'); btn.disabled = false; }
    });
    document.getElementById('assistant-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = String(new FormData(e.currentTarget).get('text') || '').trim();
      if (!text) return;
      const btn = e.currentTarget.querySelector('button[type="submit"]');
      btn.disabled = true;
      try { await api(`/api/v1/assistant/conversations/${encodeURIComponent(currentId)}/messages`, { method: 'POST', body: JSON.stringify({ text }) }); if (view === assistantView) await again(currentId); }
      catch (err) { notify(err.message, 'error'); btn.disabled = false; }
    });
    root.querySelectorAll('[data-action-confirm]').forEach((btn) => btn.addEventListener('click', async () => {
      if (!window.confirm(t('assistant.confirmPrompt', { action: btn.dataset.actionLabel }))) return;
      btn.disabled = true;
      try { const out = await api(`/api/v1/assistant/actions/${encodeURIComponent(btn.dataset.actionConfirm)}/confirm`, { method: 'POST', body: '{}' }); await again(currentId); notify(t(`assistant.status.${out.action.status}`), out.action.status === 'executed' ? 'ok' : 'error'); }
      catch (err) { notify(err.message, 'error'); btn.disabled = false; }
    }));
    root.querySelectorAll('[data-action-reject]').forEach((btn) => btn.addEventListener('click', async () => {
      btn.disabled = true;
      try { await api(`/api/v1/assistant/actions/${encodeURIComponent(btn.dataset.actionReject)}/reject`, { method: 'POST', body: '{}' }); await again(currentId); }
      catch (err) { notify(err.message, 'error'); btn.disabled = false; }
    }));
  }

  /**
   * Alertes de marché : règles propres à la clé connectée, déclenchements sans doublon.
   * Un déclenchement décrit une observation ; aucune cause n'est attribuée.
   */
