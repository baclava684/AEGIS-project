// Fragment du client SPA — Centre de commande et conditions de marché.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  const STATE_TONE = { simulation_candidate: 'up', opportunity_rejected: 'down', risk_restriction: 'down', elevated_uncertainty: 'warn', insufficient_information: 'missing', no_actionable_conclusion: 'fait' };
  const stateChip = (state) => `<span class="c-chip c-chip--${STATE_TONE[state] || 'fait'}">${t(`state.${state}`)}</span>`;
  const REGIME_TONE = { bullish: 'up', bearish: 'down', stress: 'down', sideways: 'fait' };
  /** Shares of one, shown in percent as in the columns beside them. */
  const SHARE_REASONS = new Set(['coverage_too_low', 'signals_contradict', 'uncertainty_too_high']);
  const reasonText = (r) => {
    const d = (v) => (num(v) === null ? t('kind.missing') : fmt(v, Number.isInteger(v) ? 0 : Math.abs(v) < 0.1 ? 3 : 2));
    if (r.code.startsWith('risk_')) return brokenLimit({ rule: r.code.slice(5), observed: r.value, limit: r.limit });
    // Measured against the simple reference: 0.002 is 0.2 % better.
    if (r.code === 'forecast_skill_not_demonstrated') return t(`reason.${r.code}`, { value: num(r.value) === null ? t('kind.missing') : signed(r.value * 100, 1, '\u00a0%'), limit: signed(r.limit * 100, 0, '\u00a0%') });
    const share = (v) => (num(v) === null ? t('kind.missing') : `${fmt(v * 100, 0)}\u00a0%`);
    if (SHARE_REASONS.has(r.code)) return t(`reason.${r.code}`, { value: share(r.value), limit: share(r.limit) });
    return t(`reason.${r.code}`, { value: d(r.value), limit: d(r.limit) });
  };
  const protectionLabel = (p) => (p ? t(`risk.protection.${p.state}`) : t('risk.protection.none'));

  /** A limit as it was set: 7.5 is not 8. Positions are counted, not measured. */
  const againstLimit = (rule, observed, limit) => { const counted = rule === 'position_count' || rule === 'order_rate'; return `${val(observed, counted ? 0 : 1)} / ${fmt(limit, Number.isInteger(Number(limit)) ? 0 : Number.isInteger(Number(limit) * 10) ? 1 : 2)}${counted ? '' : ' %'}`; };

  function limitBars(limits) {
    return `<ul class="c-bars">${limits.map((l) => barRow({
      label: t(`rule.${l.rule}`), value: num(l.usage_pct) ?? 0, max: 120, limit: 100,
      tone: l.breached ? 'var(--down)' : l.usage_pct >= 80 ? 'var(--warn)' : 'var(--cat-1)',
      text: againstLimit(l.rule, l.observed, l.limit),
    })).join('')}</ul>`;
  }

  function regimeSummary(r) {
    return strip([
      { k: t('cc.regime'), v: `<span class="c-chip c-chip--${REGIME_TONE[r.regime] || 'missing'}">${t(`regime.${r.regime}`)}</span>`, text: true },
      { k: t('regime.volatility'), v: t(`regime.${r.volatility_state}`), text: true },
      { k: t('regime.liquidity'), v: t(`regime.${r.liquidity_state}`), text: true },
      { k: t('regime.uncertainty'), v: num(r.uncertainty) === null ? missingTag() : `${fmt(r.uncertainty * 100, 0)} %` },
    ]);
  }

  const regimeChart = (r, height) => viz({ label: t('regime.index'), height, digits: 1, series: [{ name: t('regime.index'), color: 'var(--cat-1)', points: r.index, area: true }] });

  function decisionTable(items) {
    return `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('cc.decisions')}"><table class="c-table">
      <thead><tr><th scope="col">${t('decisions.ticker')}</th><th scope="col">${t('decisions.state')}</th><th scope="col">${t('decisions.score')}</th><th scope="col" class="is-num">${t('decisions.uncertainty')}</th><th scope="col">${t('decisions.why')}</th></tr></thead>
      <tbody>${items.map((d) => `<tr><td><a href="/decisions/${encodeURIComponent(d.ticker)}" data-link class="t-mono" title="${esc(d.name || '')}">${esc(d.ticker)}</a></td><td>${stateChip(d.state)}</td>
        <td data-value="${d.score ?? ''}" style="white-space:nowrap;">${divergingBar(d.score, 1, { width: 72 })} <span class="t-num">${signed(d.score)}</span></td><td class="is-num">${num(d.uncertainty) === null ? missingTag() : `${fmt(d.uncertainty * 100, 0)} %`}</td>
        <td style="min-width:150px;">${d.reasons[0] ? reasonText(d.reasons[0]) : t('common.dash')}</td></tr>`).join('')}</tbody></table></div>`;
  }

  /** Exchanges in the same state on one line: "Closed: Paris, Amsterdam (Christmas). Opens 28 Dec 2026, 09:00", in the time of the person. */
  function exchangeHours(exchanges) {
    const same = Map.groupBy(exchanges, (e) => [e.open, e.closed_for, e.holiday, e.changes_at].join('|'));
    return [...same.values()].slice(0, 3).map((list) => { const [e] = list; const names = list.map((x) => t(`exchange.${x.exchange}`)).join(', '); const at = esc(new Intl.DateTimeFormat(locale, { ...(e.open ? {} : { weekday: 'short', day: 'numeric', month: 'short' }), hour: '2-digit', minute: '2-digit' }).format(new Date(e.changes_at)));
      return e.open ? t('cc.exchangeOpen', { names, at }) : t('cc.exchangeClosed', { names: e.holiday ? `${names} (${storedLabel(e.holiday)})` : names, at }); });
  }

  /** Collection under way, or no price at all: on the first day, "missing data" everywhere looks like a failure. */
  function collectionText(system) {
    const { sequence, last_bar: lastBar } = system;
    if (sequence) return `<strong>${t(sequence.first ? 'cc.firstCollection' : sequence.missed ? 'cc.catchingUp' : 'cc.collecting')}</strong><span>${t('cc.collectingStep', { step: sequence.step, total: sequence.total, job: jobLabel(sequence.job) })}</span>${sequence.first ? `<span class="t-micro">${t('cc.firstCollectionHint')}</span>` : ''}`;
    if (lastBar) return '';
    return `<strong>${t('cc.noPrices')}</strong><span>${t(system.data_mode === 'live' ? 'cc.noPricesLive' : 'cc.noPricesLocal')}</span>`;
  }
  let collectionTimer = null;
  const resultsOf = (cc) => `${cc.system.last_bar}|${cc.decisions.as_of}`;
  function collectionNotice(cc) {
    const { system } = cc;
    const text = collectionText(system);
    clearTimeout(collectionTimer);
    // Followed as long as there is something to wait for, also in the first seconds, before the collection starts.
    if (system.sequence || (!system.last_bar && system.data_mode === 'live')) collectionTimer = setTimeout(() => followCollection(Boolean(system.sequence), text, resultsOf(cc)), 5000);
    return text ? `<div id="collection-notice" class="c-card" role="status">${text}</div>` : '';
  }
  /** Updates the notice alone, and only when it changes: the page is not redrawn under the user's hands, and a screen reader does not repeat it. Once finished, the page is drawn again with the new figures. */
  async function followCollection(running, shown, results) {
    const notice = document.getElementById('collection-notice');
    if (!notice) return;
    const answer = await api('/api/v1/command-center').catch(() => null); // no answer: tried again in 5 s
    const system = answer?.system;
    if (!notice.isConnected) return;
    // The first forecasts and decisions are there long before the end: shown at once, unless the user is in the middle of something on this page.
    const arrived = answer && resultsOf(answer) !== results && !root.contains(document.activeElement);
    if (arrived || (running && system && !system.sequence)) { await renderDashboard(); return; }
    const text = system ? collectionText(system) : shown;
    if (text !== shown) notice.innerHTML = text;
    collectionTimer = setTimeout(() => followCollection(running || Boolean(system?.sequence), text, results), 5000);
  }

  /** Synthèse AEGIS affichée en tête de la page d'accueil. */
  /** "Bullish" in green reads as a promise: unless the study found that the trend says something about what follows, the first page tells it as the page of the market does. */
  const trendCaveat = (models = []) => (models.some((m) => m.name === 'aegis-regime-trend' && m.status === 'validated') ? '' : t('regime.trendCaveat'));

  function commandSections(cc, regimePayload) {
    const s = cc.system;
    const src = s.sources;
    const pf = cc.portfolio;
    const locked = cc.portfolio_locked ? emptyState(t('cc.private'), '', `<a href="/admin" data-link class="c-btn c-btn--sm">${t('cc.loginToRead')}</a>`) : '';
    const r = regimePayload?.regime;
    const alertText = (a) => (a.code === 'stock_stopped' ? t('alert.stock_stopped', { ticker: esc(a.detail), date: dateFr(a.at) })
      : `${t(`alert.${a.code}`)}${a.detail ? `${t('common.colon')}${a.code === 'limit_breached' ? `${t(`rule.${a.detail}`)} ${againstLimit(a.detail, a.observed, a.limit)}` : a.code === 'sources_down' ? sourceNames(a.detail.split(', ')) : jobLabel(a.detail)}` : ''}`);
    const alerts = cc.alerts.length ? `<ul class="c-list">${cc.alerts.map((a) => `<li class="c-list__row"><span class="c-status c-status--${a.level === 'critical' ? 'down' : a.level === 'warning' ? 'degraded' : 'info'}"><span class="c-status__dot"></span><span>${alertText(a)}</span></span><span class="t-micro">${a.at && a.code !== 'stock_stopped' ? dateTimeFr(a.at) : ''}</span></li>`).join('')}</ul>` : `<div class="c-empty"><p>${t('cc.noAlerts')}</p></div>`;
    return `
      ${strip([
        { k: t('cc.engine'), v: s.running.length ? t('cc.running') : t(`cc.engine.${s.engine}`), n: t(`cc.engineNote.${s.data_mode === 'live' ? 'live' : 'local'}`), text: true },
        s.data_mode === 'live' ? { k: t('cc.sources'), v: `${src.ok} / ${src.total}`, n: src.ok === src.total ? t('cc.sourcesOk') : t('cc.sourcesNote', { degraded: src.degraded, down: src.down, never: src.never_run }) }
          : { k: t('cc.sources'), v: t('cc.sourcesOff'), n: t('cc.sourcesOffNote', { n: src.total }), text: true },
        { k: t('cc.lastSync'), v: s.last_sync ? dateTimeFr(s.last_sync.ended_at) : s.data_mode === 'live' ? missingTag() : t('cc.lastSyncOff'), n: s.last_sync ? jobLabel(s.last_sync.job) : '', text: true },
        { k: t('cc.lastBar'), v: s.last_bar ? dateFr(s.last_bar) : missingTag(), n: [t('cc.lastBarNote', { n: s.tickers_with_quotes }), ...exchangeHours(s.exchanges)].join('<br>'), text: true },
        { k: t('cc.simulation'), v: locked ? t('cc.privateShort') : protectionLabel(cc.risk.protection), n: pf ? storedLabel(pf.name) : '', text: true },
        { k: t('cc.modelsValidated'), v: `${cc.models.validated} / ${cc.models.total}`, n: t('cc.modelsNote', { rejected: cc.models.rejected, active: cc.models.active }) },
      ])}
      <div class="c-desk">
        ${panel(t('cc.decisions'), cc.decisions.items.length ? decisionTable(cc.decisions.items) : emptyState(t('decisions.empty'), t('decisions.emptyHint')), { flush: true, tag: cc.decisions.as_of ? `<span class="t-micro">${t('cc.asOf', { date: dateFr(cc.decisions.as_of) })}</span>` : '', link: seeLink('/decisions') })}
        ${panel(t('cc.regime'), r ? `${regimeSummary(r)}<div style="padding:12px 14px;">${regimeChart(r, 150)}</div>` : emptyState(t('regime.empty')), { flush: true, tag: r ? kindTag('estimated') : '', link: seeLink('/marche'), foot: r ? trendCaveat(regimePayload.validation) : '' })}
        ${panel(t('cc.alerts'), alerts, { flush: true, link: `<a href="/status" data-link>${t('cc.see')}</a>` })}
        ${panel(t('cc.risk'), locked || cc.risk.limits ? locked || limitBars(cc.risk.limits) : `<p>${t('risk.limitsEmpty')}</p>`, { link: seeLink('/risque') })}
        ${panel(t('cc.portfolio'), locked || pf ? locked || `${strip([{ k: t('sim.equity'), v: `${fmt(pf.equity, 0)} ${esc(pf.currency)}` }, { k: t('sim.return'), v: `<span class="${signedClass(pf.return_pct)}">${signed(pf.return_pct, 2, ' %')}</span>` }])}${pf.curve.length > 1 ? `<div style="padding:12px 14px;">${viz({ label: t('sim.curve'), height: 190, digits: 0, series: [{ name: t('sim.curve'), color: 'var(--info)', points: pf.curve, area: true }] })}</div>` : ''}` : emptyState(t('sim.none'), '', `<a href="/simulation" data-link class="c-btn c-btn--sm">${t('sim.create')}</a>`), { flush: true, tag: kindTag('simulated'), link: seeLink('/portefeuille') })}
        ${panel(t('cc.modules'), s.modules.length ? `<ul class="c-bars">${s.modules.map((m) => barRow({ label: t(`module.${m.id}`), value: m.coverage.ok, max: Math.max(1, m.coverage.total), text: `${m.coverage.ok} / ${m.coverage.total}`, tone: m.coverage.ok ? 'var(--cat-1)' : 'transparent' })).join('')}</ul>` : `<p>${t('cc.modulesEmpty')}</p>`, { foot: s.modules.length ? t('cc.modulesNote') : '' })}
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // Conditions de marché
  // ---------------------------------------------------------------------------
  function validityRows(validation) {
    return validation.map((m) => {
      const v = m.validation; const pts = (x) => (num(x) === null ? null : x * 100);
      return `<li><div class="c-list__row"><span>${t(`market.validity.${m.name}`)}</span><span class="c-chip c-chip--${m.status === 'rejected' ? 'down' : m.status === 'candidate' ? 'missing' : 'up'}">${t(`modelStatus.${m.status}`)}</span></div>
        <span class="t-num">${signed(pts(v.edge?.mean), 1)} pt <span class="t-low">${t('models.ci', { low: val(pts(v.edge?.ci_low), 1), high: val(pts(v.edge?.ci_high), 1) })}</span></span></li>`;
    }).join('');
  }

  async function renderMarket() {
    root.innerHTML = skeleton();
    const [payload, risk, macro, news] = await Promise.all([api('/api/v1/regime'), api('/api/v1/risk').catch(() => null), api('/api/v1/macro').catch(() => null), api('/api/v1/news?limit=8').catch(() => null)]);
    const r = payload.regime;
    const m = r?.metrics || {};
    const pctOf = (v) => (num(v) === null ? missingTag() : `${fmt(v * 100, 1)} %`);
    const measures = [['trend_vs_ma200', pctOf], ['return_63', pctOf], ['drawdown', pctOf], ['volatility_20', pctOf], ['volatility_percentile', pctOf], ['breadth_above_ma200', pctOf], ['liquidity_ratio', (v) => val(v, 2)], ['markov_p_high_volatility', pctOf]];
    const drift = payload.drift;
    const macroRows = macro ? [...macro.policy_rates, ...macro.yields, ...macro.derived, ...macro.inflation] : [];
    root.innerHTML = `<div class="l-stack">
      ${pageHeader(t('market.kicker', { date: r ? t('cc.asOf', { date: dateFr(r.as_of) }) : '' }), t('market.title'), `<a href="/movers" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.movers')}</a><a href="/calendrier" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.calendar')}</a>`)}
      ${r ? regimeSummary(r) : emptyState(t('regime.empty'), t('decisions.emptyHint'))}
      ${r ? `<div class="c-asym">
        ${panel(t('regime.index'), regimeChart(r, 280), { tag: kindTag('historical'), foot: t('regime.indexNote', { n: r.basket?.size ?? t('common.na') }) })}
        <div class="l-stack" style="gap:12px;">
          ${panel(t('market.measures'), `<dl class="c-kv">${measures.map(([k, f]) => `<dt>${t(`market.m.${k}`)}</dt><dd>${f(m[k])}</dd>`).join('')}</dl><div class="c-list__row" style="justify-content:flex-start;">${Object.entries(r.votes || {}).map(([k, v]) => `<span class="c-chip">${t(`market.vote.${k}`)}${t('common.colon')}${t(`market.vote.${v > 0 ? 'up' : v < 0 ? 'down' : 'flat'}`)}</span>`).join('')}</div>`, { tag: kindTag('estimated') })}
        </div></div>` : ''}
      <div class="c-grid-2">
        ${panel(t('market.validity'), payload.validation.length ? `<ul class="c-list">${validityRows(payload.validation)}</ul>` : emptyState(t('market.validity.none')), { flush: true, link: seeLink('/modeles'), foot: publishedStudyNote(payload.validation) })}
        ${panel(t('market.drift'), `<span><span class="c-chip c-chip--${drift.status === 'stable' ? 'up' : drift.status === 'drift_detected' ? 'warn' : 'missing'}">${t(`market.drift.${drift.status}`)}</span></span>${drift.market_distribution ? `<p>${t('market.driftNote', { recent: drift.recent_sessions, reference: drift.reference_sessions, p: fmt(drift.market_distribution.p_value, 2) })}</p>` : ''}<p class="t-micro">${t('market.historyNote', { n: payload.history.length })}</p>`)}
      </div>
      <div class="c-grid-2">
        ${panel(t('market.macro'), macroRows.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('market.macro')}"><table class="c-table"><thead><tr><th scope="col">${t('market.indicator')}</th><th scope="col" class="is-num">${t('cc.value')}</th><th scope="col">${t('market.period')}</th></tr></thead><tbody>${macroRows.map((x) => `<tr><td title="${esc(x.source || x.formula || '')}">${indicatorLabel(x.indicator)}</td><td class="is-num">${val(x.value, 2)} ${storedLabel(x.unit)}</td><td class="u-nowrap" data-value="${esc(x.period)}">${periodText(x.period)}</td></tr>`).join('')}</tbody></table></div>` : `<div class="c-empty">${missingTag()}</div>`, { flush: true, tag: sourceTag(macroRows.map((x) => x.source)), foot: t('market.macroSource') })}
        ${risk ? panel(t('market.correlation'), correlationHeat(risk.correlation, t('market.correlation')), { tag: kindTag('historical'), foot: t('market.correlationNote', { n: risk.correlation.window }) }) : ''}
      </div>
      ${panel(t('market.news'), news?.news.length ? `<ul class="c-list">${news.news.map((n) => `<li>${externalLink(n.url, esc(n.title), { http: true, otherwise: `<span>${esc(n.title)}</span>` })}<span class="t-micro">${dateFr(n.date)} · ${sourceLabel(n.source)}${n.tickers.length ? ` · ${esc(n.tickers.join(', '))}` : ''}</span></li>`).join('')}</ul>` : emptyState(t('market.newsEmpty')), { flush: true, tag: sourceTag((news?.news || []).map((n) => n.source)) })}
    </div>`;
    mountViz();
  }
