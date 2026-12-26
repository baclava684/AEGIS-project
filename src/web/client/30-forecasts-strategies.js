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
      <p class="t-micro">${t('wf.intro', { n: fmt(v.n, 0), tickers: fmt(v.tickers, 0), date: esc(dateTimeFr(v.created) || v.created), size: s.effective_sample_size ? t('wf.size', { neff: fmt(s.effective_sample_size, 0) }) : '' })}</p>
      <div class="c-grid-4">
        <div><div class="c-card__label">${t('wf.coverage')}</div><div class="c-card__value">${pct(v.coverage_p10_p90)}</div><div class="t-micro">${t('wf.coverageTarget')}</div></div>
        <div><div class="c-card__label">${t('wf.bss')}</div><div class="c-card__value ${v.skill_demonstrated ? 't-up' : v.brier_skill_score < 0 ? 't-down' : ''}">${num(v.brier_skill_score)}</div><div class="t-micro">${v.skill_demonstrated ? t('wf.skill') : t('wf.noSkill')}</div></div>
        <div><div class="c-card__label">${t('wf.pinball')}</div><div class="c-card__value">${num(v.pinball_mean, 4)}</div><div class="t-micro">${t('forecasts.lowerIsBetter')}</div></div>
        <div><div class="c-card__label">${t('wf.scale')}</div><div class="c-card__value">${num(v.interval_scale, 2)}</div><div class="t-micro">${t('wf.bias', { bias: pct(v.location_bias) })}</div></div>
      </div>
      <p class="t-micro">${t('wf.method')}</p>
    </section>`;
  }

  /** Does the median do better than "the price will not move", and does it stay true month after month? */
  function errorByMonthCard(error) {
    if (!error?.by_month?.length) return '';
    const verdict = (m) => (!m.enough ? `<span class="t-micro">${t('forecasts.tooFew')}</span>` : `<span class="c-chip ${m.better ? 'c-chip--up' : 'c-chip--warn'}">${t(m.better ? 'forecasts.better' : 'forecasts.notBetter')}</span>`);
    return `<section class="c-card" aria-labelledby="err-title">
      <h2 id="err-title">${t('forecasts.errorTitle')}</h2>
      <p>${error.months_compared ? t('forecasts.errorStability', { better: error.months_better, months: error.months_compared }) : t('forecasts.errorNoMonth')}</p>
      <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('forecasts.errorTable')}">
        <table class="c-table">
          <thead><tr><th>${t('forecasts.month')}</th><th class="is-num">${t('forecasts.checked')}</th><th class="is-num">${t('forecasts.meanError')}</th><th class="is-num">${t('forecasts.noChange')}</th><th>${t('forecasts.comparison')}</th></tr></thead>
          <tbody>${[...error.by_month].reverse().map((m) => `<tr><td class="t-mono">${esc(m.month)}</td><td class="is-num">${fmt(m.n, 0)}</td><td class="is-num">${fmt(m.mean_error_pct, 1)} %</td><td class="is-num">${fmt(m.no_change_error_pct, 1)} %</td><td>${verdict(m)}</td></tr>`).join('')}</tbody>
        </table>
      </div>
      <p class="t-micro">${t('forecasts.errorCaveat')}</p>
    </section>`;
  }

  async function renderRegistry() {
    const record = await api('/api/v1/track-record');
    const missing = t('common.missing');
    const share = (x) => (x === null || x === undefined ? missing : `${fmt(x * 100, 1)} %`);
    const ci = (pair) => (Array.isArray(pair) ? `<br><span class="t-micro">${t('registry.ci', { lo: fmt(pair[0] * 100, 1), hi: fmt(pair[1] * 100, 1) })}</span>` : '');
    const verdictChip = (v) => (v ? `<span class="c-chip ${{ conforme: 'c-chip--up', trop_tot: 'c-chip--missing' }[v] || 'c-chip--warn'}">${t(`registry.verdict.${v}`)}</span>` : missing);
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
            <td class="is-num" data-value="${r.p10}">${price(r.p10)}</td><td class="is-num" data-value="${r.p50}">${price(r.p50)}</td><td class="is-num" data-value="${r.p90}">${price(r.p90)}</td>
            <td class="is-num" data-value="${r.outcome_price}">${price(r.outcome_price)}</td>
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

  const CALIBRATION_SCOPES = ['ticker_horizon', 'regime', 'global', 'walk_forward_universe'];
  /** What a forecast was calibrated on, in words: `ticker_horizon+walk_forward_universe` is the name of the engine. */
  const calibrationText = (scope) => (scope ? String(scope).split('+').map((part) => (CALIBRATION_SCOPES.includes(part) ? t(`forecasts.scope.${part}`) : esc(part))).join(', ') : t('common.dash'));

  /** The models of the forecasts shown and what each one was set on, said once: every line of the table repeated it. */
  const modelsUsed = (forecasts) => [...new Set(forecasts.filter((f) => f.model?.version).map((f) => t('forecasts.modelUsed', { version: esc(String(f.model.version)), scope: calibrationText(f.model.calibration_scope) })))].map((text) => `${text}<br>`).join('');

  async function renderPrevisions() {
    const [data, validation] = await Promise.all([api('/api/v1/forecasts?limit=200&view=list'), api('/api/v1/model/validation').catch(() => ({ validation: null }))]);
    const sc = data.scorecard; const severalModels = new Set(data.forecasts.map((f) => f.model?.version ?? null)).size > 1;
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        ${pageHeader(t('nav.g.quant'), t('forecasts.title'), `<a href="/registre" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.trackRecord')}</a>`)}
        ${strip([
          { k: t('forecasts.resolved'), v: sc.n_resolved, n: `${t('dashboard.attested')}${t('common.colon')}${sc.n_verified} · ${t('dashboard.excluded')}${t('common.colon')}${sc.n_unverified}` },
          { k: t('forecasts.hitRate'), v: sc.hit_rate !== null ? `${fmt(sc.hit_rate, 1)} %` : missingTag(), n: t('forecasts.hitRateCaveat') },
          { k: t('forecasts.brierMean'), v: sc.brier_mean !== null ? fmt(sc.brier_mean, 3) : missingTag() },
          { k: t('forecasts.coverage'), v: sc.coverage_p10_p90 !== null ? `${fmt(sc.coverage_p10_p90, 1)} %` : missingTag() },
          { k: t('forecasts.logLoss'), v: num(sc.log_loss_mean) !== null ? fmt(sc.log_loss_mean, 3) : missingTag(), n: t('forecasts.lowerIsBetter') },
          { k: t('forecasts.brierSkill'), v: num(sc.brier_skill_score) !== null ? fmt(sc.brier_skill_score, 3) : missingTag(), n: t('forecasts.baseRate') },
          { k: t('forecasts.meanError'), v: num(sc.median_error?.mean_error_pct) !== null ? `${fmt(sc.median_error.mean_error_pct, 1)} %` : missingTag(), n: num(sc.median_error?.no_change_error_pct) !== null ? t('forecasts.noChangeError', { error: fmt(sc.median_error.no_change_error_pct, 1) }) : '' },
        ])}
        ${errorByMonthCard(sc.median_error)}
        ${walkForwardCard(validation.validation)}
        ${data.forecasts.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
          <table class="c-table">
            <thead><tr><th>${t('forecasts.issued')}</th><th>${t('dashboard.ticker')}</th><th>${t('forecasts.horizon')}</th><th class="is-num">${t('forecasts.reference')}</th><th class="is-num">${t('analyses.p50')}</th><th class="is-num">${t('forecasts.range')}</th>${severalModels ? `<th>${t('forecasts.model')}</th>` : ''}<th class="is-num">${t('forecasts.realized')}</th><th class="is-num">${t('forecasts.errorPct')}</th><th class="is-num">${t('forecasts.brier')}</th><th>${t('common.status')}</th></tr></thead>
            <tbody>
              ${data.forecasts.map((f) => `<tr>
                <td class="t-mono" style="white-space:nowrap;">${esc(String(f.issued_at).slice(0, 10))}</td>
                <td class="t-mono"><a href="/analyses/${encodeURIComponent(f.ticker)}" data-link style="color:var(--accent);">${esc(f.ticker)}</a></td>
                <td class="t-mono">${esc(f.horizon)}</td>
                <td class="is-num">${price(f.reference_price)}</td>
                <td class="is-num t-accent">${price(f.p50)}</td>
                <td class="is-num" style="white-space:nowrap;">${num(f.p10) === null || num(f.p90) === null ? t('common.dash') : `${price(f.p10)} – ${price(f.p90)}`}</td>
                ${severalModels ? `<td class="t-micro">${esc(String(f.model?.version || t('common.dash')))}</td>` : ''}
                <td class="is-num">${f.outcome_price !== null ? `${price(f.outcome_price)}<br><span class="t-micro">${f.outcome_verified ? t('forecasts.attested') : t('forecasts.unverified')}</span>` : f.status === 'open' ? `<span class="t-micro">${t('forecasts.due', { date: dateFr(f.target_date) })}</span>` : t('common.missing')}</td>
                <td class="is-num">${f.error_pct !== null ? `${fmt(f.error_pct, 1)} %` : t('common.dash')}</td>
                <td class="is-num">${f.outcome_verified && f.brier !== null ? fmt(f.brier, 3) : t('common.dash')}</td>
                <td><span class="c-chip ${f.status === 'open' ? 'c-chip--estimation' : 'c-chip--fait'}">${storedLabel(f.status)}</span>${reviewChip(f)}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <p class="t-micro">${modelsUsed(data.forecasts)}${t('forecasts.pagination', { total: data.pagination.total, shown: data.forecasts.length })}</p>` : `<section class="c-panel">${emptyState(t('forecasts.none'), t('forecasts.noneHint'))}</section>`}
      </div>`;
  }

  async function renderRecommendations() {
    const [now, past] = await Promise.all([api('/api/v1/recommendations?current=1&limit=500'), api('/api/v1/recommendations?limit=200')]);
    const rows = now.recommendations;
    const current = new Set(rows.map((r) => r.id));
    const previous = past.recommendations.filter((r) => !current.has(r.id));
    const count = (...actions) => rows.filter((r) => actions.includes(r.action)).length;
    const TONE = { acheter: 'up', vendre: 'down' };
    const table = (list) => `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}"><table class="c-table">
        <thead><tr><th>${t('dashboard.ticker')}</th><th>${t('recommendations.dateCol')}</th><th>${t('dashboard.reco')}</th><th class="is-num">${t('recommendations.convictionCol')}</th><th>${t('recommendations.thesisCol')}</th><th>${t('recommendations.invalidationCol')}</th><th>${t('recommendations.reviewCol')}</th></tr></thead>
        <tbody>${list.map((r) => `<tr><td><a href="/analyses/${encodeURIComponent(r.ticker)}" data-link class="t-mono">${esc(r.ticker)}</a></td><td class="t-num" style="white-space:nowrap;">${dateFr(String(r.created).slice(0, 10))}</td><td><span class="c-chip c-chip--${TONE[r.action] || 'fait'}">${storedLabel(r.action)}</span></td><td class="is-num">${fmt(r.conviction)}</td>
          <td style="min-width:260px;">${esc(storedSentence(r.thesis))}</td><td>${esc(storedSentence(r.invalidation_level))}</td><td class="t-num" style="white-space:nowrap;">${dateFr(r.review_date) || missingTag()}</td></tr>`).join('') || emptyRow(7, t('common.noRows'))}</tbody></table></div>`;
    root.innerHTML = `<div class="l-stack">
      ${pageHeader('', t('recommendations.title'), `<a href="/decisions" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.decisions')}</a>`)}
      ${strip([{ k: t('recommendations.buy'), v: count('acheter') }, { k: t('recommendations.hold'), v: rows.length - count('acheter', 'vendre') }, { k: t('recommendations.sell'), v: count('vendre') }])}
      <p class="t-micro">${t('recommendations.currentIntro')}</p>
      ${table(rows)}
      ${previous.length ? `<details><summary>${t('recommendations.previous', { n: fmt(previous.length, 0), total: fmt(past.pagination.total - rows.length, 0) })}</summary>${table(previous)}</details>` : ''}
    </div>`;
  }

  /** What AEGIS was asked for, in the language of the page; the words of a strategy that it did not write stay as they are. */
  function strategySummary(s) {
    if (!String(s.source || '').includes('strategy-engine')) return esc(String(s.thesis || ''));
    const { max_drawdown_pct: drawdown } = JSON.parse(s.constraints_json || '{}');
    return t('strategies.summary', { horizon: t(`strategies.horizon.${s.horizon}`), risk: storedLabel(s.risk_level), drawdown: fmt(drawdown, 0) });
  }

  async function renderStrategies() {
    const again = drawAgain(renderStrategies);
    const data = await api('/api/v1/strategies');
    // Two measures ask for a rate or for dividends that AEGIS does not invent: their columns come with the first strategy that has them.
    const [sharpe, dividends] = ['sharpe', 'dividend_yield'].map((k) => data.strategies.some((s) => num(s[k]) !== null));
    root.innerHTML = `
      <div style="display:grid;gap:22px;">
        ${pageHeader(t('strategies.kicker'), t('strategies.title'))}
        ${strategySubnav('/strategies')}
        <p class="t-micro">${t('strategies.intro')}</p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
          <table class="c-table">
            <thead><tr><th>${t('strategies.column')}</th><th>${t('strategies.author')}</th><th>${t('strategies.status')}</th><th class="is-num">${t('strategies.cagr')}</th><th class="is-num">${t('strategies.volatility')}</th>${sharpe ? `<th class="is-num">${t('strategies.sharpe')}</th>` : ''}<th class="is-num">${t('strategies.maxDrawdown')}</th>${dividends ? `<th class="is-num">${t('strategies.dividendYield')}</th>` : ''}<th>${t('sweep.column')}</th></tr></thead>
            <tbody>
              ${data.strategies.map((s) => `<tr>
                <td style="min-width:260px;"><strong>${esc(s.name)}</strong><br><span class="t-micro">${s.methodology?.label ? storedLabel(s.methodology.label) : t('common.missing')} · ${s.start_date && s.end_date ? `${dateFr(s.start_date)} → ${dateFr(s.end_date)}` : s.period ? storedLabel(s.period) : t('strategies.periodUnknown')}${s.methodology?.rebalancing && !s.methodology.rebalancing.purchase_taxes ? ` · ${t('strategies.withoutTaxes')}` : ''}${s.methodology?.demo_data ? ` · ${t('strategies.demoData')}` : ''}${s.methodology?.selection_unverified_data ? ` · ${t('strategies.provenance')}` : ''}${s.methodology?.selection_missing_volatility?.length ? ` · ${t('strategies.selectionRisk')}` : ''}</span><br><span class="t-micro">${strategySummary(s)}</span></td>
                <td><span class="c-chip ${s.author === 'engine' ? 'c-chip--estimation' : 'c-chip--fait'}">${t(s.author === 'engine' ? 'strategies.byEngine' : 'strategies.byUser')}</span></td>
                <td>${storedLabel(s.status)}</td>
                <td class="is-num ${signedClass(s.cagr)}">${s.cagr !== null ? `${fmt(s.cagr, 1)} %` : t('common.missing')}</td>
                <td class="is-num">${s.volatility !== null ? `${fmt(s.volatility, 1)} %` : t('common.missing')}</td>
                ${sharpe ? `<td class="is-num t-accent">${s.sharpe !== null ? fmt(s.sharpe, 2) : t('common.dash')}</td>` : ''}
                <td class="is-num t-down">${s.max_drawdown !== null ? `${fmt(s.max_drawdown, 1)} %` : t('common.missing')}</td>
                ${dividends ? `<td class="is-num">${s.dividend_yield !== null ? `${fmt(s.dividend_yield, 1)} %` : t('common.dash')}</td>` : ''}
                <td><button type="button" class="c-btn c-btn--ghost c-btn--sm" data-sweep="${esc(s.slug)}" aria-label="${esc(t('sweep.runAria', { name: s.name }))}">${t('sweep.run')}</button></td>
              </tr>`).join('') || emptyRow(7 + sharpe + dividends, t('strategies.none'))}
            </tbody>
          </table>
        </div>
        <section id="sweep-panel" class="c-card" aria-live="polite" hidden></section>
        ${data.strategies.map((s, i) => strategyDetail(s, { open: i === 0 })).join('')}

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

    mountViz();
    const sweepPanel = document.getElementById('sweep-panel');
    const diffCell = (cmp) => {
      if (!cmp || cmp.difference === null || cmp.difference === undefined) return t('common.missing');
      const chip = cmp.distinguishable ? (cmp.difference > 0 ? 'c-chip--up' : 'c-chip--down') : 'c-chip--missing';
      return `${fmt(cmp.difference, 3)}<br><span class="t-micro">[${fmt(cmp.ci95[0], 3)} ; ${fmt(cmp.ci95[1], 3)}]</span> <span class="c-chip ${chip}">${cmp.distinguishable ? t('sweep.distinguishable') : t('sweep.noise')}</span>`;
    };
    const chance = (p) => (p === null || p === undefined ? '—' : `${fmt(p * 100, 1)} %`);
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
        const best = sweep.configs.find((c) => c.id === v.best_config);
        const baseline = sweep.baselines[String(sweep.grid.costs_bps[0])];
        sweepPanel.innerHTML = `<h2>${t('sweep.title', { name: esc(strategy.name) })}</h2>
          <p class="t-micro">${dateFr(sweep.start_date)} → ${dateFr(sweep.end_date)} · ${t('sweep.meta', { n: fmt(sweep.observations, 0), configs: v.configs_tested, samples: sweep.bootstrap.samples })}</p>
          <p><span class="c-chip ${v.beats_buy_and_hold ? 'c-chip--up' : 'c-chip--warn'}">${v.beats_buy_and_hold ? t('sweep.beatsBh') : t('sweep.notBeatsBh')}</span>
            <span class="c-chip ${v.beats_equal_weight ? 'c-chip--up' : 'c-chip--warn'}">${v.beats_equal_weight ? t('sweep.beatsEw') : t('sweep.notBeatsEw')}</span></p>
          <p class="t-micro">${t('sweep.trials', { n: v.configs_tested, bh: chance(v.p_buy_and_hold), ew: chance(v.p_equal_weight) })}</p>
          <p class="t-micro">${t('sweep.deflated', { p: v.deflated_sharpe_probability === null ? '—' : fmt(v.deflated_sharpe_probability * 100, 1), pbo: v.pbo === null ? '—' : fmt(v.pbo * 100, 1), best: best ? `${t(`sweep.rebalance.${best.rebalance}`)}, ${t('sweep.cost', { bps: best.cost_bps })}` : '—' })}</p>
          <p class="t-micro">${t('sweep.baselines', { bhSharpe: fmt(baseline.buy_and_hold.sharpe, 3), bhReturn: metricPct(baseline.buy_and_hold.total_return_pct), ewSharpe: fmt(baseline.equal_weight_monthly.sharpe, 3), ewReturn: metricPct(baseline.equal_weight_monthly.total_return_pct), cost: sweep.grid.costs_bps[0] })} ${t('sweep.rate', { rate: fmt(sweep.risk_free_rate_pct, 2) })}</p>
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
          <ul class="t-micro">${sweep.limitations.map((l) => `<li>${storedLabel(l)}</li>`).join('')}</ul>`;
        sweepPanel.scrollIntoView({ block: 'start', behavior: 'auto' });
      } catch (err) {
        sweepPanel.innerHTML = `<p>${esc(err.message)}</p>`;
      }
    }));

    const defaultName = () => t('strategies.defaultName', { risk: storedText(choiceValue(document.getElementById('live-strat-form'), 'risk')), share: num(document.getElementById('ls-yield').value) ?? 0 });
    document.getElementById('live-strat-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/v1/strategies/propose', {
          method: 'POST',
          body: JSON.stringify({
            name: document.getElementById('ls-name').value.trim() || defaultName(),
            risk_level: choiceValue(document.getElementById('live-strat-form'), 'risk'),
            max_drawdown_pct: num(document.getElementById('ls-dd').value),
            yield_ratio: num(document.getElementById('ls-yield').value),
          }),
        });
        notify(t('strategies.saved'), 'ok');
        await again();
      } catch (err) {
        notify(err.message, 'error');
      }
    });
  }

  /** The ex-dates of last year, a year later: the free sources do not publish the ones to come. */
  const yearLaterPanel = (rows) => rows.length ? panel(t('calendar.yearLater'), `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('calendar.yearLater')}"><table class="c-table">
          <thead><tr><th>${t('calendar.around')}</th><th>${t('dashboard.ticker')}</th><th>${t('dashboard.company')}</th><th class="is-num">${t('calendar.lastAmount')}</th><th>${t('calendar.lastExDate')}</th><th class="is-num">${t('calendar.yearsInARow')}</th></tr></thead>
          <tbody>${rows.map((d) => `<tr><td class="t-num" style="white-space:nowrap;">${dateFr(d.around)}</td><td><a href="/analyses/${encodeURIComponent(d.ticker)}" data-link class="t-mono">${esc(d.ticker)}</a></td><td>${esc(d.name)}</td><td class="is-num">${d.last_amount === null ? missingTag() : `${perShare(d.last_amount)} ${esc(d.currency)}`}</td><td class="t-num" style="white-space:nowrap;">${dateFr(d.last_ex_date)}</td><td class="is-num">${d.years}</td></tr>`).join('')}</tbody></table></div>`, { flush: true, foot: t('calendar.yearLaterNote') }) : '';

  async function renderCalendar({ all = false } = {}) {
    const data = await api('/api/v1/calendar');
    const today = marketToday();
    const upcoming = data.dividends.filter((d) => d.ex_date && d.ex_date >= today);
    const past = data.dividends.filter((d) => !d.ex_date || d.ex_date < today).reverse();
    const shown = all ? past : past.slice(0, 40);
    // The kind of a payment, when its source says one: Yahoo names every dividend the same way.
    const optional = [['kind', t('calendar.kindCol'), (d) => storedLabel(d.kind)], ['yield_pct', t('calendar.yield'), (d) => `${fmt(d.yield_pct)} %`, true], ['announce_date', t('calendar.announcement'), (d) => dateFr(d.announce_date)], ['pay_date', t('calendar.payment'), (d) => dateFr(d.pay_date)], ['declared_fiscal_year', t('calendar.fiscalYearCol'), (d) => esc(d.declared_fiscal_year)]];
    const dividendPanel = (title, rows, foot = '', none = 'calendar.noUpcoming') => {
      const present = optional.filter(([k]) => rows.some((d) => d[k]));
      const absent = optional.filter((c) => !present.includes(c)).map(([, label]) => label);
      return panel(title, rows.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${title}"><table class="c-table">
        <thead><tr><th>${t('calendar.exDate')}</th><th>${t('dashboard.ticker')}</th><th>${t('dashboard.company')}</th><th class="is-num">${t('calendar.amount')}</th>${present.map(([, label, , numeric]) => `<th${numeric ? ' class="is-num"' : ''}>${label}</th>`).join('')}</tr></thead>
        <tbody>${rows.map((d) => `<tr><td class="t-num" style="white-space:nowrap;">${dateFr(d.ex_date) || missingTag()}</td><td><a href="/analyses/${encodeURIComponent(d.ticker)}" data-link class="t-mono">${esc(d.ticker)}</a></td><td>${esc(d.company_name)}</td><td class="is-num">${perShare(d.amount)} ${esc(d.currency)}</td>${present.map(([k, , show, numeric]) => `<td class="${numeric ? 'is-num' : 't-num'}">${d[k] ? show(d) : missingTag()}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
        : emptyState(t(none)), { flush: true, foot: [rows.length && absent.length ? t('calendar.absent', { list: absent.join(', ').toLowerCase() }) : '', foot].filter(Boolean).join(' ') });
    };
    root.innerHTML = `
      <div class="l-stack">
        ${pageHeader('', t('calendar.title'), `<a href="/dividendes" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.dividends')}</a>`)}
        ${dividendPanel(t('calendar.upcoming'), upcoming)}
        ${yearLaterPanel(data.a_year_later)}
        ${dividendPanel(t('calendar.past'), shown, past.length > shown.length ? `<button type="button" class="c-btn c-btn--ghost c-btn--sm" id="calendar-all">${t('calendar.showAll', { n: fmt(past.length, 0) })}</button>` : '', 'calendar.noPast')}
        <div class="c-grid-2">
          <div class="c-card">
            <div class="c-card__label">${t('calendar.earnings')}</div>${data.earnings.length > 20 ? `<p class="t-micro">${t('calendar.earningsShown', { n: 20, total: fmt(data.earnings.length, 0) })}</p>` : ''}
            ${[...data.earnings].sort((a, b) => b.date_publication.localeCompare(a.date_publication)).slice(0, 20).map((e) => `<div style="font-size:13px;display:flex;justify-content:space-between;gap:10px;"><span><a href="/analyses/${encodeURIComponent(e.ticker)}" data-link class="t-mono">${esc(e.ticker)}</a> · ${accountsPeriod(e.period)}</span><span class="t-num">${dateFr(e.date_publication)}</span></div>`).join('') || t('common.missing')}
          </div>
          <div class="c-card">
            <div class="c-card__label">${t('calendar.macro')}</div>
            ${data.macro.map((m) => `<div style="font-size:13px;display:flex;justify-content:space-between;gap:10px;"><span style="min-width:0;overflow-wrap:anywhere;">${indicatorLabel(m.indicator)}<br><span class="t-micro">${periodText(m.period)} · ${t('calendar.severity')} ${fmt(m.severity, 2)} · ${sourceLabel(m.source)}</span></span><span class="t-mono t-accent u-nowrap">${num(m.value) === null ? missingTag() : m.unit === 'rate' ? fmt(m.value, 4) : `${fmt(m.value, 2)} ${storedLabel(m.unit)}`}</span></div>`).join('') || t('common.missing')}
          </div>
        </div>
      </div>`;
    document.getElementById('calendar-all')?.addEventListener('click', () => renderCalendar({ all: true }));
  }

