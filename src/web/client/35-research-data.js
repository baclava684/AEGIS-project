// Fragment du client SPA — Recherche, déclarations d’élus, movers, données et fournisseurs.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  async function renderResearch(offset = 0) {
    let result;
    try { result = await api(`/api/v1/admin/research/experiments?limit=25&offset=${offset}`); }
    catch (err) {
      if (![401,403].includes(err.status)) throw err;
      root.innerHTML = authGate(t('research.lockedTitle'), t('research.lockedBody'));
      return;
    }
    root.innerHTML = `<section style="display:grid;gap:20px;">
      <h1>${t('research.title')}</h1><p>${t('research.intro')}</p>
      <form id="research-run" class="c-card"><h2>${t('research.hypothesisTitle')}</h2>
        <label class="c-field">${t('research.symbol')} <input name="ticker" required maxlength="32"></label>
        <label class="c-field">${t('research.hypothesis')} <textarea name="hypothesis" maxlength="500" rows="3" required></textarea></label>
        <label class="c-field">${t('research.horizon')} <input name="horizon" type="number" min="1" max="252" value="5" required></label>
        <label class="c-field">${t('research.candidateBudget')} <input name="candidate_limit" type="number" min="1" max="250" value="32" required></label>
        <label class="c-field">${t('research.costsBps')} <input name="costs_bps" type="number" min="0" max="500" value="10" required></label>
        <p>${t('research.guardrails')}</p>
        <button type="submit" class="c-btn">${t('research.launch')}</button><p id="research-run-status" role="status"></p>
      </form>
      <h2>${t('research.registry', { n: result.pagination.total })}</h2>
      <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}"><table class="c-table"><thead><tr><th>${t('research.colTitle')}</th><th>${t('research.colHypothesis')}</th><th>${t('research.colState')}</th><th>${t('research.colCreated')}</th><th>${t('research.colDetails')}</th></tr></thead><tbody>${result.experiments.map((r) => `<tr><td>${esc(r.ticker)}</td><td>${esc(storedSentence(r.hypothesis))}</td><td>${storedLabel(r.status)}<br>${storedLabel(r.final_decision)}</td><td>${dateTimeFr(r.created_at) || t('common.missing')}</td><td><button class="c-btn" type="button" data-research-detail="${esc(r.id)}">${t('research.inspect')}</button></td></tr>`).join('') || `<tr><td colspan="5">${t('research.empty')}</td></tr>`}</tbody></table></div>
      <div style="display:flex;gap:12px;"><button class="c-btn" id="research-prev" ${offset === 0 ? 'disabled' : ''}>${t('common.previous')}</button><button class="c-btn" id="research-next" ${!result.pagination.has_more ? 'disabled' : ''}>${t('common.next')}</button></div>
      <section class="c-card" id="research-detail" aria-live="polite"><h2>${t('research.protocol')}</h2><p>${t('research.selectHint')}</p></section>
    </section>`;
    const detail = async (id) => {
      const data = await api(`/api/v1/admin/research/experiments/${encodeURIComponent(id)}?limit=100`);
      document.getElementById('research-detail').innerHTML = `<h2>${t('research.protocol')}</h2><p>${t('research.candidates', { n: data.candidate_pagination.total })}</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere;">${esc(JSON.stringify(data,null,2))}</pre>`;
    };
    document.querySelectorAll('[data-research-detail]').forEach((button) => button.addEventListener('click', () => detail(button.dataset.researchDetail).catch((err) => notify(err.message))));
    document.getElementById('research-prev').addEventListener('click', () => renderResearch(Math.max(0,offset-25)).catch((err) => notify(err.message)));
    document.getElementById('research-next').addEventListener('click', () => renderResearch(offset+25).catch((err) => notify(err.message)));
    document.getElementById('research-run').addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget), status = document.getElementById('research-run-status');
      const button = event.currentTarget.querySelector('button[type="submit"]');
      button.disabled = true; status.textContent = t('research.running');
      try {
        const result = await api('/api/v1/admin/research/run', { method:'POST', body: JSON.stringify({ ticker:String(form.get('ticker')).trim().toUpperCase(), hypothesis:String(form.get('hypothesis')), horizon:Number(form.get('horizon')), candidate_limit:Number(form.get('candidate_limit')), costs_bps:Number(form.get('costs_bps')), allow_unverified:false }) });
        status.textContent = t('research.saved');
        if (result.experiment?.id) await detail(result.experiment.id);
      } catch (err) { status.textContent = err.message; }
      finally { button.disabled = false; }
    });
  }

  const intelligenceSource = (url) => externalLink(url, t('common.sourceLink'), { http: true, otherwise: t('common.missing') });

  async function renderPolitical(filters = {}, offset = 0) {
    const query = new URLSearchParams({ limit: '50', offset: String(offset), ...filters });
    const result = await api(`/api/v1/political?${query}`);
    root.innerHTML = `<section style="display:grid;gap:20px;">
      <h1>${t('political.title')}</h1>
      <p>${t('political.intro')}</p>
      <form id="political-filters" class="c-card c-filters">
        <label class="c-field">${t('political.declarant')} <input name="search" value="${esc(filters.search || '')}" maxlength="150"></label>
        ${choiceGroup({ name: 'country', label: t('political.country'), selected: filters.country || '', options: [{ value: '', label: t('political.all') }, ...['FR', 'US'].map((c) => ({ value: c, label: c }))] })}
        ${choiceGroup({ name: 'kind', label: t('political.kind'), selected: filters.kind || '', options: [{ value: '', label: t('political.allKinds') }, { value: 'document', label: t('political.documents') }, { value: 'transaction', label: t('political.operations') }] })}
        <label class="c-field">${t('political.verifiedTicker')} <input name="ticker" value="${esc(filters.ticker || '')}" maxlength="24"></label>
        <button type="submit" class="c-btn">${t('political.search')}</button>
      </form>
      <p>${t('political.summary', { total: esc(result.meta.total), from: offset + (result.data.length ? 1 : 0), to: offset + result.data.length })}</p>
      <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}"><table class="c-table"><caption>${t('political.caption')}</caption>
      <thead><tr><th>${t('political.colPerson')}</th><th>${t('political.colCountryKind')}</th><th>${t('political.colAsset')}</th><th>${t('political.colTransaction')}</th><th>${t('political.colAmount')}</th><th>${t('political.colFiling')}</th><th>${t('political.colSource')}</th></tr></thead>
      <tbody>${result.data.map((r) => `<tr><td><a href="/politique/person/${encodeURIComponent(r.person_id)}" data-link>${esc(r.person_name)}</a><br>${esc(r.role || '')}<br><span class="t-micro">${esc(r.person_id)}</span></td><td>${esc(r.country)} · ${esc(r.document_type)}<br>${r.record_kind === 'document' ? t('political.documentNotTransaction') : t('political.operationHumanReviewed')}</td><td>${r.ticker ? `<a href="/cross-ref/${encodeURIComponent(r.ticker)}" data-link>${esc(r.ticker)}</a>` : t('common.missing')}<br>${esc(r.asset_name || '')}</td><td>${esc(r.transaction_type || '')}<br>${dateFr(r.transaction_date) || t('common.missing')}</td><td>${r.amount_min === null && r.amount_max === null ? t('common.missing') : `${r.amount_min === null ? '?' : fmt(r.amount_min)} – ${r.amount_max === null && r.amount_range_text ? t('political.noUpperBound') : r.amount_max === null ? '?' : fmt(r.amount_max)} ${esc(r.currency || t('political.unknownCurrency'))}`}${r.amount_range_text ? `<br><span class="t-micro">${t('political.printedRange', { text: esc(r.amount_range_text) })}</span>` : ''}${r.owner_type ? `<br><span class="c-chip">${t(`political.owner.${['self', 'spouse', 'joint', 'dependent'].includes(r.owner_type) ? r.owner_type : 'unknown'}`)}</span>` : ''}</td><td>${dateFr(r.filing_date) || t('common.missing')}<br>${dateFr(r.publication_date) || t('common.missing')}</td><td>${intelligenceSource(r.source_url)}<br>${storedLabel(r.verification_status)}<br>${dateTimeFr(r.retrieved_at) || t('common.missing')}</td></tr>`).join('') || `<tr><td colspan="7">${t('political.empty')}</td></tr>`}</tbody></table></div>
      <div style="display:flex;gap:12px;"><button id="political-prev" class="c-btn" ${offset === 0 ? 'disabled' : ''}>${t('common.previous')}</button><button id="political-next" class="c-btn" ${offset + result.data.length >= result.meta.total ? 'disabled' : ''}>${t('common.next')}</button></div>
      <section class="c-card" aria-labelledby="political-import-title"><h2 id="political-import-title" style="margin:0;font-size:16px;">${t('political.importTitle')}</h2>
        <p>${t('political.importIntro')}</p>
        <form id="political-import"><label class="c-field">${t('political.importJson')} <textarea id="political-json" rows="8" required spellcheck="false" placeholder='{"records":[]}'></textarea></label><button type="submit" class="c-btn">${t('political.importButton')}</button><p id="political-import-result" role="status"></p></form>
      </section>
    </section>`;
    const run = (nextFilters, nextOffset = 0) => renderPolitical(nextFilters, nextOffset).catch((err) => notify(err.message));
    document.getElementById('political-filters').addEventListener('submit', (e) => {
      e.preventDefault(); const form = new FormData(e.currentTarget);
      run(Object.fromEntries([...form.entries()].map(([k,v]) => [k,String(v).trim()])));
    });
    document.getElementById('political-prev').addEventListener('click', () => run(filters, Math.max(0,offset-50)));
    document.getElementById('political-next').addEventListener('click', () => run(filters,offset+50));
    document.getElementById('political-import').addEventListener('submit', async (e) => {
      e.preventDefault();
      const status = document.getElementById('political-import-result');
      try {
        const body = JSON.parse(document.getElementById('political-json').value);
        const result = await api('/api/v1/political/import', { method: 'POST', body: JSON.stringify(body) });
        status.textContent = t('political.imported', { n: result.rows });
        document.getElementById('political-json').value = '';
      } catch (err) { status.textContent = err.message; }
    });
  }

  async function renderMovers(filters = {}) {
    filters = { ...filters };
    if (!filters.country) delete filters.country;
    const [result, signals] = await Promise.all([api(`/api/v1/movers?${new URLSearchParams(filters)}`), api(`/api/v1/movers/signals?${new URLSearchParams(filters)}`)]);
    // The rare case is written out, the usual one is a sign explained above the tables. The export keeps the complete text (`data-value`).
    const unattested = (r) => (r.close_attested ? '' : `<span class="t-low"><span aria-hidden="true"> ○</span><span class="u-sr-only"> ${t('movers.attestationMissing')}</span></span>`);
    const origin = (r) => [r.date, r.source, ...(r.close_attested ? [] : [t('common.closedUnverified')])].join(' · ');
    // Observations of consecutive sessions: a short range. Further apart, the comparison is unusual and both dates are complete.
    const range = (from, to) => (isDay(from) && isDay(to) && Date.parse(to) - Date.parse(from) <= 7 * 86_400_000
      ? esc(new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).formatRange(new Date(from), new Date(to))) : `${dateFr(from)} → ${dateFr(to)}`);
    const signalTable = (title, rows, value, extra) => `<section class="c-card"><h3 style="margin:0;font-size:15px;">${title}</h3><div class="c-table-wrap" tabindex="0" role="region" aria-label="${esc(title)}"><table class="c-table c-table--tight"><thead><tr><th>${t('signals.colTicker')}</th><th class="is-num">${t('signals.colValue')}</th><th>${t('signals.colDetail')}</th></tr></thead><tbody>${rows.map((r) => `<tr><td class="u-nowrap" data-value="${esc(`${r.ticker}\n${origin(r)}`)}" title="${esc(origin(r))}"><a href="/analyses/${encodeURIComponent(r.ticker)}" data-link>${esc(r.ticker)}</a>${unattested(r)}${r.date === result.as_of ? '' : `<br><span class="t-micro">${dateFr(r.date)}</span>`}</td><td class="is-num">${value(r)}</td><td style="font-size:12px;">${extra(r)}</td></tr>`).join('') || `<tr><td colspan="3">${t('signals.none')}</td></tr>`}</tbody></table></div></section>`;
    const listed = [...result.gainers, ...result.losers, ...result.active, ...signals.new_52w_highs, ...signals.new_52w_lows, ...signals.largest_gaps, ...signals.relative_volume, ...signals.volatility_change];
    const provenance = (r) => [sourceLabel(r.source), r.close_attested ? t('movers.attestationPresent') : t('movers.attestationMissing'), `${t('movers.retrieved')} ${dateTimeFr(r.retrieved_at) || t('kind.missing')}`].join(' · ');
    const ranking = (title, rows) => panel(title, `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${title}"><table class="c-table c-table--tight"><thead><tr><th>${t('movers.colTicker')}</th><th class="is-num">${t('movers.colChange')}</th><th class="is-num">${t('movers.colVolume')}</th><th>${t('movers.colSource')}</th></tr></thead><tbody>${rows.map((r) => `<tr><td data-value="${esc(`${r.ticker} ${r.currency}`)}"><a href="/analyses/${encodeURIComponent(r.ticker)}" data-link class="t-mono">${esc(r.ticker)}</a></td><td class="is-num ${signedClass(r.change_pct)}">${signed(r.change_pct, 2, ' %')}${detached(r)}</td><td class="is-num">${num(r.volume) === null ? missingTag() : fmt(r.volume, 0)}</td><td class="t-micro u-nowrap" title="${esc(provenance(r).replace(/<[^>]*>/g, ''))}" data-value="${esc(`${r.previous_date} → ${r.date} · ${provenance(r).replace(/<[^>]*>/g, '')}`)}">${range(r.previous_date, r.date)}${unattested(r)}</td></tr>`).join('') || emptyRow(4, t('movers.empty'))}</tbody></table></div>`, { flush: true });
    root.innerHTML = `<section style="display:grid;gap:20px;">
      <h1>${t('movers.title')}</h1>
      <p>${t('movers.intro')}</p>
      <form id="movers-filters" class="c-card c-filters"><label class="c-field">${t('movers.dateLimit')} <input type="date" name="date" value="${esc(filters.date || result.requested_date)}"></label><label class="c-field">${t('movers.companyCountry')} <input name="country" value="${esc(filters.country || '')}" maxlength="2" pattern="[A-Za-z]{2}" placeholder="FR"></label><button type="submit" class="c-btn">${t('movers.refresh')}</button></form>
      <p>${t('movers.summary', { date: esc(result.as_of || t('movers.none')), comparable: result.coverage.comparable, excluded: result.coverage.excluded })}${result.more_recent ? ` ${t('movers.moreRecent', { n: result.more_recent })}` : ''}${listed.some((r) => !r.close_attested) ? `<br><span class="t-micro">○ ${t('movers.attestationMissing')}</span>` : ''}</p>
      <div class="c-grid-tables">${ranking(t('movers.gainers'),result.gainers)}${ranking(t('movers.losers'),result.losers)}${ranking(t('movers.mostActive'),result.active)}</div>
      <div class="c-card">${result.warnings.map((w) => `<p>${storedLabel(w)}</p>`).join('')}</div>
      <h2>${t('signals.title')}</h2>
      <p class="t-micro" style="margin:0;">${t('signals.coverage', { evaluated: signals.coverage.evaluated, total: signals.coverage.companies, stale: signals.coverage.stale_or_missing })}</p>
      <div class="c-grid-tables">
        ${signalTable(t('signals.highs'), signals.new_52w_highs, (r) => `+${fmt(r.beyond_pct, 2)} %`, (r) => t('signals.highDetail', { close: price(r.close), prev: price(r.previous_high), n: r.observations }))}
        ${signalTable(t('signals.lows'), signals.new_52w_lows, (r) => `−${fmt(r.beyond_pct, 2)} %`, (r) => t('signals.lowDetail', { close: price(r.close), prev: price(r.previous_low), n: r.observations }))}
        ${signalTable(t('signals.gaps'), signals.largest_gaps, (r) => `${fmt(r.gap_pct, 2)} %${detached(r)}`, (r) => t('signals.gapDetail', { open: price(r.open), prev: price(r.previous_close), date: esc(r.previous_date) }))}
        ${signalTable(t('signals.relVolume'), signals.relative_volume, (r) => `× ${fmt(r.ratio, 2)}`, (r) => t('signals.relVolumeDetail', { v: fmt(r.volume, 0), avg: fmt(r.average_20, 0) }))}
        ${signalTable(t('signals.volChange'), signals.volatility_change, (r) => `× ${fmt(r.ratio, 2)}`, (r) => t('signals.volDetail', { recent: fmt(r.recent_20_annualized_pct, 1), prior: fmt(r.prior_60_annualized_pct, 1) }))}
      </div>
      <div class="c-card">${signals.warnings.map((w) => `<p>${storedLabel(w)}</p>`).join('')}</div>
    </section>`;
    document.getElementById('movers-filters').addEventListener('submit', (e) => {
      e.preventDefault(); const form = new FormData(e.currentTarget);
      renderMovers({ date: String(form.get('date')), country: String(form.get('country') || '').trim().toUpperCase() }).catch((err) => notify(err.message));
    });
  }

  /** The whole watchlist, always: a followed stock that is not shown could not be paused. Then a few others. */
  function watchlistStocks({ companies = [], pagination }, isAdmin) {
    const shown = companies.filter((c, i) => c.watchlist || i < 40);
    const hidden = (pagination?.total ?? shown.length) - shown.length;
    return `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
          ${shown.map((c) => isAdmin
            ? `<button type="button" class="c-btn c-btn--ghost c-btn--sm" data-wl-toggle="${esc(c.ticker)}" data-wl="${c.watchlist ? '1' : '0'}">${esc(c.ticker)} · ${c.watchlist ? t('data.watchlistActive') : t('data.watchlistPaused')}</button>`
            : `<span class="c-chip ${c.watchlist ? 'c-chip--up' : 'c-chip--missing'}">${esc(c.ticker)}</span>`).join('')}
        </div>
        ${hidden > 0 ? `<p class="t-micro" style="margin:0;">${t('data.watchlistHidden', { n: fmt(hidden, 0) })}</p>` : ''}`;
  }

  /** Données et intégrations : qualité et provenance par jeu de données, sources d'ingestion, fournisseurs. */
  async function renderData() {
    const again = drawAgain(renderData);
    const [q, me, macro, companiesRes, fabric, featPack, consensusRes, diag, cap] = await Promise.all([
      api('/api/v1/data/quality'),
      api('/api/v1/auth/me'),
      api('/api/v1/macro').catch(() => ({ policy_rates: [], yields: [], inflation: [], stress: [], labor: [], fx_rates: [], derived: [], total_series: 0 })),
      api('/api/v1/companies?limit=200&order=followed').catch(() => ({ companies: [] })),
      api('/api/v1/data/providers/health').catch(() => ({ total_providers: 0, zero_key_count: 0, free_key_count: 0, cache: { entries: 0, total_hits: 0, total_bytes: 0, expired_entries: 0, coalesced_hits: 0, retries_executed: 0, stale_fallbacks: 0 }, providers: [] })),
      api('/api/v1/macro/features').catch(() => ({ regime: 'unknown', regime_reasons: [], observed_count: 0, total_features: 28, coverage_pct: 0, features: {} })),
      api('/api/v1/data/consensus?limit=30').catch(() => ({ consensus: [] })),
      api('/api/v1/data/diagnostics').catch(() => ({ summary: { watchlist_total: 0, algo_ready_count: 0, stale_tickers: 0, tickers_with_splits: 0, tickers_with_ohlc_errors: 0, avg_readiness_score: 0 }, tickers: [] })),
      api('/api/v1/data/capacity').catch(() => ({ providers: { total: 0, zero_key: 0, free_key: 0 }, breakers: { total: 0, open: 0 }, database: { approx_bytes: 0, journal_mode: 'wal' }, processing: { backfill_concurrency_default: 4, bulk_chunk_size: 500 } })),
    ]);
    const macroRows = [...(macro.policy_rates || []), ...(macro.yields || []), ...(macro.derived || []), ...(macro.stress || []), ...(macro.inflation || []), ...(macro.labor || []), ...(macro.fx_rates || [])];
    const consensusRows = consensusRes.consensus || [];
    const diagRows = diag.tickers || [];
    const featEntries = Object.entries(featPack.features || {});
    const macroRegime = (regime) => t(`data.regime.${['constructive', 'late_cycle', 'stress', 'crisis'].includes(regime) ? regime : 'unknown'}`);
    const regimeChipClass = (r) => (r === 'constructive' ? 'c-chip--up' : r === 'crisis' ? 'c-chip--down' : r === 'unknown' ? 'c-chip--missing' : 'c-chip--warn');
    const scoreChipClass = (s) => (s >= 80 ? 'c-chip--up' : s >= 55 ? 'c-chip--warn' : 'c-chip--down');
    const isAdmin = Boolean(me.authenticated && (me.principal.scopes || []).includes('admin:jobs'));
    const pct = (a, b) => (b > 0 ? `${fmt((a / b) * 100, 1)} %` : t('common.dash'));
    const statusChip = (st) => `<span class="c-chip ${st === 'ok' ? 'c-chip--up' : st === 'down' ? 'c-chip--down' : st === 'disabled' ? 'c-chip--missing' : 'c-chip--warn'}">${t(`data.sourceStatus.${['ok', 'down', 'degraded', 'never_run', 'disabled'].includes(st) ? st : 'degraded'}`)}</span>`;
    root.innerHTML = `<section style="display:grid;gap:20px;">
      <h1>${t('data.title')}</h1>
      <p>${t('data.intro')}</p>
      <section class="c-card" aria-labelledby="data-fabric-title">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <h2 id="data-fabric-title" style="margin:0;">${t('data.fabricTitle')}</h2>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${isAdmin ? `<button type="button" class="c-btn c-btn--ghost c-btn--sm" id="btn-consensus-batch">${t('data.consensusBatchBtn')}</button><button type="button" class="c-btn c-btn--ghost c-btn--sm" id="btn-breakers-reset">${t('data.breakersResetBtn')}</button><button type="button" class="c-btn c-btn--ghost c-btn--sm" id="btn-cache-prune">${t('data.fabricPruneBtn')}</button>` : ''}
          </div>
        </div>
        <p class="t-micro" style="margin:4px 0 4px;">${t('data.capacityIntro', { providers: cap.providers?.total || 0, zero: cap.providers?.zero_key || 0, free: cap.providers?.free_key || 0, breakers: cap.breakers?.total || 0, open: cap.breakers?.open || 0, conc: cap.processing?.backfill_concurrency_default || 4, chunk: cap.processing?.bulk_chunk_size || 500, dbmb: fmt((cap.database?.approx_bytes || 0) / 1048576, 2), mode: esc(String(cap.database?.journal_mode || 'wal').toUpperCase()) })}</p>
        <p class="t-micro" style="margin:0 0 8px;">${t('data.fabricIntro', { total: fabric.total_providers || 0, zero: fabric.zero_key_count || 0, free: fabric.free_key_count || 0, hits: fabric.cache?.total_hits || 0, entries: fabric.cache?.entries || 0, kb: fmt((fabric.cache?.total_bytes || 0) / 1024, 1), expired: fabric.cache?.expired_entries || 0, coalesced: fabric.cache?.coalesced_hits || 0, retries: fabric.cache?.retries_executed || 0, stale: fabric.cache?.stale_fallbacks || 0 })}</p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('data.fabricTitle')}"><table class="c-table">
          <thead><tr><th>${t('data.fabricColProvider')}</th><th>${t('data.fabricColTier')}</th><th class="is-num">${t('data.fabricColScore')}</th><th class="is-num">${t('data.fabricColLatency')}</th><th>${t('data.fabricColQuota')}</th><th>${t('data.fabricColBreaker')}</th></tr></thead>
          <tbody>${(fabric.providers || []).map((p) => {
            const qParts = [];
            if (p.quota?.minute_limit) qParts.push(`${p.quota.minute_used}/${p.quota.minute_limit}m`);
            if (p.quota?.hour_limit) qParts.push(`${p.quota.hour_used}/${p.quota.hour_limit}h`);
            if (p.quota?.day_limit) qParts.push(`${p.quota.day_used}/${p.quota.day_limit}d`);
            const qText = qParts.length ? `${qParts.join(' · ')} (${t('data.fabricHeadroom', { pct: fmt(p.quota.headroom_pct, 0) })})` : t('common.dash');
            return `<tr>
              <td>${esc(p.name)}</td>
              <td><span class="c-chip ${p.auth_type === 'api_key' ? 'c-chip--warn' : 'c-chip--up'}">${p.auth_type === 'api_key' ? t('data.fabricTierFreeKey') : t('data.fabricTierKeyless')}</span></td>
              <td class="is-num">${p.reliability_score === null ? `<span class="c-chip c-chip--missing">${t('data.fabricNotCalled')}</span>` : `<span class="c-chip ${scoreChipClass(p.reliability_score)}" title="${t('data.fabricCalls', { n: fmt(p.requests_total, 0) })}">${p.reliability_score}/100</span>`}</td>
              <td class="is-num t-micro">${p.ewma_latency_ms !== null ? `${fmt(p.ewma_latency_ms, 0)} ms` : t('common.dash')} / ${p.cache_304_rate_pct === null ? t('common.dash') : `${p.cache_304_rate_pct}%`}</td>
              <td class="t-micro">${esc(qText)}</td>
              <td><span class="c-chip ${p.breaker_state === 'CLOSED' ? 'c-chip--up' : p.breaker_state === 'OPEN' ? 'c-chip--down' : 'c-chip--warn'}">${t(`data.breaker.${p.breaker_state}`)}</span></td>
            </tr>`;
          }).join('')}</tbody></table></div>
      </section>
      <section class="c-card" aria-labelledby="data-features-title">
        <h2 id="data-features-title">${t('data.featuresTitle')}</h2>
        <p style="margin:0 0 8px;"><span class="c-chip ${regimeChipClass(featPack.regime)}">${macroRegime(featPack.regime)}</span> <span class="t-micro">${t('data.featuresCoverage', { obs: featPack.observed_count || 0, total: featPack.total_features || 0, pct: fmt(featPack.coverage_pct || 0, 0) })}</span></p>
        ${featEntries.length ? `<div style="display:grid;gap:8px;grid-template-columns:repeat(auto-fill,minmax(175px,1fr));">${featEntries.map(([k, v]) => `<div style="border:1px solid var(--line-base);border-radius:6px;padding:8px;">
          <div class="t-micro">${t(`data.feat.${k}`)}</div>
          <div style="font-size:15px;font-weight:600;">${v ? `${fmt(v.value, v.unit === 'rate' ? 4 : v.unit === 'bps' ? 0 : 2)}${v.unit && v.unit !== 'rate' && v.unit !== 'index' ? ` ${esc(v.unit)}` : ''}` : t('common.dash')}</div>
          <div class="t-micro">${v ? `${esc(v.period || '')}${v.kind === 'calculated' ? ` · ${t('data.macroCalculated')}` : ''}` : t('common.missing')}</div>
        </div>`).join('')}</div>` : `<p class="t-micro" style="margin:0;">${t('data.featuresEmpty')}</p>`}
      </section>
      <section class="c-card" aria-labelledby="data-consensus-title">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <h2 id="data-consensus-title" style="margin:0;">${t('data.consensusTitle')}</h2>
          ${isAdmin ? `<button type="button" class="c-btn c-btn--ghost c-btn--sm" id="btn-consensus-run">${t('data.consensusRunBtn')}</button>` : ''}
        </div>
        <p class="t-micro" style="margin:4px 0 8px;">${t('data.consensusHint')}</p>
        ${consensusRows.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('data.consensusTitle')}"><table class="c-table">
          <thead><tr><th>${t('data.consensusColTicker')}</th><th>${t('data.consensusColDate')}</th><th class="is-num">${t('data.consensusColClose')}</th><th class="is-num">${t('data.consensusColSpread')}</th><th class="is-num">${t('data.consensusColSources')}</th><th>${t('data.consensusColStatus')}</th></tr></thead>
          <tbody>${consensusRows.map((c) => `<tr>
            <td class="t-mono">${esc(c.ticker)}</td>
            <td>${esc(c.quote_date)}</td>
            <td class="is-num">${price(c.consensus_close)}</td>
            <td class="is-num">${fmt(c.spread_bps, 1)}</td>
            <td class="is-num">${c.valid_count}/${c.providers_count}</td>
            <td><span class="c-chip ${c.status === 'consensus' ? 'c-chip--up' : c.status === 'disputed' ? 'c-chip--down' : 'c-chip--warn'}">${t(`data.consensusStatus.${['consensus', 'single_source', 'disputed'].includes(c.status) ? c.status : 'single_source'}`)}</span></td>
          </tr>`).join('')}</tbody></table></div>` : `<p class="t-micro" style="margin:0;">${t('data.consensusEmpty')}</p>`}
      </section>
      <section class="c-card" aria-labelledby="data-diag-title">
        <h2 id="data-diag-title">${t('data.diagTitle')}</h2>
        <p class="t-micro" style="margin:0 0 8px;">${t('data.diagIntro', { ready: diag.summary?.algo_ready_count || 0, total: diag.summary?.watchlist_total || 0, score: fmt(diag.summary?.avg_readiness_score || 0, 1), stale: diag.summary?.stale_tickers || 0, splits: diag.summary?.tickers_with_splits || 0, ohlc: diag.summary?.tickers_with_ohlc_errors || 0 })}</p>
        ${diagRows.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('data.diagTitle')}"><table class="c-table">
          <thead><tr><th>${t('data.diagColTicker')}</th><th class="is-num">${t('data.diagColBars')}</th><th class="is-num">${t('data.diagColAge')}</th><th>${t('data.diagColIssues')}</th><th class="is-num">${t('data.diagColFund')}</th><th class="is-num">${t('data.diagColScore')}</th></tr></thead>
          <tbody>${diagRows.map((d) => {
            const flags = [];
            if (d.stale) flags.push(`<span class="c-chip c-chip--warn">${t('data.diagStale')}</span>`);
            if (d.ohlc_violations > 0) flags.push(`<span class="c-chip c-chip--down">${t('data.diagOhlc', { n: d.ohlc_violations })}</span>`);
            if (d.suspected_splits?.length) flags.push(`<span class="c-chip c-chip--warn">${t('data.diagSplit', { n: d.suspected_splits.length })}</span>`);
            return `<tr>
              <td class="t-mono">${esc(d.ticker)}</td>
              <td class="is-num">${d.bars}<br><span class="t-micro">${d.first_date ? `${esc(d.first_date)} → ${esc(d.last_date)}` : t('common.dash')}</span></td>
              <td class="is-num">${d.age_days !== null ? t('data.diagAge', { n: d.age_days }) : t('common.dash')}</td>
              <td>${flags.length ? flags.join(' ') : `<span class="c-chip c-chip--up">${t('data.diagOk')}</span>`}</td>
              <td class="is-num t-micro">${d.earnings_count} / ${d.dividends_count}</td>
              <td class="is-num"><span class="c-chip ${scoreChipClass(d.readiness_score)}">${d.readiness_score}/100</span></td>
            </tr>`;
          }).join('')}</tbody></table></div>` : `<p class="t-micro" style="margin:0;">${t('data.diagEmpty')}</p>`}
      </section>
      <section class="c-card" aria-labelledby="data-quality-title">
        <h2 id="data-quality-title">${t('data.qualityTitle')}</h2>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('data.qualityTitle')}"><table class="c-table">
          <thead><tr><th>${t('data.colDataset')}</th><th class="is-num">${t('data.colTotal')}</th><th class="is-num">${t('data.colEligible')}</th><th class="is-num">${t('data.colExcluded')}</th><th>${t('data.colLatest')}</th><th>${t('data.colSources')}</th></tr></thead>
          <tbody>${q.datasets.map((d) => `<tr>
            <td>${esc(d.label)}</td>
            <td class="is-num">${d.total}</td>
            <td class="is-num">${d.eligible}<br><span class="t-micro">${pct(d.eligible, d.total)}</span></td>
            <td class="is-num">${d.excluded.demo + d.excluded.unverified + d.excluded.blank_or_other}<br><span class="t-micro">${t('data.excludedDetail', { demo: d.excluded.demo, unverified: d.excluded.unverified })}</span></td>
            <td>${d.latest_eligible_date ? esc(dateFr(String(d.latest_eligible_date).slice(0, 10)) || d.latest_eligible_date) : t('common.missing')}</td>
            <td style="font-size:12px;">${d.top_sources.map((src) => `${sourceLabel(src.source)} (${src.rows})${src.eligible ? '' : ` <span class="c-chip c-chip--missing">${t('data.excludedChip')}</span>`}`).join('<br>') || t('common.dash')}</td>
          </tr>`).join('')}</tbody></table></div>
        ${q.notes.map((n) => `<p class="t-micro" style="margin:0;">${storedLabel(n)}</p>`).join('')}
      </section>
      <section class="c-card" aria-labelledby="data-sources-title">
        <h2 id="data-sources-title">${t('data.sourcesTitle')}</h2>
        <p class="t-micro" style="margin:0;">${t('data.mode', { mode: esc(q.sources.mode), overall: esc(q.sources.overall) })}</p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('data.sourcesTitle')}"><table class="c-table">
          <thead><tr><th>${t('data.colSource')}</th><th>${t('data.colState')}</th><th>${t('data.colLastSuccess')}</th><th class="is-num">${t('data.colFailures')}</th></tr></thead>
          <tbody>${Object.entries(q.sources.sources).map(([name, st]) => `<tr><td class="t-mono">${esc(name)}</td><td>${statusChip(st.status)}</td><td>${st.last_success_at ? esc(dateTimeFr(st.last_success_at) || st.last_success_at) : t('common.missing')}</td><td class="is-num">${Number.isFinite(st.consecutive_failures) ? st.consecutive_failures : t('common.dash')}</td></tr>`).join('')}</tbody></table></div>
      </section>
      <section class="c-card" aria-labelledby="data-macro-title">
        <h2 id="data-macro-title">${t('data.macroTitle')}</h2>
        ${macroRows.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('data.macroTitle')}"><table class="c-table">
          <thead><tr><th>${t('data.macroColIndicator')}</th><th class="is-num">${t('data.macroColValue')}</th><th>${t('data.macroColPeriod')}</th><th>${t('data.macroColSource')}</th></tr></thead>
          <tbody>${macroRows.map((m) => `<tr><td>${indicatorLabel(m.indicator)}${m.kind === 'calculated' ? ` <span class="c-chip c-chip--warn">${t('data.macroCalculated')}</span>` : ''}</td><td class="is-num">${fmt(m.value, m.unit === 'rate' ? 4 : 2)}${m.unit && m.unit !== 'rate' ? ` ${storedLabel(m.unit)}` : ''}</td><td>${esc(m.period)}</td><td class="t-micro">${esc(m.source || (m.sources || []).join(', '))}</td></tr>`).join('')}</tbody>
        </table></div>` : `<p class="t-micro" style="margin:0;">${t('data.macroEmpty')}</p>`}
      </section>
      <section class="c-card" aria-labelledby="data-watchlist-title">
        <h2 id="data-watchlist-title">${t('data.watchlistTitle')}</h2>
        <p class="t-micro" style="margin:0;">${t('data.watchlistHint')}</p>
        ${isAdmin ? `<form id="watchlist-add-form" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin:10px 0;">
          <label class="c-field">${t('data.watchlistTicker')} <input name="ticker" required maxlength="24" placeholder="AAPL" style="width:110px;"></label>
          <label class="c-field">${t('data.watchlistName')} <input name="name" required maxlength="120" placeholder="Apple Inc."></label>
          <label class="c-field">${t('data.watchlistSector')} <input name="sector" maxlength="80" placeholder="Technologie"></label>
          <button type="submit" class="c-btn c-btn--primary c-btn--sm">${t('data.watchlistAdd')}</button>
        </form>` : ''}
        ${watchlistStocks(companiesRes, isAdmin)}
      </section>
      <section class="c-card" aria-labelledby="data-export-title">
        <h2 id="data-export-title">${t('data.exportTitle')}</h2>
        <p class="t-micro" style="margin:0;">${t('data.exportHint')}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
          ${[['quotes', 'data.exportQuotes'], ['dividends', 'data.exportDividends'], ['earnings', 'data.exportEarnings'], ['macro', 'data.exportMacro'], ['news', 'data.exportNews']].map(([ds, lbl]) => `
            <a href="/api/v1/data/export?dataset=${ds}&amp;format=csv" class="c-btn c-btn--ghost c-btn--sm" download="aegis-${ds}.csv">${t(lbl)} (CSV)</a>
            <a href="/api/v1/data/export?dataset=${ds}&amp;format=json" class="c-btn c-btn--ghost c-btn--sm" target="_blank" rel="noopener noreferrer">${t(lbl)} (JSON)</a>
          `).join('')}
        </div>
      </section>
      ${isAdmin ? '<section id="providers" class="c-card" aria-labelledby="providers-title"></section>'
        : `<section class="c-card"><h2>${t('providers.title')}</h2><p>${t('data.providersAdminOnly')}</p><a href="/admin" data-link class="c-btn c-btn--ghost">${t('nav.adminConsole')}</a></section>`}
    </section>`;
    if (isAdmin) {
      document.getElementById('btn-consensus-batch')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        btn.disabled = true;
        try {
          const out = await api('/api/v1/data/consensus/batch', { method: 'POST', body: JSON.stringify({ concurrency: 4 }) });
          const st = out.throughput || {};
          notify(t('data.consensusBatchDone', { ok: st.succeeded || 0, total: st.total || 0, rps: fmt(st.items_per_sec || 0, 1), peak: st.peak_concurrency || 1 }), 'ok');
          await again();
        } catch (err) {
          notify(err.message, 'error');
          btn.disabled = false;
        }
      });
      document.getElementById('btn-breakers-reset')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        btn.disabled = true;
        try {
          const out = await api('/api/v1/data/breakers/reset', { method: 'POST', body: '{}' });
          notify(t('data.breakersResetDone', { n: (out.reset || []).length }), 'ok');
          await again();
        } catch (err) {
          notify(err.message, 'error');
          btn.disabled = false;
        }
      });
      document.getElementById('btn-cache-prune')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        btn.disabled = true;
        try {
          const out = await api('/api/v1/data/cache/prune', { method: 'POST', body: '{}' });
          const removed = (out.cache?.deleted_expired || 0) + (out.cache?.deleted_overflow || 0);
          notify(t('data.fabricPruneDone', { cache: removed, obs: out.observations_deleted || 0 }), 'ok');
          await again();
        } catch (err) {
          notify(err.message, 'error');
          btn.disabled = false;
        }
      });
      document.getElementById('btn-consensus-run')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        btn.disabled = true;
        btn.textContent = t('data.consensusRunning');
        try {
          const out = await api('/api/v1/data/consensus/run', { method: 'POST', body: '{}' });
          notify(t('data.consensusDone', { n: (out.results || []).length }), 'ok');
          await again();
        } catch (err) {
          notify(err.message, 'error');
          btn.disabled = false;
          btn.textContent = t('data.consensusRunBtn');
        }
      });
      document.getElementById('watchlist-add-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const f = new FormData(ev.currentTarget);
        const ticker = String(f.get('ticker') || '').trim().toUpperCase();
        try {
          await api('/api/v1/companies', { method: 'POST', body: JSON.stringify({ ticker, name: f.get('name'), sector: f.get('sector') || 'Autre', watchlist: true }) });
          notify(t('data.watchlistSaved', { ticker }), 'ok');
          await again();
        } catch (err) { notify(err.message, 'error'); }
      });
      root.querySelectorAll('[data-wl-toggle]').forEach((btn) => btn.addEventListener('click', async () => {
        try {
          await api(`/api/v1/companies/${encodeURIComponent(btn.dataset.wlToggle)}/watchlist`, { method: 'POST', body: JSON.stringify({ watchlist: btn.dataset.wl !== '1' }) });
          await again();
        } catch (err) { notify(err.message, 'error'); }
      }));
      mountProviders(document.getElementById('providers'));
    }
  }

  /**
   * Assistant de stratégie (mode déterministe) : idée → compréhension, données vérifiées, configuration,
   * manques et actions proposées. Rien n'est exécuté sans confirmation explicite.
   */
