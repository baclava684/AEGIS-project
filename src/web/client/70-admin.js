// Fragment du client SPA — Administration (fournisseurs, clés, rôles, files SEC, jobs).
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  // ---------------------------------------------------------------------------
  // Administration
  // ---------------------------------------------------------------------------
  /**
   * Registre fournisseurs et coffre de clés (admin). Le secret saisi n'est conservé dans aucune variable
   * au-delà de la requête : le champ est vidé avant même la réponse et rien n'est relu depuis le serveur.
   */
  /**
   * Sessions de la clé connectée (multi-appareils) : chaque connexion est enregistrée côté serveur, peut être
   * révoquée individuellement ou en bloc (« autres appareils »). Les adresses IP ne sont jamais affichées.
   */
  function mountSessions(target) {
    if (!target) return;
    const load = async () => {
      let data;
      try { data = await api('/api/v1/auth/sessions'); } catch (err) { target.innerHTML = `<p>${esc(err.message)}</p>`; return; }
      const active = data.sessions.filter((x) => x.status === 'active');
      const statusChip = (x) => (x.current ? `<span class="c-chip c-chip--up">${t('sessions.current')}</span>`
        : `<span class="c-chip ${x.status === 'active' ? 'c-chip--fait' : 'c-chip--missing'}">${t(`sessions.status.${x.status}`)}</span>${x.revoked_reason ? `<br><span class="t-micro">${t(`sessions.reason.${x.revoked_reason}`)}</span>` : ''}`);
      target.innerHTML = `<h2 id="sessions-title" style="margin:0 0 6px;font-size:16px;">${t('sessions.title')}</h2>
        <p style="font-size:13px;margin:0 0 8px;">${t('sessions.intro')}</p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-labelledby="sessions-title"><table class="c-table">
          <thead><tr><th>${t('sessions.device')}</th><th>${t('sessions.opened')}</th><th>${t('sessions.lastSeen')}</th><th>${t('sessions.expires')}</th><th>${t('sessions.state')}</th><th><span class="u-sr-only">${t('sessions.actions')}</span></th></tr></thead>
          <tbody>${data.sessions.map((x) => `<tr>
            <td style="font-size:12.5px;overflow-wrap:anywhere;">${x.user_agent ? esc(x.user_agent) : t('common.missing')}</td>
            <td>${esc(dateTimeFr(x.created_at) || x.created_at)}</td>
            <td>${x.last_seen_at ? esc(dateTimeFr(x.last_seen_at) || x.last_seen_at) : t('common.missing')}</td>
            <td>${esc(dateTimeFr(x.expires_at) || x.expires_at)}</td>
            <td>${statusChip(x)}</td>
            <td>${x.status === 'active' && !x.current ? `<button type="button" class="c-btn c-btn--ghost c-btn--sm" data-session-revoke="${esc(x.id)}">${t('sessions.revoke')}</button>` : ''}</td>
          </tr>`).join('') || `<tr><td colspan="6">${t('sessions.none')}</td></tr>`}</tbody></table></div>
        ${active.length > 1 ? `<p style="margin:10px 0 0;"><button type="button" class="c-btn c-btn--sm" id="sessions-revoke-others">${t('sessions.revokeOthers', { n: active.length - (data.current_session_id ? 1 : 0) })}</button></p>` : ''}`;
      target.querySelectorAll('[data-session-revoke]').forEach((btn) => btn.addEventListener('click', async () => {
        btn.disabled = true;
        try { await api(`/api/v1/auth/sessions/${encodeURIComponent(btn.dataset.sessionRevoke)}/revoke`, { method: 'POST', body: '{}' }); notify(t('sessions.revoked'), 'ok'); await load(); }
        catch (err) { notify(err.message, 'error'); btn.disabled = false; }
      }));
      document.getElementById('sessions-revoke-others')?.addEventListener('click', async (e) => {
        if (!window.confirm(t('sessions.confirmOthers'))) return;
        e.currentTarget.disabled = true;
        try { const out = await api('/api/v1/auth/sessions/revoke-others', { method: 'POST', body: '{}' }); notify(t('sessions.revokedN', { n: out.revoked }), 'ok'); await load(); }
        catch (err) { notify(err.message, 'error'); }
      });
    };
    load().catch((err) => notify(err.message, 'error'));
  }

  function mountProviders(target) {
    const stateChip = (state) => {
      const kind = state === 'verified' ? 'c-chip--up'
        : ['test_failed', 'credential_unreadable', 'missing_credential'].includes(state) ? 'c-chip--warn'
          : state === 'disabled' ? 'c-chip--down' : 'c-chip--missing';
      return `<span class="c-chip ${kind}">${t(`providers.state.${state}`)}</span>`;
    };
    const render = (data) => {
      const storage = data.storage || {};
      const banner = storage.secrets_key === 'ok'
        ? `<p class="t-micro">${t('providers.storageOk', { v: esc(storage.key_version) })}</p>`
        : `<p class="t-micro" role="note"><span class="c-chip c-chip--warn">${storage.secrets_key === 'invalid' ? t('providers.storageInvalid') : t('providers.storageMissing')}</span></p>`;
      const usage = data.usage || {};
      const usageLine = (id) => {
        const q = usage[id];
        if (!q) return '';
        const parts = [];
        if (q.minute_limit) parts.push(`${q.minute_used}/${q.minute_limit} min`);
        if (q.hour_limit) parts.push(`${q.hour_used ?? 0}/${q.hour_limit} h`);
        if (q.day_limit) parts.push(`${q.day_used}/${q.day_limit} d`);
        return parts.length ? `<dt class="t-micro">${t('providers.usageLabel')}</dt><dd style="margin:0;">${esc(parts.join(' · '))}</dd>` : '';
      };
      const keyed = data.providers.filter((p) => p.credential_storable);
      target.innerHTML = `
        <h2 id="providers-title">${t('providers.title')}</h2>
        <p>${t('providers.intro')}</p>
        ${banner}
        <ul class="c-provider-grid" aria-label="${t('providers.title')}" style="list-style:none;margin:0;padding:0;display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));">
          ${data.providers.map((p) => {
            const cred = p.credential || {};
            const last = cred.last_test;
            const links = [externalLink(p.docs_url, t('providers.docs')), externalLink(p.signup_url, t('providers.signup'))].filter(Boolean).join(' · ');
            return `<li class="c-card" data-provider-card="${esc(p.id)}" style="display:grid;gap:10px;align-content:start;min-width:0;">
              <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;flex-wrap:wrap;">
                <h3 style="margin:0;font-size:15px;">${esc(p.name)}</h3>
                ${stateChip(p.connection_state)}
              </div>
              <dl style="display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:0;font-size:13px;">
                <dt class="t-micro">${t('providers.colAccess')}</dt><dd style="margin:0;">${t(`providers.auth.${p.auth_type}`)} · ${storedLabel(p.pricing)}</dd>
                <dt class="t-micro">${t('providers.colIntegration')}</dt><dd style="margin:0;">${p.integration_status === 'integrated' ? t('providers.integrated') : t('providers.registryOnly')}</dd>
                <dt class="t-micro">${t('providers.colCredential')}</dt><dd style="margin:0;">${t(`providers.origin.${cred.origin || 'none'}`)}${cred.fingerprint ? ` · <code class="t-mono">${esc(cred.fingerprint)}</code>` : ''}</dd>
                <dt class="t-micro">${t('providers.colTest')}</dt><dd style="margin:0;">${last ? `${esc(dateTimeFr(last.at) || last.at)} — ${esc(storedSentence(last.message || last.status))}` : t('providers.never')}</dd>
                ${usageLine(p.id)}
              </dl>
              ${links ? `<p class="t-micro" style="margin:0;">${links}</p>` : ''}
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="c-btn c-btn--ghost c-btn--sm" data-provider-toggle="${esc(p.id)}" data-enabled="${p.enabled ? '1' : '0'}" aria-label="${p.enabled ? t('providers.disable') : t('providers.enable')} — ${esc(p.name)}">${p.enabled ? t('providers.disable') : t('providers.enable')}</button>
                ${p.test_supported ? `<button type="button" class="c-btn c-btn--ghost c-btn--sm" data-provider-test="${esc(p.id)}" aria-label="${t('providers.test')} — ${esc(p.name)}" ${p.enabled ? '' : 'disabled'}>${t('providers.test')}</button>` : ''}
                ${cred.origin === 'stored' ? `<button type="button" class="c-btn c-btn--ghost c-btn--sm" data-provider-revoke="${esc(p.id)}" aria-label="${t('providers.revoke')} — ${esc(p.name)}">${t('providers.revoke')}</button>` : ''}
              </div>
            </li>`;
          }).join('')}
        </ul>
        <form id="provider-key-form" style="display:grid;gap:10px;max-width:520px;margin-top:12px;" novalidate>
          <h3 style="margin:0;font-size:15px;">${t('providers.formTitle')}</h3>
          ${choiceGroup({ name: 'provider', id: 'provider-key-id', label: t('providers.formProvider'), disabled: storage.secrets_key !== 'ok', options: keyed.map((p) => ({ value: p.id, label: esc(p.name) })) })}
          <div class="c-field"><label for="provider-key-secret">${t('providers.formSecret')}</label>
            <input id="provider-key-secret" name="secret" type="password" autocomplete="off" spellcheck="false" minlength="8" maxlength="512" required ${storage.secrets_key === 'ok' ? '' : 'disabled'}></div>
          <p class="t-micro" style="margin:0;">${t('providers.formNote')}</p>
          <div><button type="submit" class="c-btn c-btn--primary c-btn--sm" ${storage.secrets_key === 'ok' ? '' : 'disabled'}>${t('providers.formSubmit')}</button></div>
        </form>
        <p id="providers-status" role="status" aria-live="polite"></p>
        <div style="border-top:1px solid var(--line-base);padding-top:12px;margin-top:8px;display:grid;gap:8px;">
          <h3 style="margin:0;font-size:15px;">${t('providers.backfillTitle')}</h3>
          <p class="t-micro" style="margin:0;">${t('providers.backfillHint')}</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="btn-backfill-dry">${t('providers.backfillDryRun')}</button>
            <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="btn-backfill-inc">${t('providers.backfillIncremental')}</button>
            <button type="button" class="c-btn c-btn--primary c-btn--sm" id="btn-backfill-run">${t('providers.backfillRun')}</button>
          </div>
          <p id="backfill-status" class="t-micro" role="status" aria-live="polite" style="margin:0;"></p>
        </div>`;
      const runBackfillBtn = (dryRun, incremental = false) => async () => {
        const bfSt = target.querySelector('#backfill-status');
        if (bfSt) bfSt.textContent = '…';
        try {
          const out = await api('/api/v1/admin/backfill', { method: 'POST', body: JSON.stringify({ dry_run: dryRun, incremental }) });
          const msg = t('providers.backfillStatus', { status: t(`providers.backfillState.${out.status}`), written: fmt(out.totals?.written ?? 0, 0), errors: fmt(out.totals?.errors ?? 0, 0) });
          if (!dryRun) await load(); // before the result is written: the section is drawn again
          const line = target.querySelector('#backfill-status'); if (line) line.textContent = out.message ? `${msg} ${storedSentence(out.message)}` : msg;
          notify(msg, out.status === 'error' ? 'error' : out.status === 'live_disabled' ? 'info' : 'ok');
        } catch (err) {
          if (bfSt) bfSt.textContent = err.message;
          notify(err.message, 'error');
        }
      };
      target.querySelector('#btn-backfill-dry')?.addEventListener('click', runBackfillBtn(true));
      target.querySelector('#btn-backfill-inc')?.addEventListener('click', runBackfillBtn(false, true));
      target.querySelector('#btn-backfill-run')?.addEventListener('click', runBackfillBtn(false, false));
      const nameOf = (id) => data.providers.find((p) => p.id === id)?.name || id;
      const status = target.querySelector('#providers-status');
      target.querySelectorAll('[data-provider-toggle]').forEach((btn) => btn.addEventListener('click', async () => {
        const id = btn.dataset.providerToggle;
        const enable = btn.dataset.enabled !== '1';
        if (!enable && !window.confirm(t('providers.confirmDisable', { name: nameOf(id) }))) return;
        btn.disabled = true;
        try { await api(`/api/v1/admin/providers/${encodeURIComponent(id)}/enabled`, { method: 'POST', body: JSON.stringify({ enabled: enable }) }); await load(); }
        catch (err) { notify(err.message, 'error'); btn.disabled = false; }
      }));
      target.querySelectorAll('[data-provider-test]').forEach((btn) => btn.addEventListener('click', async () => {
        const id = btn.dataset.providerTest;
        btn.disabled = true;
        try {
          const out = await api(`/api/v1/admin/providers/${encodeURIComponent(id)}/test`, { method: 'POST', body: '{}' });
          await load();
          const msg = t('providers.testResult', { name: nameOf(id), message: storedSentence(out.result.message) });
          const st = target.querySelector('#providers-status');
          if (st) st.textContent = msg;
          notify(msg, out.result.status === 'ok' ? 'ok' : 'error');
        } catch (err) { notify(err.message, 'error'); btn.disabled = false; }
      }));
      target.querySelectorAll('[data-provider-revoke]').forEach((btn) => btn.addEventListener('click', async () => {
        const id = btn.dataset.providerRevoke;
        if (!window.confirm(t('providers.confirmRevoke', { name: nameOf(id) }))) return;
        btn.disabled = true;
        try { await api(`/api/v1/admin/providers/${encodeURIComponent(id)}/credential/revoke`, { method: 'POST', body: '{}' }); await load(); notify(t('providers.revoked', { name: nameOf(id) }), 'ok'); }
        catch (err) { notify(err.message, 'error'); btn.disabled = false; }
      }));
      target.querySelector('#provider-key-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const input = target.querySelector('#provider-key-secret');
        const id = choiceValue(target.querySelector('#provider-key-form'), 'provider');
        const body = JSON.stringify({ secret: input.value });
        input.value = '';
        try {
          const out = await api(`/api/v1/admin/providers/${encodeURIComponent(id)}/credential`, { method: 'POST', body });
          await load();
          notify(t('providers.saved', { name: nameOf(id), fp: out.provider.credential.fingerprint }), 'ok');
        } catch (err) { notify(err.message, 'error'); status.textContent = err.message; }
      });
    };
    const load = async () => {
      target.setAttribute('aria-busy', 'true');
      try {
        const data = await api('/api/v1/admin/providers');
        const form = target.querySelector('#provider-key-form'); const typed = form && { provider: choiceValue(form, 'provider'), secret: target.querySelector('#provider-key-secret').value }; // as it is now: it may have been saved, or typed, during the reading
        render(data);
        // The provider chosen and the key being typed stay: another card was tested, and the key was then saved under the first provider of the list.
        const chosen = typed?.provider && target.querySelector(`#provider-key-form input[name="provider"][value="${CSS.escape(typed.provider)}"]`);
        if (chosen) { chosen.checked = true; target.querySelector('#provider-key-secret').value = typed.secret; }
      }
      catch (err) { target.innerHTML = `<h2 id="providers-title">${t('providers.title')}</h2><p role="alert">${esc(err.message)}</p>`; }
      finally { target.removeAttribute('aria-busy'); }
    };
    target.innerHTML = `<h2 id="providers-title">${t('providers.title')}</h2><p role="status">${t('providers.loading')}</p>`;
    return load();
  }

  /** Diagnostic admin : lecture seule, compteurs limités à la fenêtre de stockage. */
  function mountSecDiagnostics(target) {
    const labels = {
      discovered: t('secDiag.status.discovered'),
      fetch_failed: t('secDiag.status.fetch_failed'),
      parse_failed: t('secDiag.status.parse_failed'),
      no_usable_rows: t('secDiag.status.no_usable_rows'),
      parsed: t('secDiag.status.parsed'),
    };
    target.innerHTML = `<h2 id="sec-diagnostics-title">${t('secDiag.title')}</h2>
      <p>${t('secDiag.intro')}</p>
      <form id="sec-diagnostics-form" style="display:flex;gap:12px;flex-wrap:wrap;align-items:end;">
        <label class="c-field">${t('secDiag.ticker')} <input name="ticker" maxlength="24" pattern="[A-Za-z0-9.^_-]{1,24}" placeholder="AAPL"></label>
        ${choiceGroup({ name: 'status', id: 'sec-diagnostics-state', label: t('secDiag.state'), selected: '', options: [{ value: '', label: t('secDiag.allStates') }, ...Object.entries(labels).map(([value, label]) => ({ value, label }))] })}
        <label class="c-field">${t('secDiag.accession')} <input name="accession_number" pattern="[0-9]{10}-[0-9]{2}-[0-9]{6}" placeholder="0000000000-00-000000"></label>
        <label class="c-field">${t('secDiag.from')} <input type="date" name="from_date"></label>
        <label class="c-field">${t('secDiag.to')} <input type="date" name="to_date"></label>
        <button class="c-btn" type="submit">${t('secDiag.filter')}</button>
        <button class="c-btn c-btn--ghost" type="button" id="sec-diagnostics-reset">${t('secDiag.reset')}</button>
      </form>
      <p>${t('secDiag.windowNote')}</p>
      <p id="sec-diagnostics-status" tabindex="-1" role="status" aria-live="polite"></p>
      <p id="sec-diagnostics-error" role="alert"></p>
      <div id="sec-diagnostics-results" style="min-width:0;"></div>`;
    const form = target.querySelector('form');
    const status = target.querySelector('#sec-diagnostics-status');
    const error = target.querySelector('#sec-diagnostics-error');
    const results = target.querySelector('#sec-diagnostics-results');
    let windows = [null], offset = 0, generation = 0;
    const load = async (focusStatus = false) => {
      const current = ++generation;
      const params = new URLSearchParams({ limit:'25', offset:String(offset) });
      for (const [key,value] of new FormData(form)) if (String(value).trim()) params.set(key,key==='ticker'?String(value).trim().toUpperCase():String(value).trim());
      if (windows.at(-1)!==null) params.set('before_id',String(windows.at(-1)));
      target.setAttribute('aria-busy','true');
      target.querySelectorAll('button,input').forEach((el)=>{el.disabled=true;});
      status.textContent=t('secDiag.loading'); error.textContent=''; results.innerHTML='';
      try {
        const report=await api(`/api/v1/admin/insider/observations?${params}`);
        if (current!==generation || !target.isConnected) return;
        const pg=report.pagination, cv=report.coverage;
        status.textContent=t('secDiag.windowStatus', { window: windows.length, scanned: cv.scanned, matched: pg.total_in_window, filings: report.summary.distinct_filings, page: Math.floor(offset/25)+1 });
        results.innerHTML=`<p>${cv.history_truncated?t('secDiag.truncated'):t('secDiag.end')}</p>
          <ul>${Object.entries(report.summary.counts_by_status).map(([key,count])=>`<li>${esc(labels[key]||key)}${t('common.colon')}${esc(count)}</li>`).join('')}</ul>
          <p>${t('secDiag.note')}</p>
          <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('secDiag.tableAria')}"><table class="c-table">
            <caption>${t('secDiag.caption')}</caption>
            <thead><tr><th scope="col">${t('secDiag.colFiling')}</th><th scope="col">${t('secDiag.colState')}</th><th scope="col">${t('secDiag.colFilingDate')}</th><th scope="col">${t('secDiag.colAccepted')}</th><th scope="col">${t('secDiag.colObserved')}</th><th scope="col">${t('secDiag.colRetrieved')}</th><th scope="col">${t('secDiag.colRows')}</th></tr></thead>
            <tbody>${report.data.map((row)=>`<tr><td>${esc(row.accession_number)}<br>${esc(row.ticker)} · ${esc(row.form_type)}<br>CIK ${esc(row.cik)}</td><td>${esc(labels[row.status]||row.status)}<br>${esc(row.error_code||'')}</td><td>${dateFr(row.filing_date)||t('common.missing')}</td><td>${dateTimeFr(row.accepted_at)||t('common.missing')}</td><td>${esc(row.observed_at)}</td><td>${dateTimeFr(row.retrieved_at)||t('common.missing')}</td><td>${row.row_count===null?t('common.missing'):esc(row.row_count)}</td></tr>`).join('')||`<tr><td colspan="7">${t('secDiag.empty')}</td></tr>`}</tbody></table></div>
          <p>${t('secDiag.timeNote')}</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="c-btn" data-sec-nav="previous" ${offset===0?'disabled':''}>${t('secDiag.prev')}</button>
            <button type="button" class="c-btn" data-sec-nav="next" ${pg.has_more_in_window?'':'disabled'}>${t('secDiag.next')}</button>
            <button type="button" class="c-btn" data-sec-nav="newer" ${windows.length>1?'':'disabled'}>${t('secDiag.newer')}</button>
            <button type="button" class="c-btn" data-sec-nav="older" ${cv.history_truncated?'':'disabled'}>${t('secDiag.older')}</button>
          </div>`;
        results.querySelectorAll('[data-sec-nav]').forEach((button)=>button.addEventListener('click',()=>{
          if(button.dataset.secNav==='previous')offset=Math.max(0,offset-25);
          if(button.dataset.secNav==='next')offset+=25;
          if(button.dataset.secNav==='older'){windows.push(cv.next_before_id);offset=0;}
          if(button.dataset.secNav==='newer'){windows.pop();offset=0;}
          load(true);
        }));
      } catch (err) {
        if (current!==generation || !target.isConnected) return;
        status.textContent=t('secDiag.unavailable');
        error.textContent=err.message;
      } finally {
        if (current===generation && target.isConnected) {
          target.removeAttribute('aria-busy');
          form.querySelectorAll('button,input').forEach((el)=>{el.disabled=false;});
          if (focusStatus) status.focus({ preventScroll:true });
        }
      }
    };
    form.addEventListener('submit',(event)=>{event.preventDefault();windows=[null];offset=0;load(true);});
    target.querySelector('#sec-diagnostics-reset').addEventListener('click',()=>{form.reset();windows=[null];offset=0;load(true);});
    load();
  }

  function mountSecQueue(target) {
    target.innerHTML=`<h2 id="sec-queue-title">${t('secQueue.title')}</h2>
      <p>${t('secQueue.intro')}</p>
      <form id="sec-queue-filters" style="display:flex;gap:12px;flex-wrap:wrap;align-items:end;">
        <label class="c-field">${t('secQueue.ticker')} <input id="sec-queue-ticker" maxlength="24" pattern="[A-Za-z0-9.^_-]{1,24}"></label>
        ${choiceGroup({ name: 'state', id: 'sec-queue-state', label: t('secQueue.state'), selected: 'needs_review', options: [{ value: 'needs_review', label: t('secQueue.needsReview') }, { value: 'pending', label: t('secQueue.pending') }, { value: '', label: t('secQueue.allStates') }] })}
        <button type="submit" class="c-btn">${t('secQueue.refresh')}</button>
      </form>
      <p>${t('secQueue.windowNote')}</p>
      <p id="sec-queue-status" role="status" tabindex="-1"></p><p id="sec-queue-message" role="status"></p><p id="sec-queue-error" role="alert"></p>
      <div id="sec-queue-results" style="min-width:0;"></div><div id="sec-queue-confirm"></div>`;
    const form=target.querySelector('#sec-queue-filters'),status=target.querySelector('#sec-queue-status');
    const message=target.querySelector('#sec-queue-message'),error=target.querySelector('#sec-queue-error');
    const results=target.querySelector('#sec-queue-results'),confirmation=target.querySelector('#sec-queue-confirm');
    let windows=[null],offset=0,generation=0;
    const load=async(focus=false)=>{
      const current=++generation;
      const params=new URLSearchParams({limit:'25',offset:String(offset)});
      const ticker=target.querySelector('#sec-queue-ticker').value.trim().toUpperCase(),state=choiceValue(form,'state');
      if(ticker)params.set('ticker',ticker);if(state)params.set('state',state);
      if(windows.at(-1)!==null)params.set('before_id',String(windows.at(-1)));
      target.setAttribute('aria-busy','true');form.querySelectorAll('input,button').forEach((el)=>{el.disabled=true;});
      results.innerHTML='';confirmation.innerHTML='';error.textContent='';status.textContent=t('secQueue.loading');
      try {
        const report=await api(`/api/v1/admin/insider/queue?${params}`);
        if(current!==generation||!target.isConnected)return;
        status.textContent=t('secQueue.windowStatus', { window: windows.length, scanned: report.coverage.scanned, matched: report.pagination.total_in_window, page: Math.floor(offset/25)+1 });
        results.innerHTML=`<p>${report.coverage.history_truncated?t('secQueue.truncated'):t('secQueue.end')}</p>
          <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('secQueue.tableAria')}"><table class="c-table"><caption>${t('secQueue.caption')}</caption>
          <thead><tr><th scope="col">${t('secQueue.colFiling')}</th><th scope="col">${t('secQueue.colState')}</th><th scope="col">${t('secQueue.colAttempts')}</th><th scope="col">${t('secQueue.colLastAttempt')}</th><th scope="col">${t('secQueue.colAction')}</th></tr></thead>
          <tbody>${report.data.map((row,index)=>`<tr><td>${esc(row.accession_number)}<br>${esc(row.ticker)} · CIK ${esc(row.cik)}</td><td>${row.state==='needs_review'?t('secQueue.needsReview'):t('secQueue.pending')}<br>${row.in_watchlist?t('secQueue.inWatchlist'):t('secQueue.outWatchlist')}</td><td>${esc(row.attempt_count)} / ${esc(row.failure_count)}</td><td>${dateTimeFr(row.last_attempt_at)||t('common.missing')}<br>${esc(row.last_error_code||'')}</td><td>${row.state==='needs_review'&&row.in_watchlist?`<button type="button" class="c-btn" data-sec-review="${index}">${t('secQueue.review', { accession: esc(row.accession_number) })}</button>`:t('secQueue.noAction')}</td></tr>`).join('')||`<tr><td colspan="5">${t('secQueue.empty')}</td></tr>`}</tbody></table></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">${[['previous',t('secQueue.navPrev'),offset>0],['next',t('secQueue.navNext'),report.pagination.has_more_in_window],['newer',t('secQueue.navNewer'),windows.length>1],['older',t('secQueue.navOlder'),report.coverage.history_truncated]].map(([key,label,enabled])=>`<button type="button" class="c-btn" data-sec-queue-nav="${key}" ${enabled?'':'disabled'}>${label}</button>`).join('')}</div>`;
        results.querySelectorAll('[data-sec-queue-nav]').forEach((button)=>button.addEventListener('click',()=>{
          if(button.dataset.secQueueNav==='previous')offset=Math.max(0,offset-25);
          if(button.dataset.secQueueNav==='next')offset+=25;
          if(button.dataset.secQueueNav==='older'){windows.push(report.coverage.next_before_id);offset=0;}
          if(button.dataset.secQueueNav==='newer'){windows.pop();offset=0;}
          load(true);
        }));
        results.querySelectorAll('[data-sec-review]').forEach((button)=>button.addEventListener('click',()=>{
          const row=report.data[Number(button.dataset.secReview)];
          confirmation.innerHTML=`<form id="sec-queue-review-form" class="c-card"><h3>${t('secQueue.reviewTitle', { accession: esc(row.accession_number) })}</h3>
            <p>${t('secQueue.reviewIntro')}</p>
            ${choiceGroup({ name: 'reason', id: 'sec-queue-reason', label: t('secQueue.reason'), selected: null, required: true, options: [{ value: 'source_recovered', label: t('secQueue.reasonSource') }, { value: 'parser_updated', label: t('secQueue.reasonParser') }, { value: 'manual_review_completed', label: t('secQueue.reasonManual') }] })}
            <label style="display:flex;gap:8px;align-items:center;"><input id="sec-queue-consent" type="checkbox" required> ${t('secQueue.consent')}</label>
            <div style="display:flex;gap:8px;flex-wrap:wrap;"><button type="submit" class="c-btn">${t('secQueue.confirm')}</button><button type="button" id="sec-queue-cancel" class="c-btn c-btn--ghost">${t('secQueue.cancel')}</button></div></form>`;
          const reviewForm=confirmation.querySelector('form');
          confirmation.querySelector('#sec-queue-reason input')?.focus();
          confirmation.querySelector('#sec-queue-cancel').addEventListener('click',()=>{confirmation.innerHTML='';button.focus();});
          reviewForm.addEventListener('submit',async(event)=>{
            event.preventDefault();
            const reason=choiceValue(reviewForm,'reason'),confirm=confirmation.querySelector('#sec-queue-consent').checked;
            if(!confirm||!reason)return;
            target.querySelectorAll('input,button').forEach((el)=>{el.disabled=true;});
            message.textContent='';error.textContent='';
            try {
              await api('/api/v1/admin/insider/queue/retry',{method:'POST',body:JSON.stringify({cik:row.cik,accession_number:row.accession_number,expected_last_attempt_id:row.last_attempt_id,expected_failure_count:row.failure_count,reason,confirm:true})});
              if(!target.isConnected)return;
              await load(true);message.textContent=t('secQueue.requeued');
            } catch(err) {
              if(!target.isConnected)return;
              await load(true);error.textContent=t('secQueue.requeueFailed', { message: err.message });
            }
          });
        }));
      } catch(err) {if(current===generation&&target.isConnected){status.textContent=t('secQueue.unavailable');error.textContent=err.message;}}
      finally {if(current===generation&&target.isConnected){target.removeAttribute('aria-busy');form.querySelectorAll('input,button').forEach((el)=>{el.disabled=false;});if(focus)status.focus({preventScroll:true});}}
    };
    form.addEventListener('submit',(event)=>{event.preventDefault();windows=[null];offset=0;message.textContent='';load(true);});
    load();
  }

  /** Without an answer, the session may still be open: on a shared computer, it must be said. */
  async function signOut() {
    try { await api('/api/v1/auth/logout', { method: 'POST' }); } catch (err) { notify(`${t('admin.stillSignedIn')} ${err.message}`, 'error'); return; }
    issuedKeys = [];
    notify(t('admin.loggedOut'), 'ok');
    await refreshSessionBadge();
    await navigate(window.location.pathname, false); // the page on the screen may show what only the session could read
  }

  /** Details of an entry of the audit trail: "role : viewer · scopes : read:data, read:vault" instead of code. */
  const auditDetails = (json) => {
    const say = (v) => (v === null ? t('common.dash') : typeof v === 'boolean' ? t(v ? 'cc.yes' : 'cc.no') : Array.isArray(v) ? v.map(say).join(', ') : typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${k} ${say(x)}`).join(', ') : String(v));
    const details = parseJson(json, null); return details && typeof details === 'object' ? esc(Object.entries(details).map(([k, v]) => `${k}${t('common.colon')}${say(v)}`).join(' · ')) || t('common.dash') : esc(json);
  };

  /**
   * The keys just made: each is shown once by the server, so it stays on the page, whatever is redrawn and whatever other key is made, until the person says
   * that it is copied. In memory only, for the session that made it.
   */
  let issuedKeys = [];
  function showIssuedKeys(me) {
    const host = document.getElementById('adm-issued-key'); if (!host) return;
    issuedKeys = issuedKeys.filter((k) => k.owner === me.principal.id);
    host.innerHTML = issuedKeys.map((k) => `<section class="c-card" style="border-color:var(--accent-line);" aria-label="${esc(k.title)}" tabindex="-1">
        <h2>${esc(k.title)} — ${t('admin.keyShownOnce')}</h2>
        <code class="t-mono" style="word-break:break-all;color:var(--accent);">${esc(k.key)}</code>
        <p style="font-size:12.5px;">${t('admin.keySecureNote')}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;"><button type="button" class="c-btn c-btn--primary c-btn--sm" data-key-copy>${t('admin.keyCopy')}</button><button type="button" class="c-btn c-btn--ghost c-btn--sm" data-key-done>${t('admin.keyDone')}</button></div>
      </section>`).join('');
    host.querySelectorAll('section').forEach((card, i) => {
      const issued = issuedKeys[i];
      card.querySelector('[data-key-copy]').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(issued.key); notify(t('admin.keyCopied'), 'ok'); } catch { getSelection()?.selectAllChildren(card.querySelector('code')); notify(t('admin.keyCopyByHand')); }
      });
      card.querySelector('[data-key-done]').addEventListener('click', () => { issuedKeys = issuedKeys.filter((k) => k !== issued); showIssuedKeys(me); });
    });
  }
  /** Whoever has gone elsewhere is brought back to it: it is shown only once. */
  async function presentIssuedKey(owner, title, key) {
    issuedKeys = [{ owner, title, key }, ...issuedKeys];
    await (window.location.pathname === '/admin' ? renderAdmin() : navigate('/admin'));
    const card = document.querySelector('#adm-issued-key section'); card?.scrollIntoView({ block: 'center' }); card?.focus({ preventScroll: true });
  }

  async function renderAdmin() {
    const again = drawAgain(renderAdmin);
    const me = await api('/api/v1/auth/me');
    if (!me.authenticated) {
      root.innerHTML = `
        <section class="c-login">
          <div class="c-login__card c-card" id="login-card">
            <div class="c-login__logo" aria-hidden="true">
              ${BRAND_MARK}
            </div>
            <h1 class="c-login__title">${t('admin.loginTitle')}</h1>
            <p class="t-micro" style="margin:0;">${t('admin.loginHint')}</p>
            <form class="c-login__form" id="admin-login-form" novalidate>
              <div class="c-field">
                <label for="adm-key">${t('admin.apiKey')}</label>
                <input id="adm-key" type="password" autocomplete="current-password" required placeholder="${t('admin.apiKeyPlaceholder')}">
              </div>
              <button type="submit" class="c-btn c-btn--primary" id="login-submit">
                <span class="c-btn__spinner" aria-hidden="true"></span>
                <span id="login-submit-label">${t('admin.login')}</span>
              </button>
            </form>
            <div class="c-login__success" id="login-success" hidden>
              <svg class="c-login__check" viewBox="0 0 64 64" aria-hidden="true">
                <circle cx="32" cy="32" r="24" fill="none" stroke="var(--accent)" stroke-width="3"/>
                <path d="M21 33l8 8 16-16" fill="none" stroke="var(--accent)" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
              <p class="t-micro" style="margin:0;">${t('admin.sessionOpened')} ${t('common.loadingTerminal')}</p>
            </div>
            <p class="t-micro" style="margin:0;">${t('admin.defaultKeyHint')}</p>
          </div>
        </section>`;
      const loginForm = document.getElementById('admin-login-form');
      loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const card = document.getElementById('login-card');
        const button = document.getElementById('login-submit');
        const label = document.getElementById('login-submit-label');
        const keyField = document.getElementById('adm-key');
        if (!keyField.value.trim()) {
          card.classList.remove('is-error');
          card.classList.add('is-error');
          setTimeout(() => card.classList.remove('is-error'), 600);
          keyField.focus();
          notify(t('admin.apiKeyRequired'), 'error');
          return;
        }
        button.classList.add('is-loading');
        card.classList.add('is-connecting');
        if (label) label.textContent = t('admin.connecting');
        try {
          await api('/api/v1/auth/login', { method: 'POST', body: JSON.stringify({ api_key: keyField.value.trim() }) });
          button.classList.remove('is-loading');
          card.classList.remove('is-connecting');
          loginForm.hidden = true;
          const success = document.getElementById('login-success');
          if (success) success.hidden = false;
          notify(t('admin.sessionOpened'), 'ok');
          await refreshSessionBadge();
          setTimeout(() => { again().catch(() => {}); }, 700);
        } catch (err) {
          button.classList.remove('is-loading');
          card.classList.remove('is-connecting');
          if (label) label.textContent = t('admin.login');
          card.classList.remove('is-error');
          void card.offsetWidth;
          card.classList.add('is-error');
          setTimeout(() => card.classList.remove('is-error'), 600);
          notify(err.message, 'error');
        }
      });
      return;
    }

    // Session sans administration (lecteur, analyste, chercheur) : page de session, pas d'appels admin voués au 403.
    const myScopes = me.principal.scopes || [];
    if (!myScopes.includes('admin:jobs')) {
      const canResearch = myScopes.includes('research:run');
      root.innerHTML = `
        <div style="display:grid;gap:24px;">
          ${pageHeader(`${t('common.session')}${t('common.colon')}${esc(me.principal.name)} · ${esc(me.principal.id)}`, t('admin.sessionTitle'), `<button type="button" class="c-btn c-btn--ghost c-btn--sm" id="adm-logout">${t('admin.logout')}</button>`)}
          <section class="c-card">
            <div class="c-card__label">${t('admin.role')}</div>
            <p><span class="c-chip c-chip--fait">${esc(t(`role.${me.principal.role || 'custom'}`))}</span></p>
            <p style="font-size:13px;">${t('admin.sessionScopes')} ${myScopes.map((sc) => `<code>${esc(sc)}</code>`).join(', ') || t('common.dash')}</p>
            <p>${t('admin.sessionNoAdmin')}</p>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              ${canResearch ? `<a href="/recherche" data-link class="c-btn c-btn--primary c-btn--sm">${t('admin.openResearch')}</a>` : ''}
              <a href="/" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.dashboard')}</a>
            </div>
          </section>
          <section id="sessions" class="c-card" aria-labelledby="sessions-title"></section>
        </div>`;
      mountSessions(document.getElementById('sessions'));
      document.getElementById('adm-logout').addEventListener('click', signOut);
      return;
    }

    const [requests, keys, audit, jobs, permissions] = await Promise.all([
      api('/api/v1/admin/access-requests?status=pending'),
      api('/api/v1/admin/api-keys'),
      api('/api/v1/admin/audit?limit=20'),
      api('/api/v1/admin/jobs'),
      api('/api/v1/admin/permissions'),
    ]);
    const roleIds = permissions.roles.map((r) => r.id);
    const roleLabel = (id) => (roleIds.includes(id) ? t(`role.${id}`) : t('role.custom'));
    const canManageAdmins = (me.principal.scopes || []).includes('admin:owner');
    const grantableRoles = roleIds.filter((r) => canManageAdmins || !['admin', 'owner'].includes(r));

    root.innerHTML = `
      <div style="display:grid;gap:24px;">
        ${pageHeader(`${t('common.session')}${t('common.colon')}${esc(me.principal.name)} · ${esc(me.principal.id)}`, t('admin.title'), `<button type="button" class="c-btn c-btn--ghost c-btn--sm" id="adm-logout">${t('admin.logout')}</button>`)}
        <div id="adm-issued-key"></div>

        <section class="c-card">
          <div class="c-card__label">${t('admin.pendingAccess', { n: requests.pagination.total })}</div>
          ${requests.requests.map((r) => `
            <div style="display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap;padding:10px;background:var(--bg-void);border:1px solid var(--line-subtle);border-radius:6px;">
              <div style="font-size:13px;">
                <strong>${esc(r.prenom)} ${esc(r.nom)}</strong> · <span class="t-mono">${esc(r.email)}</span>${r.telephone ? ` · <span class="t-mono">${esc(r.telephone)}</span>` : ''} · ${accessProfile(r.profil)}
                <br><span class="t-micro">${esc(r.reference)} · ${esc(dateTimeFr(r.created) || r.created)}</span>
                <br><span style="color:var(--text-mid);">${esc(r.objectif)}</span>
              </div>
              <div style="display:flex;gap:8px;">
                <button type="button" class="c-btn c-btn--primary c-btn--sm" data-approve="${esc(r.reference)}">${t('admin.approve')}</button>
                <button type="button" class="c-btn c-btn--ghost c-btn--sm" data-reject="${esc(r.reference)}" data-name="${esc(`${r.prenom} ${r.nom}`)}">${t('admin.reject')}</button>
              </div>
            </div>`).join('') || `<p style="font-size:13px;">${t('admin.noPending')}</p>`}
        </section>

        <section style="display:grid;gap:20px;grid-template-columns:minmax(0,1fr);">
          <div class="c-card">
            <div class="c-card__label">${t('admin.apiKeys')}</div>
            <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
              <table class="c-table">
                <thead><tr><th>${t('admin.keyName')}</th><th>${t('admin.role')}</th><th>${t('admin.lastUsed')}</th><th>${t('admin.state')}</th><th>${t('admin.keyActions')}</th></tr></thead>
                <tbody>
                  ${keys.api_keys.map((k) => {
                    const privileged = k.scopes.includes('admin:jobs') || k.scopes.includes('admin:owner');
                    const manageable = k.active && k.id !== me.principal.id && (!privileged || canManageAdmins);
                    return `<tr>
                    <td>${esc(k.name)}<br><span class="t-micro">${esc(k.id)}</span></td>
                    <td><span class="c-chip c-chip--fait">${esc(roleLabel(k.role))}</span><br><span style="font-size:11.5px;color:var(--text-low);">${esc(k.scopes.join(', '))}</span></td>
                    <td class="t-mono">${k.last_used_at ? esc(dateTimeFr(k.last_used_at) || k.last_used_at) : `<span class="c-chip c-chip--missing">${t('admin.neverUsed')}</span>`}</td>
                    <td><span class="c-chip ${k.active ? 'c-chip--up' : 'c-chip--down'}">${k.active ? t('admin.active') : t('admin.revoked')}</span></td>
                    <td>${manageable ? `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                      ${choiceGroup({ name: `adm-role-${k.id}`, id: `adm-role-${k.id}`, compact: true, selected: k.role ?? null, attrs: `style="flex-basis:100%;" data-role-select="${esc(k.id)}" aria-label="${t('admin.changeRoleFor', { name: esc(k.name) })}"`, options: grantableRoles.map((r) => ({ value: r, label: esc(roleLabel(r)) })) })}
                      <button type="button" class="c-btn c-btn--ghost c-btn--sm" data-role-apply="${esc(k.id)}">${t('admin.changeRole')}</button>
                      <button type="button" class="c-btn c-btn--ghost c-btn--sm" data-revoke="${esc(k.id)}">${t('admin.revoke')}</button>
                    </div>` : t('common.dash')}</td>
                  </tr>`;
                  }).join('')}
                </tbody>
              </table>
            </div>
            <form id="adm-key-form" style="display:grid;gap:10px;">
              <div class="c-field"><label for="adm-key-name">${t('admin.newKey')}</label><input id="adm-key-name" placeholder="${t('admin.keyPlaceholder')}" required></div>
              ${choiceGroup({ name: 'role', id: 'adm-key-role', label: t('admin.role'), selected: 'viewer', options: [...grantableRoles.map((r) => ({ value: r, label: esc(roleLabel(r)) })), { value: 'custom', label: t('role.custom') }] })}
              <ul class="t-micro" style="margin:0;padding-left:16px;">${grantableRoles.map((r) => `<li><strong>${esc(roleLabel(r))}</strong> — ${esc(permissions.roles.find((x) => x.id === r).scopes.join(', '))}</li>`).join('')}</ul>
              <fieldset id="adm-custom-scopes" hidden style="border:1px solid var(--line-base);border-radius:6px;padding:10px;font-size:13px;">
                <legend class="t-micro">${t('admin.scopes')}</legend>
                <div style="display:grid;gap:6px;">${permissions.scopes.filter((sc) => canManageAdmins || !['admin:jobs', 'admin:owner'].includes(sc.id)).map((sc) => `<label style="display:flex;gap:8px;align-items:center;"><input type="checkbox" name="adm-scope" value="${esc(sc.id)}" ${sc.id.startsWith('read:d') || sc.id === 'read:vault' ? 'checked' : ''}> <span><code>${esc(sc.id)}</code> — ${storedLabel(sc.description)}</span></label>`).join('')}</div>
              </fieldset>
              <div style="display:flex;justify-content:flex-end;"><button type="submit" class="c-btn c-btn--ghost c-btn--sm">${t('admin.createKey')}</button></div>
            </form>
          </div>

          <div class="c-card">
            <div class="c-card__label">${t('admin.vaultOps')}</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="adm-integrity">${t('admin.integrity')}</button>
              <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="adm-replay">${t('admin.replay')}</button>
              <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="adm-snapshot">${t('admin.snapshot')}</button>
            </div>
            <div id="adm-vault-result" style="font-size:13px;"></div>
            <div class="c-card__label" style="margin-top:8px;">${t('admin.jobs')}</div>
            <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
              <table class="c-table">
                <thead><tr><th>${t('admin.job')}</th><th>${t('common.status')}</th><th class="is-num">${t('status.rows')}</th><th>${t('status.lastEnd')}</th><th></th></tr></thead>
                <tbody>
                  ${jobs.specs.map((s) => { const last = jobs.status[s.name]; return `<tr>
                    <td>${jobLabel(s.name)} <span class="t-micro t-mono">${esc(s.name)}</span><br><span class="t-micro">${storedLabel(s.window)}</span></td>
                    <td>${jobChip(last?.last_status || 'never_run')}</td>
                    <td class="is-num">${last?.last_ended_at ? fmt(last.last_rows, 0) : t('common.dash')}</td>
                    <td class="t-num" style="white-space:nowrap;">${last?.last_ended_at ? dateTimeFr(last.last_ended_at) : t('common.dash')}</td>
                    <td class="is-num"><button type="button" class="c-btn c-btn--ghost c-btn--sm" data-run-job="${esc(s.name)}">${t('admin.run')}</button></td>
                  </tr>`; }).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section class="c-card" aria-labelledby="adm-permissions-title">
          <h2 id="adm-permissions-title">${t('admin.permissionsTitle')}</h2>
          <p>${t('admin.permissionsIntro')}</p>
          <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('admin.permissionsTitle')}">
            <table class="c-table">
              <thead><tr><th>${t('admin.capability')}</th><th>${t('admin.requiredScope')}</th>${roleIds.map((r) => `<th class="is-num">${esc(roleLabel(r))}</th>`).join('')}</tr></thead>
              <tbody>
                ${permissions.matrix.map((row) => `<tr>
                  <td>${storedLabel(row.capability)}<br><span style="font-size:11.5px;color:var(--text-low);">${esc(row.examples.join(' · '))}</span></td>
                  <td><code class="t-mono">${esc(row.scope)}</code></td>
                  ${roleIds.map((r) => `<td class="is-num">${row.roles.includes(r) ? `<span aria-label="${t('admin.granted')}">✓</span>` : `<span aria-label="${t('admin.notGranted')}" style="color:var(--text-low);">—</span>`}</td>`).join('')}
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </section>

        <section id="providers" class="c-card" aria-labelledby="providers-title"></section>
        <section id="sessions" class="c-card" aria-labelledby="sessions-title"></section>
        <section id="sec-diagnostics" class="c-card" aria-labelledby="sec-diagnostics-title"></section>
        <section id="sec-queue" class="c-card" aria-labelledby="sec-queue-title"></section>

        <section class="c-card">
          <div class="c-card__label">${t('admin.audit')}</div>
          <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
            <table class="c-table">
              <thead><tr><th>${t('admin.timestamp')}</th><th>${t('admin.actor')}</th><th>${t('admin.action')}</th><th>${t('admin.resource')}</th><th>${t('admin.details')}</th></tr></thead>
              <tbody>
                ${audit.entries.map((a) => `<tr>
                  <td class="t-mono">${esc(dateTimeFr(a.ts) || a.ts)}</td>
                  <td class="t-mono">${esc(a.actor)}</td>
                  <td class="t-mono">${esc(a.action)}</td>
                  <td class="t-mono">${esc(a.resource || t('common.dash'))}</td>
                  <td style="font-size:12px;color:var(--text-low);overflow-wrap:anywhere;">${auditDetails(a.details_json)}</td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </section>
      </div>`;

    mountProviders(document.getElementById('providers'));
    mountSessions(document.getElementById('sessions'));
    mountSecDiagnostics(document.getElementById('sec-diagnostics'));
    mountSecQueue(document.getElementById('sec-queue'));

    showIssuedKeys(me);

    document.getElementById('adm-logout').addEventListener('click', signOut);

    root.querySelectorAll('[data-approve]').forEach((btn) => btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const out = await api(`/api/v1/admin/access-requests/${encodeURIComponent(btn.dataset.approve)}/approve`, { method: 'POST', body: '{}' });
        await presentIssuedKey(me.principal.id, t('admin.keyIssuedFor', { ref: out.reference }), out.api_key.key);
      } catch (err) {
        notify(err.message, 'error');
        btn.disabled = false;
      }
    }));
    root.querySelectorAll('[data-reject]').forEach((btn) => btn.addEventListener('click', async () => {
      if (!window.confirm(t('admin.confirmReject', { name: btn.dataset.name }))) return;
      btn.disabled = true;
      try {
        await api(`/api/v1/admin/access-requests/${encodeURIComponent(btn.dataset.reject)}/reject`, { method: 'POST', body: JSON.stringify({ note: t('admin.rejectNote') }) });
        notify(t('admin.requestRejected'), 'ok');
        await again();
      } catch (err) {
        notify(err.message, 'error');
        btn.disabled = false;
      }
    }));
    root.querySelectorAll('[data-revoke]').forEach((btn) => btn.addEventListener('click', async () => {
      // Action sensible : confirmation explicite (la révocation invalide aussi les sessions de la clé).
      if (!window.confirm(t('admin.confirmRevoke'))) return;
      btn.disabled = true;
      try {
        await api(`/api/v1/admin/api-keys/${encodeURIComponent(btn.dataset.revoke)}/revoke`, { method: 'POST' });
        notify(t('admin.keyRevoked'), 'ok');
        await again();
      } catch (err) {
        notify(err.message, 'error');
        btn.disabled = false;
      }
    }));
    root.querySelectorAll('[data-run-job]').forEach((btn) => btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const out = await api(`/api/v1/jobs/${encodeURIComponent(btn.dataset.runJob)}/run`, { method: 'POST', body: '{}' });
        const [, status, rows, ended] = btn.closest('tr').cells;
        status.innerHTML = jobChip(out.status);
        rows.textContent = fmt(out.rows ?? 0, 0);
        ended.textContent = dateTimeFr(new Date().toISOString());
        notify(`${jobLabel(out.job)}${t('common.colon')}${status.textContent}`, out.status === 'failed' ? 'error' : 'ok');
      } catch (err) {
        notify(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    }));
    const roleSelect = document.getElementById('adm-key-role');
    roleSelect.addEventListener('change', () => { document.getElementById('adm-custom-scopes').hidden = choiceValue(roleSelect, 'role') !== 'custom'; });
    root.querySelectorAll('[data-role-apply]').forEach((btn) => btn.addEventListener('click', async () => {
      const id = btn.dataset.roleApply;
      const role = choiceValue(root, `adm-role-${id}`);
      if (!role) { notify(t('admin.pickRole'), 'error'); return; }
      if (!window.confirm(t('admin.confirmRole', { role: roleLabel(role) }))) return;
      btn.disabled = true;
      try {
        await api(`/api/v1/admin/api-keys/${encodeURIComponent(id)}/role`, { method: 'POST', body: JSON.stringify({ role }) });
        notify(t('admin.roleChanged'), 'ok');
        await again();
      } catch (err) {
        notify(err.message, 'error');
        btn.disabled = false;
      }
    }));
    document.getElementById('adm-key-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const role = choiceValue(roleSelect, 'role');
      const grant = role === 'custom'
        ? { scopes: [...root.querySelectorAll('input[name="adm-scope"]:checked')].map((i) => i.value) }
        : { role };
      try {
        const out = await api('/api/v1/admin/api-keys', { method: 'POST', body: JSON.stringify({ name: document.getElementById('adm-key-name').value.trim(), ...grant }) });
        await presentIssuedKey(me.principal.id, t('admin.keyCreated', { name: out.api_key.name }), out.api_key.key);
      } catch (err) {
        notify(err.message, 'error');
      }
    });

    const notesWith = (res) => ['missing_frontmatter', 'malformed_human_blocks', 'duplicate_ids', 'hash_mismatches', 'missing_index_entries', 'orphaned_index_entries', 'broken_links', 'ambiguous_links']
      .map((kind) => [kind, res[`${kind}_count`] ?? res[kind]?.length ?? 0]).filter(([, n]) => n > 0).map(([kind, n]) => `${fmt(n, 0)} ${t(`admin.notes.${kind}`)}`);
    const vaultWords = {
      integrity: (res) => { const found = notesWith(res); return `${t('admin.notes.checked', { n: fmt(res.total_files ?? 0, 0) })} ${found.length ? `${found.join(' · ')}.` : t('admin.notes.allGood')}`; },
      replay: (res) => t('admin.notes.replayed', { n: fmt(res.replayed ?? 0, 0), left: fmt(res.remaining ?? 0, 0) }),
      snapshot: (res) => (res.created ? `${t('admin.notes.copied')} <code class="t-mono" style="word-break:break-all;">${esc(res.path)}</code>. ${t('admin.notes.kept', { kept: fmt(res.retention?.kept ?? 1, 0), removed: fmt(res.retention?.removed ?? 0, 0) })}` : t('admin.notes.notCopied')),
    };
    const vaultOp = async (id, url, label) => {
      const out = document.getElementById('adm-vault-result');
      try {
        const res = await api(url, { method: 'POST', body: '{}' });
        out.innerHTML = `<strong>${label}</strong> — ${vaultWords[id](res)}`;
      } catch (err) {
        out.innerHTML = `<span class="t-down">${label} : ${esc(err.message)}</span>`;
      }
    };
    document.getElementById('adm-integrity').addEventListener('click', () => vaultOp('integrity', '/api/v1/admin/vault/integrity', t('admin.integrity')));
    document.getElementById('adm-replay').addEventListener('click', () => vaultOp('replay', '/api/v1/admin/vault/replay-queue', t('admin.replay')));
    document.getElementById('adm-snapshot').addEventListener('click', () => vaultOp('snapshot', '/api/v1/admin/vault/snapshot', t('admin.snapshot')));
  }

