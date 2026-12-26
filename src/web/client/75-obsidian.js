// Fragment du client SPA — Carte « Obsidian » des Paramètres : état de la synchronisation, réglages du vault
// (mode, emplacement, API REST, intervalle, surveillance), test de connexion et synchronisation immédiate,
// vaults détectés dans Obsidian (obsidian.json) et relocalisation d'un vault déplacé (ex. sorti de OneDrive).
// Aucune liste déroulante : groupes de choix toujours visibles (choiceGroup). La clé REST est en écriture seule.
// Appelée par la page Paramètres : renderObsidianSettings(container).
  async function renderObsidianSettings(container) {
    if (!container) return;
    container.innerHTML = `<section class="c-card" aria-busy="true"><div class="c-card__label">${t('obsidian.title')}</div><p class="t-micro">${t('obsidian.loading')}</p></section>`;
    let data;
    try {
      data = await api('/api/v1/admin/vault/settings');
    } catch (err) {
      const needsAdmin = err && (err.status === 401 || err.status === 403);
      container.innerHTML = `<section class="c-card">
          <div class="c-card__label">${t('obsidian.title')}</div>
          <p>${t('obsidian.help')}</p>
          ${needsAdmin
    ? `<p role="note"><span class="c-chip c-chip--warn">${t('obsidian.adminRequired')}</span></p>
             <p>${t('obsidian.adminRequiredHelp')} <a href="/admin" data-link>${t('common.adminConsole')}</a></p>`
    : `<p role="alert"><span class="c-chip c-chip--down">${t('common.error')}</span> ${esc(err?.message || t('common.unknownError'))}</p>`}
        </section>`;
      return;
    }
    obsidianRender(container, data);
  }

  // Texte d'un instant (ou badge « jamais » / « donnée manquante »).
  function obsidianWhen(iso, neverKey = 'obsidian.never') {
    if (iso === undefined) return t('common.missing');
    if (!iso) return `<span class="c-chip c-chip--missing">${t(neverKey)}</span>`;
    return esc(dateTimeFr(iso) || iso);
  }

  function obsidianStatusHtml(status) {
    const s = status || {};
    const modeLabel = s.mode === 'rest' ? t('obsidian.modeRest') : s.mode === 'filesystem' ? t('obsidian.modeFilesystem') : null;
    const where = s.mode === 'rest' ? s.rest_origin : s.path;
    const last = s.last_sync || null;
    const lastFull = s.last_full_sync || null;
    const watcherState = s.watcher?.state || 'stopped';
    const watcherChip = watcherState === 'watching' ? 'c-chip--up' : watcherState === 'error' ? 'c-chip--warn' : 'c-chip--missing';
    const syncChip = !last ? 'c-chip--missing' : last.status === 'ok' ? 'c-chip--up' : last.status === 'failed' ? 'c-chip--down' : 'c-chip--warn';
    const auto = s.auto_sync || {};
    const autoLabel = auto.enabled
      ? t('obsidian.autoEvery', { n: esc(auto.interval_minutes) })
      : t('obsidian.autoOff');
    const pending = s.pending_writes === null || s.pending_writes === undefined ? t('common.missing') : esc(s.pending_writes);
    const notes = lastFull ? esc(lastFull.written) : last ? esc(last.rows) : t('common.missing');
    const integrity = s.integrity === 'ok' ? `<span class="c-chip c-chip--up">${t('obsidian.integrityOk')}</span>`
      : s.integrity === 'degraded' ? `<span class="c-chip c-chip--warn">${t('obsidian.integrityDegraded')}</span>`
        : `<span class="c-chip c-chip--missing">${t('obsidian.integrityUnchecked')}</span>`;
    const row = (label, value) => `<div style="display:grid;gap:2px;"><dt class="t-micro">${label}</dt><dd style="margin:0;">${value}</dd></div>`;
    return `
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
        <span class="c-chip ${s.available ? 'c-chip--up' : 'c-chip--down'}">${s.available ? t('obsidian.available') : t('obsidian.unavailable')}</span>
        ${modeLabel ? `<span class="c-chip c-chip--fait">${modeLabel}</span>` : t('common.missing')}
        <span class="c-chip ${syncChip}">${last ? esc(t(`obsidian.syncStatus.${last.status}`)) : t('obsidian.neverSynced')}</span>
        <span class="c-chip ${auto.enabled ? 'c-chip--fait' : 'c-chip--missing'}">${autoLabel}</span>
        <span class="c-chip ${watcherChip}">${esc(t(`obsidian.watcher.${watcherState}`))}</span>
        ${s.fallback_to_server_config ? `<span class="c-chip c-chip--warn">${t('obsidian.fallback')}</span>` : ''}
      </div>
      <dl style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin:14px 0 0;">
        ${row(t('obsidian.location'), where ? `<span class="t-mono" style="word-break:break-all;">${esc(where)}</span>` : t('common.missing'))}
        ${row(t('obsidian.lastSync'), obsidianWhen(last ? (last.ended_at || last.started_at) : null, 'obsidian.never'))}
        ${row(t('obsidian.notesWritten'), notes)}
        ${row(t('obsidian.pending'), pending)}
        ${row(t('obsidian.nextRun'), auto.enabled ? obsidianWhen(auto.next_run_at, auto.scheduler_running ? 'obsidian.notScheduled' : 'obsidian.schedulerOff') : `<span class="c-chip c-chip--missing">${t('obsidian.manualOnly')}</span>`)}
        ${row(t('obsidian.integrity'), integrity)}
        ${row(t('obsidian.lastExternalChange'), obsidianWhen(s.watcher?.last_refresh_at ?? null, 'obsidian.none'))}
      </dl>
      ${s.notes_refused?.length ? `<div role="note" style="margin-top:12px;display:grid;gap:6px;"><span class="c-chip c-chip--warn" style="justify-self:start;">${t('obsidian.refused', { n: s.notes_refused.length })}</span>
        <ul style="margin:0;padding-left:18px;font-size:13px;display:grid;gap:3px;">${s.notes_refused.map((n) => `<li><span class="t-mono">${esc(n.id)}</span> : ${t(`obsidian.refused.${n.code}`)}</li>`).join('')}</ul><p class="t-micro">${t('obsidian.refusedHint')}</p></div>` : ''}
      ${s.last_error ? `<p role="alert" style="margin-top:12px;"><span class="c-chip c-chip--warn">${t('obsidian.lastError')}</span> ${esc(storedSentence(s.last_error))}</p>` : ''}`;
  }

  // État de l'historique Git (ligne mise à jour après une synchronisation).
  function obsidianGitStateHtml(status) {
    return status?.git_repository
      ? `<span class="c-chip c-chip--up">${t('obsidian.git.repoPresent')}</span>`
      : `<span class="c-chip c-chip--missing">${t('obsidian.git.repoAbsent')}</span>`;
  }

  // Bloc « Historique Git du vault » : demande d'accord tant qu'aucun choix n'a été fait, puis choix visible.
  function obsidianGitHtml(settings, status) {
    const s = settings || {};
    const rest = status?.mode === 'rest';
    let body;
    if (rest) {
      body = `<p class="t-micro" style="margin:0;">${t('obsidian.git.restUnavailable')}</p>`;
    } else if (status?.git_consent_required) {
      body = `
        <div role="note" style="display:grid;gap:10px;">
          <p style="margin:0;"><span class="c-chip c-chip--warn">${t('obsidian.git.consentTitle')}</span></p>
          <p style="margin:0;">${t('obsidian.git.consentText')}</p>
          ${status.path ? `<p class="t-mono" style="margin:0;word-break:break-all;">${esc(status.path)}</p>` : ''}
          <div style="display:flex;flex-wrap:wrap;gap:10px;">
            <button type="button" class="c-btn c-btn--primary" data-obs-action="git-on">${t('obsidian.git.enable')}</button>
            <button type="button" class="c-btn c-btn--ghost" data-obs-action="git-off">${t('obsidian.git.decline')}</button>
          </div>
        </div>`;
    } else {
      body = `
        ${choiceGroup({
    name: 'git_backup',
    id: 'obsidian-git-mode',
    label: t('obsidian.git.choice'),
    selected: s.git_backup || 'ask',
    options: [
      { value: 'ask', label: t('obsidian.git.ask') },
      { value: 'on', label: t('obsidian.git.on') },
      { value: 'off', label: t('obsidian.git.off') },
    ],
  })}
        <span class="t-micro">${t('obsidian.git.choiceHelp')}</span>
        <span class="t-micro">${s.sources?.git_backup === 'app' ? t('obsidian.sourceApp') : t('obsidian.sourceServer')}</span>`;
    }
    return `
      <div data-obs-group="filesystem" id="obsidian-git" style="display:grid;gap:8px;">
        <h3 style="margin:0;font-size:1rem;">${t('obsidian.git.title')}</h3>
        <p style="margin:0;">${t('obsidian.git.help')}</p>
        ${rest ? '' : `<div id="obsidian-git-state">${obsidianGitStateHtml(status)}</div>`}
        ${body}
      </div>`;
  }

  // Bandeaux « vault périmé » (ex. resté dans OneDrive) et « relocalisation automatique effectuée ».
  function obsidianRelocationBannerHtml(status) {
    const s = status || {};
    const parts = [];
    const last = s.last_relocation;
    if (last && last.to && s.path && last.to === s.path) {
      parts.push(`<div role="status" class="c-card" style="display:grid;gap:6px;padding:12px;border-left:4px solid var(--up);">
          <p style="margin:0;"><span class="c-chip c-chip--up">${t('obsidian.registry.relocatedTitle')}</span> ${obsidianWhen(last.at)}</p>
          <p style="margin:0;">${t('obsidian.registry.relocatedText')}</p>
          <p class="t-mono" style="margin:0;word-break:break-all;">${esc(last.from || '')} → ${esc(last.to)}</p>
          <p class="t-micro" style="margin:0;">${t('obsidian.registry.relocatedOldKept')}</p>
        </div>`);
    }
    const r = s.relocation;
    if (r && r.stale) {
      const candidates = Array.isArray(r.candidates) ? r.candidates : [];
      // Dossier cloud sans aucun autre vault déclaré : choix délibéré possible, pas d'alerte.
      if (r.reason !== 'cloud_synced' || candidates.length) {
        const known = ['cloud_synced', 'missing', 'not_obsidian', 'not_registered', 'default_with_aegis_vault'];
        const reasonKey = known.includes(r.reason) ? r.reason : 'other';
        let next = '';
        if (r.suggested) {
          next = `<p style="margin:0;">${t('obsidian.registry.suggested')} <span class="t-mono" style="word-break:break-all;">${esc(r.suggested)}</span></p>
            <div><button type="button" class="c-btn c-btn--primary" data-obs-action="use-vault" data-obs-path="${esc(r.suggested)}">${t('obsidian.registry.use')}</button></div>
            ${s.auto_relocate === false ? `<p class="t-micro" style="margin:0;">${t('obsidian.registry.autoOffHint')}</p>` : ''}`;
        } else if (r.ambiguous) {
          next = `<p style="margin:0;">${t('obsidian.registry.ambiguous')}</p>`;
        } else if (candidates.length) {
          next = `<p style="margin:0;">${t('obsidian.registry.pickBelow')}</p>`;
        } else {
          next = `<p style="margin:0;">${t('obsidian.registry.noCandidate')}</p>`;
        }
        parts.push(`<div role="alert" class="c-card" style="display:grid;gap:8px;padding:12px;border-left:4px solid var(--warn);">
            <p style="margin:0;"><span class="c-chip c-chip--warn">${t('obsidian.registry.staleTitle')}</span></p>
            <p style="margin:0;">${t(`obsidian.registry.stale.${reasonKey}`)}</p>
            ${s.path ? `<p class="t-mono" style="margin:0;word-break:break-all;">${esc(s.path)}</p>` : ''}
            ${next}
          </div>`);
      }
    }
    return parts.length ? `<div style="display:grid;gap:10px;margin-top:14px;">${parts.join('')}</div>` : '';
  }

  // Bloc « Vaults détectés dans Obsidian » (registre obsidian.json, lecture seule) avec « Utiliser ce vault ».
  function obsidianRegistryHtml(status) {
    const reg = status?.obsidian_registry || {};
    let body;
    if (reg.enabled === false) body = `<p class="t-micro" style="margin:0;">${t('obsidian.registry.disabled')}</p>`;
    else if (!reg.found) body = `<p class="t-micro" style="margin:0;">${t('obsidian.registry.notFound')}</p>`;
    else if (!reg.vaults?.length) body = `<p class="t-micro" style="margin:0;">${t('obsidian.registry.empty')}</p>`;
    else {
      const items = reg.vaults.map((v) => {
        const chips = [
          v.in_use ? `<span class="c-chip c-chip--up">${t('obsidian.registry.inUse')}</span>` : '',
          v.has_aegis_marker ? `<span class="c-chip c-chip--fait">${t('obsidian.registry.marker')}</span>` : '',
          v.open ? `<span class="c-chip c-chip--fait">${t('obsidian.registry.open')}</span>` : '',
          v.is_cloud_synced ? `<span class="c-chip c-chip--warn">${t('obsidian.registry.cloud')}</span>` : '',
          !v.exists ? `<span class="c-chip c-chip--down">${t('obsidian.registry.missing')}</span>` : '',
          v.exists && !v.has_obsidian_dir ? `<span class="c-chip c-chip--missing">${t('obsidian.registry.noObsidianDir')}</span>` : '',
        ].filter(Boolean).join(' ');
        const usable = !v.in_use && v.exists && v.has_obsidian_dir;
        return `<li style="display:grid;gap:6px;padding:10px 0;border-top:1px solid var(--line-subtle);">
            <span class="t-mono" style="word-break:break-all;">${esc(v.path)}</span>
            <span style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">${chips}
              ${v.last_opened_at ? `<span class="t-micro">${t('obsidian.registry.lastOpened')} ${obsidianWhen(v.last_opened_at)}</span>` : ''}</span>
            ${usable ? `<span><button type="button" class="c-btn c-btn--ghost" data-obs-action="use-vault" data-obs-path="${esc(v.path)}">${t('obsidian.registry.use')}</button></span>` : ''}
          </li>`;
      }).join('');
      body = `<ul style="list-style:none;margin:0;padding:0;">${items}</ul>`;
    }
    return `
      <div data-obs-group="filesystem" id="obsidian-registry" style="display:grid;gap:8px;">
        <h3 style="margin:0;font-size:1rem;">${t('obsidian.registry.title')}</h3>
        <p style="margin:0;">${t('obsidian.registry.help')}</p>
        ${reg.path_hint ? `<p class="t-micro" style="margin:0;">${t('obsidian.registry.source')} <span class="t-mono" style="word-break:break-all;">${esc(reg.path_hint)}</span></p>` : ''}
        ${body}
      </div>`;
  }

  function obsidianRender(container, data) {
    const s = data.settings || {};
    const keyStorageOk = data.secrets_storage === 'ok';
    const keyHint = s.has_rest_key
      ? t(s.rest_key_origin === 'server' ? 'obsidian.keyFromServer' : 'obsidian.keySaved')
      : t('obsidian.keyNone');
    const sourceNote = (field) => (s.sources && s.sources[field] === 'app'
      ? `<span class="t-micro">${t('obsidian.sourceApp')}</span>`
      : `<span class="t-micro">${t('obsidian.sourceServer')}</span>`);
    const checkbox = (name, checked, label, help) => `
      <label style="display:flex;gap:10px;align-items:flex-start;min-height:44px;">
        <input type="checkbox" name="${name}" ${checked ? 'checked' : ''} style="margin-top:3px;">
        <span><span>${label}</span>${help ? `<br><span class="t-micro">${help}</span>` : ''}</span>
      </label>`;
    container.innerHTML = `
      <section class="c-card" id="obsidian-card" aria-labelledby="obsidian-card-title">
        <div class="c-card__label" id="obsidian-card-title">${t('obsidian.title')}</div>
        <p>${t('obsidian.help')}</p>
        <div id="obsidian-status" role="status" aria-live="polite">${obsidianStatusHtml(data.status)}</div>
        <form id="obsidian-form" novalidate style="display:grid;gap:16px;margin-top:20px;">
          ${obsidianRelocationBannerHtml(data.status)}
          <div style="display:grid;gap:6px;">
            ${choiceGroup({
    name: 'vault_mode',
    id: 'obsidian-mode',
    label: t('obsidian.mode'),
    selected: s.vault_mode || 'auto',
    options: [
      { value: 'auto', label: t('obsidian.modeAuto') },
      { value: 'filesystem', label: t('obsidian.modeFilesystem') },
      { value: 'rest', label: t('obsidian.modeRest') },
    ],
  })}
            <span class="t-micro">${t('obsidian.modeHelp')}</span>
          </div>
          <div class="c-field" data-obs-group="filesystem">
            <label for="obsidian-path">${t('obsidian.path')}</label>
            <input id="obsidian-path" name="vault_path" type="text" autocomplete="off" spellcheck="false" maxlength="1024" value="${esc(s.vault_path || '')}" placeholder="${esc(t('obsidian.pathPlaceholder'))}">
            <span class="t-micro">${t('obsidian.pathHelp')}</span>
            ${sourceNote('vault_path')}
          </div>
          ${obsidianRegistryHtml(data.status)}
          <div data-obs-group="filesystem" style="display:grid;gap:6px;">
            ${choiceGroup({
    name: 'auto_relocate',
    id: 'obsidian-auto-relocate',
    label: t('obsidian.registry.auto'),
    selected: s.auto_relocate === false ? 'off' : 'on',
    options: [
      { value: 'on', label: t('obsidian.registry.autoOn') },
      { value: 'off', label: t('obsidian.registry.autoOff') },
    ],
  })}
            <span class="t-micro">${t('obsidian.registry.autoHelp')}</span>
            ${sourceNote('auto_relocate')}
          </div>
          <div data-obs-group="rest" style="display:grid;gap:12px;">
            <div class="c-field">
              <label for="obsidian-rest-url">${t('obsidian.restUrl')}</label>
              <input id="obsidian-rest-url" name="rest_url" type="url" autocomplete="off" spellcheck="false" maxlength="2048" value="${esc(s.rest_url || '')}" placeholder="${esc(t('obsidian.restUrlPlaceholder'))}">
              <span class="t-micro">${t('obsidian.restUrlHelp')}</span>
            </div>
            <div class="c-field">
              <label for="obsidian-rest-key">${t('obsidian.restKey')}</label>
              <input id="obsidian-rest-key" name="rest_key" type="password" autocomplete="new-password" spellcheck="false" maxlength="512" value="" placeholder="${esc(s.has_rest_key ? t('obsidian.keyPlaceholderSaved') : t('obsidian.keyPlaceholder'))}" ${keyStorageOk ? '' : 'disabled'}>
              <span class="t-micro">${keyHint}</span>
              ${keyStorageOk ? '' : `<span class="c-chip c-chip--warn" role="note">${data.secrets_storage === 'invalid' ? t('obsidian.keyStorageInvalid') : t('obsidian.keyStorageMissing')}</span>`}
              ${s.rest_key_error ? `<span class="c-chip c-chip--warn" role="note">${esc(storedSentence(s.rest_key_error))}</span>` : ''}
            </div>
            ${s.has_rest_key && s.rest_key_origin === 'app' ? checkbox('clear_rest_key', false, t('obsidian.clearKey'), '') : ''}
            ${checkbox('rest_tls_verify', s.rest_tls_verify !== false, t('obsidian.tlsVerify'), data.production ? t('obsidian.tlsVerifyProd') : t('obsidian.tlsVerifyHelp'))}
          </div>
          <div class="c-field" style="max-width:260px;">
            <label for="obsidian-interval">${t('obsidian.interval')}</label>
            <input id="obsidian-interval" name="sync_interval_minutes" type="number" inputmode="numeric" min="${esc(s.limits?.sync_interval_minutes?.min ?? 1)}" max="${esc(s.limits?.sync_interval_minutes?.max ?? 1440)}" step="1" value="${esc(s.sync_interval_minutes ?? '')}" required>
            <span class="t-micro">${t('obsidian.intervalHelp')}</span>
          </div>
          <div style="display:grid;gap:4px;">
            ${checkbox('auto_sync', s.auto_sync !== false, t('obsidian.autoSync'), t('obsidian.autoSyncHelp'))}
            ${checkbox('watch_changes', s.watch_changes !== false, t('obsidian.watch'), t('obsidian.watchHelp'))}
          </div>
          ${obsidianGitHtml(s, data.status)}
          <div style="display:flex;flex-wrap:wrap;gap:10px;">
            <button type="button" class="c-btn c-btn--ghost" data-obs-action="test">${t('obsidian.test')}</button>
            <button type="submit" class="c-btn c-btn--primary" data-obs-action="save">${t('obsidian.save')}</button>
            <button type="button" class="c-btn" data-obs-action="sync">${t('obsidian.syncNow')}</button>
            ${Object.values(s.sources || {}).includes('app') ? `<button type="button" class="c-btn c-btn--ghost" data-obs-action="reset">${t('obsidian.reset')}</button>` : ''}
          </div>
          <div id="obsidian-result" aria-live="polite"></div>
          <p class="t-micro">${t('obsidian.footnote')}</p>
        </form>
      </section>`;

    const form = container.querySelector('#obsidian-form');
    const result = container.querySelector('#obsidian-result');
    const statusBox = container.querySelector('#obsidian-status');
    const buttons = [...form.querySelectorAll('[data-obs-action]')];

    const syncGroups = () => {
      const mode = choiceValue(form, 'vault_mode') || 'auto';
      // `display` est aussi posé en style en ligne sur le bloc Git : `hidden` seul ne suffirait pas.
      form.querySelectorAll('[data-obs-group="filesystem"]').forEach((el) => {
        el.hidden = mode === 'rest';
        if (el.style.display) el.style.display = mode === 'rest' ? 'none' : 'grid';
      });
      form.querySelector('[data-obs-group="rest"]').hidden = mode === 'filesystem';
    };
    form.querySelector('#obsidian-mode').addEventListener('change', syncGroups);
    syncGroups();

    // Seuls les champs modifiés sont envoyés : les autres gardent leur origine (application ou serveur).
    const collect = () => {
      const body = {};
      const mode = choiceValue(form, 'vault_mode') || 'auto';
      if (mode !== (s.vault_mode || 'auto')) body.vault_mode = mode;
      const pathValue = form.elements.vault_path.value.trim();
      if (pathValue && pathValue !== (s.vault_path || '')) body.vault_path = pathValue;
      const urlValue = form.elements.rest_url.value.trim().replace(/\/+$/, '');
      if (urlValue !== (s.rest_url || '')) body.rest_url = urlValue || null;
      const keyValue = form.elements.rest_key.value;
      if (keyValue) body.rest_key = keyValue;
      if (form.elements.clear_rest_key && form.elements.clear_rest_key.checked) body.clear_rest_key = true;
      const tls = form.elements.rest_tls_verify.checked;
      if (tls !== (s.rest_tls_verify !== false)) body.rest_tls_verify = tls;
      const interval = Number(form.elements.sync_interval_minutes.value);
      if (form.elements.sync_interval_minutes.value !== '' && interval !== s.sync_interval_minutes) body.sync_interval_minutes = interval;
      const auto = form.elements.auto_sync.checked;
      if (auto !== (s.auto_sync !== false)) body.auto_sync = auto;
      const watch = form.elements.watch_changes.checked;
      if (watch !== (s.watch_changes !== false)) body.watch_changes = watch;
      // Absent tant que l'accord est demandé (deux boutons dédiés) ou en mode REST.
      const git = choiceValue(form, 'git_backup');
      if (git && git !== (s.git_backup || 'ask')) body.git_backup = git;
      const relocateChoice = choiceValue(form, 'auto_relocate');
      if (relocateChoice && (relocateChoice === 'on') !== (s.auto_relocate !== false)) body.auto_relocate = relocateChoice === 'on';
      return body;
    };

    const showErrors = (errors) => {
      result.innerHTML = `<div role="alert" style="display:grid;gap:6px;">${errors.map((e) => `<p style="margin:0;"><span class="c-chip c-chip--down">${t('common.error')}</span> ${esc(storedSentence(e))}</p>`).join('')}</div>`;
    };

    const busy = async (button, work) => {
      buttons.forEach((b) => { b.disabled = true; });
      button.setAttribute('aria-busy', 'true');
      try {
        await work();
      } catch (err) {
        if (err && (err.status === 401 || err.status === 403)) {
          result.innerHTML = `<p role="alert"><span class="c-chip c-chip--warn">${t('obsidian.adminRequired')}</span> <a href="/admin" data-link>${t('common.adminConsole')}</a></p>`;
        } else {
          showErrors([err?.message || t('common.unknownError')]);
        }
        notify(err?.message || t('common.unknownError'), 'error');
      } finally {
        buttons.forEach((b) => { b.disabled = false; });
        button.removeAttribute('aria-busy');
      }
    };

    const interval = form.elements.sync_interval_minutes;
    const intervalValid = () => {
      const v = Number(interval.value);
      const min = Number(interval.min) || 1;
      const max = Number(interval.max) || 1440;
      return Number.isInteger(v) && v >= min && v <= max;
    };

    form.querySelector('[data-obs-action="test"]').addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      result.innerHTML = `<p class="t-micro">${t('obsidian.testing')}</p>`;
      const out = await api('/api/v1/admin/vault/settings/test', { method: 'POST', body: JSON.stringify(collect()) });
      if (!out.ok) { showErrors(out.errors || []); return; }
      const c = out.checks || {};
      const facts = [];
      if (out.mode === 'filesystem') {
        facts.push(c.will_create ? t('obsidian.testWillCreate') : t('obsidian.testExists'));
        if (c.looks_like_obsidian) facts.push(t('obsidian.testObsidianFound'));
        if (c.markdown_files !== null && c.markdown_files !== undefined) facts.push(t('obsidian.testNotes', { n: esc(c.markdown_files) }));
      } else if (out.rest) {
        facts.push(t('obsidian.testRestOk', { origin: esc(out.rest_origin || '') }));
      }
      result.innerHTML = `<p role="status"><span class="c-chip c-chip--up">${t('obsidian.testOk')}</span> ${facts.join(' · ')}</p>`;
    }));

    const save = async (body) => {
      result.innerHTML = `<p class="t-micro">${t('obsidian.saving')}</p>`;
      let out;
      try {
        out = await api('/api/v1/admin/vault/settings', { method: 'PUT', body: JSON.stringify(body) });
      } catch (err) {
        if (err && err.status === 400) { showErrors(err.errors || [err.message]); return; }
        throw err;
      }
      notify(t('obsidian.saved'), 'ok');
      obsidianRender(container, out);
      const next = container.querySelector('#obsidian-result');
      if (next) {
        next.innerHTML = out.warning
          ? `<p role="alert"><span class="c-chip c-chip--warn">${t('obsidian.lastError')}</span> ${esc(storedSentence(out.warning))}</p>`
          : `<p role="status"><span class="c-chip c-chip--up">${t('obsidian.saved')}</span> ${out.sync ? esc(t(`obsidian.syncStatus.${out.sync.status}`)) : ''}</p>`;
      }
    };

    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const button = form.querySelector('[data-obs-action="save"]');
      if (!intervalValid()) { showErrors([t('obsidian.intervalInvalid')]); interval.focus(); return; }
      const body = collect();
      if (!Object.keys(body).length) {
        // The folder is gone and will not come back: chosen again as it is, it is made again, empty.
        if (!data.status?.folder_missing || !window.confirm(t('obsidian.confirmRecreate', { path: s.vault_path }))) { notify(t('obsidian.noChange'), 'info'); return; }
        body.vault_path = s.vault_path;
      }
      busy(button, () => save(body));
    });

    form.querySelectorAll('[data-obs-action="git-on"], [data-obs-action="git-off"]').forEach((button) => {
      button.addEventListener('click', () => busy(button, () => save({ git_backup: button.dataset.obsAction === 'git-on' ? 'on' : 'off' })));
    });

    // « Utiliser ce vault » : rattachement explicite à un vault déclaré dans Obsidian.
    form.querySelectorAll('[data-obs-action="use-vault"]').forEach((button) => {
      button.addEventListener('click', () => busy(button, async () => {
        result.innerHTML = `<p class="t-micro">${t('obsidian.saving')}</p>`;
        let out;
        try {
          out = await api('/api/v1/admin/vault/relocate', { method: 'POST', body: JSON.stringify({ path: button.dataset.obsPath }) });
        } catch (err) {
          if (err && (err.status === 400 || err.status === 409)) { showErrors([err.message]); return; }
          throw err;
        }
        notify(t('obsidian.registry.switched'), 'ok');
        obsidianRender(container, out);
        const next = container.querySelector('#obsidian-result');
        if (next) {
          next.innerHTML = out.warning
            ? `<p role="alert"><span class="c-chip c-chip--warn">${t('obsidian.lastError')}</span> ${esc(storedSentence(out.warning))}</p>`
            : `<p role="status"><span class="c-chip c-chip--up">${t('obsidian.registry.switched')}</span> ${out.sync ? esc(t(`obsidian.syncStatus.${out.sync.status}`)) : ''}</p>`;
        }
      }));
    });

    form.querySelector('[data-obs-action="sync"]').addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      result.innerHTML = `<p class="t-micro">${t('obsidian.syncing')}</p>`;
      let out;
      try {
        out = await api('/api/v1/admin/vault/sync', { method: 'POST' });
      } catch (err) {
        if (err && err.status === 409) { result.innerHTML = `<p role="status"><span class="c-chip c-chip--warn">${t('obsidian.syncBusy')}</span></p>`; return; }
        throw err;
      }
      const d = out.sync?.details || {};
      statusBox.innerHTML = obsidianStatusHtml(out.status);
      if (out.sync?.status === 'running') { result.innerHTML = `<p role="status"><span class="c-chip c-chip--warn">${t('obsidian.syncStatus.running')}</span> ${t('obsidian.syncGoesOn')}</p>`; return; }
      const parts = [t('obsidian.syncWritten', { n: esc(d.written ?? out.sync?.rows ?? 0) })];
      if (d.git?.committed) parts.push(t('obsidian.syncGit', { n: esc(d.git.files) }));
      if (d.git?.skipped === 'consent_required') parts.push(t('obsidian.git.syncConsent'));
      if (d.git?.error) parts.push(esc(storedSentence(d.git.error)));
      const gitState = form.querySelector('#obsidian-git-state');
      if (gitState) gitState.innerHTML = obsidianGitStateHtml(out.status);
      if (d.integrity_ok === false) parts.push(t('obsidian.integrityDegraded'));
      result.innerHTML = `<p role="status"><span class="c-chip c-chip--up">${esc(t(`obsidian.syncStatus.${out.sync?.status || 'ok'}`))}</span> ${parts.join(' · ')}</p>`;
      notify(t('obsidian.syncDone'), 'ok');
    }));

    const reset = form.querySelector('[data-obs-action="reset"]');
    if (reset) {
      reset.addEventListener('click', (ev) => {
        if (!window.confirm(t('obsidian.resetConfirm'))) return;
        busy(ev.currentTarget, async () => {
          const out = await api('/api/v1/admin/vault/settings', { method: 'DELETE' });
          notify(t('obsidian.resetDone'), 'ok');
          obsidianRender(container, out);
        });
      });
    }
  }
