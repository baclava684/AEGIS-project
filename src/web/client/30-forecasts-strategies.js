// Fragment du client SPA — Registre public, prévisions, recommandations, stratégies (balayage), calendrier.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  // ---------------------------------------------------------------------------
  // Prévisions, recommandations, stratégies, calendrier, Discord, rapports, santé
  // ---------------------------------------------------------------------------
  /** Carte de validation walk-forward : qualité mesurée du modèle sur l'historique réel. */
  function walkForwardCard(v) {
    if (!v) return `<section class="c-card" aria-labelledby="wf-title"><h2 id="wf-title">${t('wf.title')}</h2><p>${t('wf.none')}</p></section>`;
    const pct = (x) => (x === null || x === undefined ? t('common.missing') : `${fmt(x * 100, 1)} %`);
    const num = (x, d = 3) => (x === null || x === undefined ? t('common.missing') : fmt(x, d));
    const s = v.details?.summary || {};
    return `<section class="c-card" aria-labelledby="wf-title">
      <h2 id="wf-title">${t('wf.title')}</h2>
      <p class="t-micro">${t('wf.intro', { n: v.n, tickers: v.tickers, date: esc(dateTimeFr(v.created) || v.created), neff: num(s.effective_sample_size, 0) })}</p>
      <div class="c-grid-4">
        <div><div class="c-card__label">${t('wf.coverage')}</div><div class="c-card__value">${pct(v.coverage_p10_p90)}</div><div class="t-micro">${t('wf.coverageTarget')}</div></div>
        <div><div class="c-card__label">${t('wf.bss')}</div><div class="c-card__value ${v.brier_skill_score < 0 ? 't-down' : 't-up'}">${num(v.brier_skill_score)}</div><div class="t-micro">${v.brier_skill_score < 0 ? t('wf.noSkill') : t('wf.skill')}</div></div>
        <div><div class="c-card__label">${t('wf.pinball')}</div><div class="c-card__value">${num(v.pinball_mean, 4)}</div><div class="t-micro">${t('forecasts.lowerIsBetter')}</div></div>
        <div><div class="c-card__label">${t('wf.scale')}</div><div class="c-card__value">${num(v.interval_scale, 2)}</div><div class="t-micro">${t('wf.bias', { bias: pct(v.location_bias) })}</div></div>
      </div>
      <p class="t-micro">${t('wf.method')}</p>
    </section>`;
  }

  async function renderRegistry() {
    const record = await api('/api/v1/track-record');
    const missing = t('common.missing');
    const share = (x) => (x === null || x === undefined ? missing : `${fmt(x * 100, 1)} %`);
    const ci = (pair) => (Array.isArray(pair) ? `<br><span class="t-micro">${t('registry.ci', { lo: fmt(pair[0] * 100, 1), hi: fmt(pair[1] * 100, 1) })}</span>` : '');
    const verdictChip = (v) => (v ? `<span class="c-chip ${v === 'conforme' ? 'c-chip--up' : 'c-chip--warn'}">${t(`registry.verdict.${v}`)}</span>` : missing);
    const statsRows = (byHorizon) => Object.entries(byHorizon).map(([h, s]) => `<tr>
        <td>${esc(h)}</td>
        <td class="is-num" data-value="${s.n}">${fmt(s.n, 0)}</td>
        <td class="is-num" data-value="${s.band ? s.band.coverage : ''}">${s.band ? `${share(s.band.coverage)}${ci(s.band.coverage_ci95)}` : missing}</td>
        <td class="is-num" data-value="${s.band ? `${s.band.below_p10} / ${s.band.above_p90}` : ''}">${s.band ? `${share(s.band.below_p10)} / ${share(s.band.above_p90)}` : missing}</td>
        <td>${s.band ? verdictChip(s.band.verdict) : missing}</td>
        <td class="is-num" data-value="${s.direction ? s.direction.hit_rate : ''}">${s.direction ? `${share(s.direction.hit_rate)}${ci(s.direction.hit_rate_ci95)}` : missing}</td>
        <td class="is-num" data-value="${s.direction ? s.direction.best_constant_rule : ''}">${s.direction ? `${share(s.direction.best_constant_rule)}<br><span class="t-micro">${t(`registry.rule.${s.direction.best_constant_rule_label}`)}</span>` : missing}</td>
        <td class="is-num" data-value="${s.direction ? s.direction.balanced_accuracy : ''}">${s.direction ? share(s.direction.balanced_accuracy) : missing}</td>
      </tr>`).join('');
    const statsTable = (caption, byHorizon) => `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${esc(caption)}"><table class="c-table"><caption class="t-micro" style="text-align:left;padding:8px 12px;">${esc(caption)} ${t('registry.captionKey')}</caption>
      <thead><tr><th>${t('registry.colHorizon')}</th><th class="is-num">${t('registry.colN')}</th><th class="is-num">${t('registry.colCoverage')}</th><th class="is-num">${t('registry.colOutside')}</th><th>${t('registry.colVerdict')}</th><th class="is-num">${t('registry.colHit')}</th><th class="is-num">${t('registry.colConstant')}</th><th class="is-num">${t('registry.colBalanced')}</th></tr></thead>
      <tbody>${statsRows(byHorizon) || `<tr><td colspan="8">${t('registry.noData')}</td></tr>`}</tbody></table></div>`;
    const live = record.live;
    const gate = record.directional_call;
    root.innerHTML = `<div style="display:grid;gap:20px;">
      <h1>${t('registry.title')}</h1>
      <p style="max-width:80ch;">${t('registry.intro')}</p>
      <section class="c-card" aria-labelledby="registry-direction">
        <h2 id="registry-direction">${t('registry.directionTitle')}</h2>
        <p><span class="c-chip ${gate.validated ? 'c-chip--up' : 'c-chip--warn'}">${gate.validated ? t('registry.directionValidated') : t('registry.directionNotValidated')}</span></p>
        <p class="t-micro">${gate.validated ? t('registry.directionSummaryValidated') : t('registry.directionSummary')} · ${esc(gate.decision)} · <code>${esc(gate.report)}</code></p>
      </section>
      <section class="c-card" aria-labelledby="registry-live">
        <h2 id="registry-live">${t('registry.liveTitle')}</h2>
        <div class="c-grid-4">
          <div><div class="c-card__label">${t('registry.published')}</div><div class="c-card__value">${live.published}</div></div>
          <div><div class="c-card__label">${t('registry.open')}</div><div class="c-card__value">${live.open}</div></div>
          <div><div class="c-card__label">${t('registry.resolvedVerified')}</div><div class="c-card__value">${live.resolved_verified}</div></div>
          <div><div class="c-card__label">${t('registry.resolvedUnverified')}</div><div class="c-card__value">${live.resolved_unverified}</div><div class="t-micro">${t('registry.unverifiedNote')}</div></div>
        </div>
        ${live.resolved_verified ? statsTable(t('registry.liveCaption'), live.by_horizon) : `<p>${t('registry.liveEmpty')}</p>`}
        <div style="margin-top:12px;"><h3 style="margin:0;font-size:15px;">${t('registry.fingerprintTitle')}</h3>
          <p class="t-micro">${t('registry.fingerprintHelp', { n: live.fingerprint.count, fields: esc(live.fingerprint.fields.join(', ')) })}</p>
          <p><code style="word-break:break-all;">${esc(live.fingerprint.head)}</code></p>
        </div>
      </section>
      ${live.recent.length ? `<section class="c-card" aria-labelledby="registry-recent">
        <h2 id="registry-recent">${t('registry.recentTitle')}</h2>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('registry.recentTitle')}"><table class="c-table">
          <thead><tr><th>${t('registry.colTicker')}</th><th>${t('registry.colHorizon')}</th><th>${t('registry.colIssued')}</th><th class="is-num">P10</th><th class="is-num">P50</th><th class="is-num">P90</th><th class="is-num">${t('registry.colOutcome')}</th><th>${t('registry.colBand')}</th></tr></thead>
          <tbody>${live.recent.map((r) => `<tr><td><a href="/analyses/${encodeURIComponent(r.ticker)}" data-link>${esc(r.ticker)}</a></td><td>${esc(r.horizon)}</td>
            <td>${esc(dateFr(r.issued_at) || r.issued_at)}<br><span class="t-micro">→ ${esc(dateFr(r.outcome_date) || r.outcome_date || '')}</span></td>
            <td class="is-num" data-value="${r.p10}">${fmt(r.p10, 2)}</td><td class="is-num" data-value="${r.p50}">${fmt(r.p50, 2)}</td><td class="is-num" data-value="${r.p90}">${fmt(r.p90, 2)}</td>
            <td class="is-num" data-value="${r.outcome_price}">${fmt(r.outcome_price, 2)}</td>
            <td><span class="c-chip ${r.side === 'inside' ? 'c-chip--up' : 'c-chip--warn'}">${t(`registry.side.${r.side}`)}</span></td></tr>`).join('')}</tbody></table></div>
      </section>` : ''}
      <section class="c-card" aria-labelledby="registry-replay">
        <h2 id="registry-replay">${t('registry.replayTitle')}</h2>
        <p class="t-micro">${t('registry.replayNote')} · ${esc(record.replay.model_version)}</p>
        ${statsTable(t('registry.replayCaption'), record.replay.by_horizon)}
      </section>
      <p class="t-micro">${t('registry.methodNote')}</p>
    </div>`;
  }

  async function renderPrevisions() {
    const [data, validation] = await Promise.all([api('/api/v1/forecasts?limit=200'), api('/api/v1/model/validation').catch(() => ({ validation: null }))]);
    const sc = data.scorecard;
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        <h1>${t('forecasts.title')}</h1>
        <div class="c-grid-4">
          <div class="c-card"><div class="c-card__label">${t('forecasts.resolved')}</div><div class="c-card__value">${sc.n_resolved}</div><div class="t-micro">${t('dashboard.attested')} : ${sc.n_verified} · ${t('dashboard.excluded')} : ${sc.n_unverified}</div></div>
          <div class="c-card"><div class="c-card__label">${t('forecasts.hitRate')}</div><div class="c-card__value">${sc.hit_rate !== null ? `${fmt(sc.hit_rate, 1)} %` : t('common.missing')}</div><div class="t-micro"><a href="/registre" data-link>${t('forecasts.hitRateCaveat')}</a></div></div>
          <div class="c-card"><div class="c-card__label">${t('forecasts.brierMean')}</div><div class="c-card__value t-accent">${sc.brier_mean !== null ? fmt(sc.brier_mean, 3) : t('common.missing')}</div></div>
          <div class="c-card"><div class="c-card__label">${t('forecasts.coverage')}</div><div class="c-card__value">${sc.coverage_p10_p90 !== null ? `${fmt(sc.coverage_p10_p90, 1)} %` : t('common.missing')}</div></div>
        </div>
        <div class="c-grid-3">
          <div class="c-card"><div class="c-card__label">${t('forecasts.logLoss')}</div><div class="c-card__value">${sc.log_loss_mean !== null && sc.log_loss_mean !== undefined ? fmt(sc.log_loss_mean, 3) : t('common.missing')}</div><div class="t-micro">${t('forecasts.lowerIsBetter')}</div></div>
          <div class="c-card"><div class="c-card__label">${t('forecasts.brierSkill')}</div><div class="c-card__value">${sc.brier_skill_score !== null && sc.brier_skill_score !== undefined ? fmt(sc.brier_skill_score, 3) : t('common.missing')}</div><div class="t-micro">${t('forecasts.baseRate')}</div></div>
          <div class="c-card"><div class="c-card__label">${t('forecasts.pinball')}</div><div class="c-card__value">${sc.interval_metrics?.pinball_p50 !== null && sc.interval_metrics?.pinball_p50 !== undefined ? fmt(sc.interval_metrics.pinball_p50, 3) : t('common.missing')}</div><div class="t-micro">${t('forecasts.normalizedLoss')}</div></div>
        </div>
        ${walkForwardCard(validation.validation)}
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
          <table class="c-table">
            <thead><tr><th>${t('forecasts.issued')}</th><th>${t('dashboard.ticker')}</th><th>${t('forecasts.horizon')}</th><th class="is-num">${t('forecasts.reference')}</th><th class="is-num">${t('analyses.p50')}</th><th>${t('forecasts.model')}</th><th class="is-num">${t('forecasts.realized')}</th><th class="is-num">${t('forecasts.errorPct')}</th><th class="is-num">${t('forecasts.brier')}</th><th>${t('common.status')}</th></tr></thead>
            <tbody>
              ${data.forecasts.map((f) => `<tr>
                <td class="t-mono">${esc(String(f.issued_at).slice(0, 10))}</td>
                <td class="t-mono"><a href="/analyses/${encodeURIComponent(f.ticker)}" data-link style="color:var(--accent);">${esc(f.ticker)}</a></td>
                <td class="t-mono">${esc(f.horizon)}</td>
                <td class="is-num">${fmt(f.reference_price)}</td>
                <td class="is-num t-accent">${fmt(f.p50)}</td>
                <td class="t-micro">${f.model ? `${esc(String(f.model.version || t('common.dash')))} · ν ${f.model.degrees_of_freedom ?? t('common.dash')} · ${esc(String(f.model.calibration_scope || t('common.dash')))}` : t('common.dash')}</td>
                <td class="is-num">${f.outcome_price !== null ? `${fmt(f.outcome_price)}<br><span class="t-micro">${f.outcome_verified ? t('forecasts.attested') : t('forecasts.unverified')}</span>` : t('common.missing')}</td>
                <td class="is-num">${f.error_pct !== null ? `${fmt(f.error_pct, 1)} %` : t('common.dash')}</td>
                <td class="is-num">${f.outcome_verified && f.brier !== null ? fmt(f.brier, 3) : t('common.dash')}</td>
                <td><span class="c-chip ${f.status === 'open' ? 'c-chip--estimation' : 'c-chip--fait'}">${esc(f.status)}</span>${reviewChip(f)}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <p class="t-micro">${t('forecasts.pagination', { total: data.pagination.total, limit: data.pagination.limit })}</p>
      </div>`;
  }

  async function renderRecommendations() {
    const data = await api('/api/v1/recommendations?limit=200');
    const groups = { acheter: [], conserver: [], vendre: [], surveiller: [] };
    for (const r of data.recommendations) (groups[r.action] || groups.conserver).push(r);
    const col = (title, items, cls) => `
      <div style="display:grid;gap:12px;align-content:start;">
        <div class="t-micro ${cls}">${title} (${items.length})</div>
        ${items.map((r) => `
          <article class="c-card">
            <div class="c-card__label"><a href="/analyses/${encodeURIComponent(r.ticker)}" data-link style="color:var(--accent);text-decoration:none;">${esc(r.ticker)}</a><span>${t('recommendations.conviction', { n: fmt(r.conviction) })}</span></div>
            <p style="font-size:13.5px;color:var(--text-hi);">${esc(r.thesis)}</p>
            <div class="t-micro">${t('recommendations.invalidation', { x: esc(r.invalidation_level) })}</div>
            <div class="t-micro">${t('recommendations.reviewDue', { date: esc(r.review_date) })}</div>
          </article>`).join('') || `<div class="c-card"><span class="t-micro">${t('common.noRows')}</span></div>`}
      </div>`;
    root.innerHTML = `<div style="display:grid;gap:20px;"><h1>${t('recommendations.title')}</h1><div class="c-grid-3">${col(t('recommendations.buy'), groups.acheter, 't-up')}${col(t('recommendations.hold'), [...groups.conserver, ...groups.surveiller], 't-accent')}${col(t('recommendations.sell'), groups.vendre, 't-down')}</div></div>`;
  }

  async function renderStrategies() {
    const data = await api('/api/v1/strategies');
    root.innerHTML = `
      <div style="display:grid;gap:22px;">
        ${pageHeader(t('strategies.kicker'), t('strategies.title'))}
        ${strategySubnav('/strategies')}
        <p class="t-micro">${t('strategies.intro')}</p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
          <table class="c-table">
            <thead><tr><th>${t('strategies.column')}</th><th>${t('strategies.author')}</th><th>${t('strategies.status')}</th><th class="is-num">${t('strategies.cagr')}</th><th class="is-num">${t('strategies.volatility')}</th><th class="is-num">${t('strategies.sharpe')}</th><th class="is-num">${t('strategies.maxDrawdown')}</th><th class="is-num">${t('strategies.dividendYield')}</th><th>${t('sweep.column')}</th></tr></thead>
            <tbody>
              ${data.strategies.map((s) => `<tr>
                <td><strong>${esc(s.name)}</strong><br><span class="t-micro">${esc(s.methodology?.label || t('common.missing'))} · ${esc(s.period || t('strategies.periodUnknown'))}${s.methodology?.demo_data ? ` · ${t('strategies.demoData')}` : ''}${s.methodology?.selection_unverified_data ? ` · ${t('strategies.provenance')}` : ''}${s.methodology?.selection_missing_volatility?.length ? ` · ${t('strategies.selectionRisk')}` : ''}</span><br><span class="t-micro">${esc(String(s.thesis || '').slice(0, 90))}</span></td>
                <td><span class="c-chip ${s.author === 'engine' ? 'c-chip--estimation' : 'c-chip--fait'}">${esc(s.author)}</span></td>
                <td class="t-mono">${storedLabel(s.status)}</td>
                <td class="is-num t-up">${s.cagr !== null ? `${fmt(s.cagr, 1)} %` : t('common.missing')}</td>
                <td class="is-num">${s.volatility !== null ? `${fmt(s.volatility, 1)} %` : t('common.missing')}</td>
                <td class="is-num t-accent">${s.sharpe !== null ? fmt(s.sharpe, 2) : t('common.missing')}</td>
                <td class="is-num t-down">${s.max_drawdown !== null ? `${fmt(s.max_drawdown, 1)} %` : t('common.missing')}</td>
                <td class="is-num">${s.dividend_yield !== null ? `${fmt(s.dividend_yield, 1)} %` : t('common.missing')}</td>
                <td><button type="button" class="c-btn c-btn--ghost c-btn--sm" data-sweep="${esc(s.slug)}" aria-label="${esc(t('sweep.runAria', { name: s.name }))}">${t('sweep.run')}</button></td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <section id="sweep-panel" class="c-card" aria-live="polite" hidden></section>

        <form class="c-card" id="live-strat-form">
          <div class="c-card__label">${t('strategies.formTitle')}</div>
          <div class="c-grid-4">
            <div class="c-field"><label for="ls-name">${t('strategies.name')}</label><input id="ls-name" placeholder="${t('strategies.namePlaceholder')}"></div>
            ${choiceGroup({ name: 'risk', id: 'ls-risk', label: t('strategies.risk'), selected: 'moderee', options: [{ value: 'faible', label: t('strategies.riskLow') }, { value: 'moderee', label: t('strategies.riskModerate') }, { value: 'elevee', label: t('strategies.riskHigh') }] })}
            <div class="c-field"><label for="ls-dd">${t('strategies.maxDrawdownLabel')}</label><input id="ls-dd" type="number" min="5" max="35" value="15"></div>
            <div class="c-field"><label for="ls-yield">${t('strategies.dividendShareLabel')}</label><input id="ls-yield" type="number" min="0" max="100" value="50"></div>
          </div>
          <div style="display:flex;justify-content:flex-end;">
            <button type="submit" class="c-btn c-btn--primary c-btn--sm">${t('strategies.submit')}</button>
          </div>
        </form>
      </div>`;

    const sweepPanel = document.getElementById('sweep-panel');
    const diffCell = (cmp) => {
      if (!cmp || cmp.difference === null || cmp.difference === undefined) return t('common.missing');
      const chip = cmp.distinguishable ? (cmp.difference > 0 ? 'c-chip--up' : 'c-chip--down') : 'c-chip--missing';
      return `${fmt(cmp.difference, 3)}<br><span class="t-micro">[${fmt(cmp.ci95[0], 3)} ; ${fmt(cmp.ci95[1], 3)}]</span> <span class="c-chip ${chip}">${cmp.distinguishable ? t('sweep.distinguishable') : t('sweep.noise')}</span>`;
    };
    const metricPct = (v) => (v === null || v === undefined ? t('common.missing') : `${fmt(v, 1)} %`);
    root.querySelectorAll('[data-sweep]').forEach((button) => button.addEventListener('click', async () => {
      sweepPanel.hidden = false;
      sweepPanel.innerHTML = `<p>${t('sweep.running')}</p>`;
      try {
        const { strategy, sweep } = await api(`/api/v1/strategies/${encodeURIComponent(button.dataset.sweep)}/sweep`);
        if (sweep.status !== 'calculated') {
          sweepPanel.innerHTML = `<h2>${t('sweep.title', { name: esc(strategy.name) })}</h2><p>${t('sweep.insufficient')}</p>`;
          return;
        }
        const v = sweep.verdict;
        const baseline = sweep.baselines[String(sweep.grid.costs_bps[0])];
        sweepPanel.innerHTML = `<h2>${t('sweep.title', { name: esc(strategy.name) })}</h2>
          <p class="t-micro">${esc(sweep.period)} · ${t('sweep.meta', { n: fmt(sweep.observations, 0), configs: v.configs_tested, samples: sweep.bootstrap.samples })}</p>
          <p><span class="c-chip ${v.beats_buy_and_hold ? 'c-chip--up' : 'c-chip--warn'}">${v.beats_buy_and_hold ? t('sweep.beatsBh') : t('sweep.notBeatsBh')}</span>
            <span class="c-chip ${v.beats_equal_weight ? 'c-chip--up' : 'c-chip--warn'}">${v.beats_equal_weight ? t('sweep.beatsEw') : t('sweep.notBeatsEw')}</span></p>
          <p class="t-micro">${t('sweep.deflated', { p: v.deflated_sharpe_probability === null ? '—' : fmt(v.deflated_sharpe_probability * 100, 1), pbo: v.pbo === null ? '—' : fmt(v.pbo * 100, 1), best: esc(v.best_config || '—') })}</p>
          <p class="t-micro">${t('sweep.baselines', { bhSharpe: fmt(baseline.buy_and_hold.sharpe, 3), bhReturn: metricPct(baseline.buy_and_hold.total_return_pct), ewSharpe: fmt(baseline.equal_weight_monthly.sharpe, 3), ewReturn: metricPct(baseline.equal_weight_monthly.total_return_pct), cost: sweep.grid.costs_bps[0] })}</p>
          <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('sweep.tableAria')}"><table class="c-table">
            <thead><tr><th>${t('sweep.colConfig')}</th><th class="is-num">${t('strategies.sharpe')}</th><th class="is-num">${t('sweep.colReturn')}</th><th class="is-num">${t('strategies.maxDrawdown')}</th><th class="is-num">${t('sweep.colTurnover')}</th><th class="is-num">${t('sweep.colVsBh')}</th><th class="is-num">${t('sweep.colVsEw')}</th></tr></thead>
            <tbody>${sweep.configs.map((c) => `<tr>
              <td>${t(`sweep.rebalance.${c.rebalance}`)}<br><span class="t-micro">${t('sweep.cost', { bps: c.cost_bps })}</span></td>
              <td class="is-num" data-value="${c.metrics.sharpe ?? ''}">${c.metrics.sharpe === null ? t('common.missing') : fmt(c.metrics.sharpe, 3)}</td>
              <td class="is-num" data-value="${c.metrics.total_return_pct ?? ''}">${metricPct(c.metrics.total_return_pct)}</td>
              <td class="is-num" data-value="${c.metrics.max_drawdown_pct ?? ''}">${metricPct(c.metrics.max_drawdown_pct)}</td>
              <td class="is-num" data-value="${c.metrics.turnover_pct ?? ''}">${metricPct(c.metrics.turnover_pct)}</td>
              <td class="is-num" data-value="${c.vs_buy_and_hold?.difference ?? ''}">${c.rebalance === 'none' ? t('sweep.reference') : diffCell(c.vs_buy_and_hold)}</td>
              <td class="is-num" data-value="${c.vs_equal_weight?.difference ?? ''}">${diffCell(c.vs_equal_weight)}</td>
            </tr>`).join('')}</tbody></table></div>
          <ul class="t-micro">${sweep.limitations.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`;
        sweepPanel.scrollIntoView({ block: 'start', behavior: 'auto' });
      } catch (err) {
        sweepPanel.innerHTML = `<p>${esc(err.message)}</p>`;
      }
    }));

    document.getElementById('live-strat-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/v1/strategies/propose', {
          method: 'POST',
          body: JSON.stringify({
            name: document.getElementById('ls-name').value || null,
            risk_level: choiceValue(document.getElementById('live-strat-form'), 'risk'),
            max_drawdown_pct: num(document.getElementById('ls-dd').value),
            yield_ratio: num(document.getElementById('ls-yield').value),
          }),
        });
        notify(t('strategies.saved'), 'ok');
        await renderStrategies();
      } catch (err) {
        notify(err.message, 'error');
      }
    });
  }

  async function renderCalendar() {
    const data = await api('/api/v1/calendar');
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        <h1>${t('calendar.title')}</h1>
        <p>${t('calendar.intro')}</p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
          <table class="c-table">
            <thead><tr><th>${t('dashboard.ticker')}</th><th>${t('calendar.fiscalYear')} / Type</th><th class="is-num">${t('calendar.amount')}</th><th class="is-num">${t('calendar.yield')}</th><th>${t('calendar.announcement')}</th><th>${t('calendar.exDate')}</th><th>${t('calendar.payment')}</th></tr></thead>
            <tbody>
              ${data.dividends.map((d) => `<tr>
                <td class="t-mono"><a href="/analyses/${encodeURIComponent(d.ticker)}" data-link style="color:var(--accent);">${esc(d.ticker)}</a></td>
                <td>${t('calendar.fiscalYear', { n: d.fiscal_year })} · ${storedLabel(d.label)}</td>
                <td class="is-num">${fmt(d.amount)} ${esc(d.currency)}</td>
                <td class="is-num">${d.yield_pct ? `${fmt(d.yield_pct)} %` : t('common.missing')}</td>
                <td class="t-mono">${esc(d.announce_date || t('common.na'))}</td>
                <td class="t-mono t-accent">${esc(d.ex_date || t('common.na'))}</td>
                <td class="t-mono t-up">${esc(d.pay_date || t('common.na'))}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <div class="c-grid-2">
          <div class="c-card">
            <div class="c-card__label">${t('calendar.earnings')}</div>
            ${data.earnings.map((e) => `<div style="font-size:13px;display:flex;justify-content:space-between;gap:10px;"><span class="t-mono">${esc(e.ticker)} · ${esc(e.period)}</span><span class="t-mono t-accent">${esc(e.date_publication)}</span></div>`).join('') || t('common.missing')}
          </div>
          <div class="c-card">
            <div class="c-card__label">${t('calendar.macro')}</div>
            ${data.macro.map((m) => `<div style="font-size:13px;"><span class="t-micro">${esc(m.date)} · ${t('calendar.severity')} ${esc(m.severity)}</span><p>${esc(m.title)}</p></div>`).join('') || t('common.missing')}
          </div>
        </div>
      </div>`;
  }

