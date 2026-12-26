// Fragment du client SPA — Centre de décision : liste des conclusions et dossier d'un titre.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  async function renderDecisions(state = '') {
    const again = drawAgain(renderDecisions);
    if (!state) root.innerHTML = skeleton();
    const [data, scopes] = await Promise.all([api('/api/v1/decisions'), sessionScopes()]);
    const all = data.decisions;
    const shown = state ? all.filter((d) => d.state === state) : all;
    const asOf = all.map((d) => d.as_of).sort().at(-1);
    const count = (s) => all.filter((d) => d.state === s).length;
    root.innerHTML = `<div class="l-stack">
      ${pageHeader(t('decisions.kicker', { date: asOf ? t('cc.asOf', { date: dateFr(asOf) }) : '' }), t('decisions.title'), canDo(scopes, 'write:analyses') ? `<button type="button" class="c-btn c-btn--primary c-btn--sm" id="decisions-refresh"><span class="c-btn__spinner" aria-hidden="true"></span>${t('decisions.refresh')}</button>` : `<a href="/admin" data-link class="c-btn c-btn--ghost c-btn--sm">${t('cc.loginToAct')}</a>`)}
      ${all.length ? `<div class="c-seg" role="group" aria-label="${t('decisions.state')}">${['', ...data.states].map((s) => `<button type="button" class="c-seg__btn" data-state="${s}" aria-pressed="${s === state}">${s ? t(`state.${s}`) : t('decisions.all')} (${s ? count(s) : all.length})</button>`).join('')}</div>
        ${state ? `<p>${t(`stateHelp.${state}`)}</p>` : ''}
        <section class="c-panel"><div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('decisions.title')}"><table class="c-table">
          <thead><tr><th scope="col">${t('decisions.ticker')}</th><th scope="col">${t('decisions.state')}</th><th scope="col">${t('cc.reason')}</th><th scope="col">${t('decisions.score')}</th><th scope="col" class="is-num">${t('decisions.uncertainty')}</th><th scope="col" class="is-num">${t('decisions.coverage')}</th><th scope="col" class="is-num">${t('decisions.contradiction')}</th><th scope="col" class="is-num">${t('decisions.netEdge')}</th></tr></thead>
          <tbody>${shown.map((d) => `<tr><td><a href="/decisions/${encodeURIComponent(d.ticker)}" data-link class="t-mono">${esc(d.ticker)}</a><br><span class="t-micro">${esc(d.name || '')}</span></td><td>${stateChip(d.state)}</td>
            <td style="min-width:220px;">${d.reasons.map((x) => `<div>${reasonText(x)}</div>`).join('')}</td>
            <td data-value="${d.score ?? ''}" style="white-space:nowrap;">${divergingBar(d.score, 1, { width: 50 })} <span class="t-num">${signed(d.score)}</span></td>
            <td class="is-num">${val(d.uncertainty * 100, 0, ' %')}</td><td class="is-num">${val(d.coverage * 100, 0, ' %')}</td><td class="is-num">${val(d.contradiction * 100, 0, ' %')}</td><td class="is-num ${signedClass(d.net_edge_pct)}">${signed(d.net_edge_pct, 1, ' %')}</td></tr>`).join('') || `<tr><td colspan="8">${t('decisions.empty')}</td></tr>`}</tbody></table></div>
          <div class="c-panel__foot">${t('decisions.signalNote')}</div></section>` : `<section class="c-panel">${emptyState(t('decisions.empty'), t('decisions.emptyHint'))}</section>`}
    </div>`;
    root.querySelectorAll('[data-state]').forEach((b) => b.addEventListener('click', () => renderDecisions(b.dataset.state)));
    const refresh = document.getElementById('decisions-refresh');
    if (refresh) refresh.addEventListener('click', async () => {
      refresh.classList.add('is-loading'); refresh.setAttribute('aria-busy', 'true');
      try {
        const out = await api('/api/v1/decisions/refresh', { method: 'POST', body: '{}' });
        notify(t('decisions.refreshed', { n: out.decisions }), 'ok');
        await again(state);
      } catch (err) { notify(err.message, 'error'); } finally { refresh.classList.remove('is-loading'); refresh.removeAttribute('aria-busy'); }
    });
  }

  function moduleDetails(m) {
    const value = (e) => (e.value === null ? missingTag() : typeof e.value === 'number' ? `${fmt(e.value, Math.abs(e.value) >= 1000 ? 0 : 2)}${e.unit && !['percentile', 'index', 'pct'].includes(e.unit) ? ` ${esc(e.unit)}` : e.unit === 'pct' ? ' %' : ''}` : esc(e.id === 'market_regime' ? t(`regime.${e.value}`) : e.value));
    const kind = { observed: 'real', derived: 'historical', estimated: 'estimated' };
    return `<details class="c-details"><summary><span style="flex:1;">${t(`module.${m.id}`)}</span>
        <span class="t-micro">${t(`decision.role.${m.role}`)}</span>
        ${m.role === 'directional' && m.status === 'ok' ? `<span style="white-space:nowrap;">${divergingBar(m.score, 1, { width: 72 })} <span class="t-num">${signed(m.score)}</span></span>` : ''}
        <span class="c-chip c-chip--${m.status === 'ok' ? 'up' : m.status === 'invalid' ? 'down' : 'missing'}">${t(`decision.moduleStatus.${m.status}`)}</span></summary>
      <div class="c-details__body">
        ${m.evidence.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t(`module.${m.id}`)}"><table class="c-table"><tbody>${m.evidence.map((e) => `<tr><th scope="row">${t(`evidence.${e.id}`)}</th><td ${typeof e.value === 'number' ? 'class="is-num"' : ''}>${value(e)}</td><td>${sourceTag([e.source], kind[e.kind] || 'estimated')}</td><td class="t-micro">${esc(e.source || t('common.sourceUnknown'))}${e.observed_at ? ` · ${esc(String(e.observed_at).slice(0, 10))}` : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}
        ${m.warnings.length ? `<ul class="c-list">${m.warnings.map((w) => w.split(':')).map(([code, detail]) => `<li><span class="t-warn">${t(`warning.${code}`)}${detail ? ` (${esc(detail)})` : ''}</span></li>`).join('')}</ul>` : ''}
        <span class="t-micro">${esc(m.id)} ${esc(m.version)}</span>
      </div></details>`;
  }

  /** The last conclusion of each day, newest day first. A day computed again after a collection is one line, with the number of times: four lines of the same date said nothing. */
  const conclusionsByDay = (history) => { const days = new Map(); for (const h of history) { const day = days.get(h.as_of); if (day) day.times += 1; else days.set(h.as_of, { ...h, times: 1 }); } return [...days.values()]; };

  async function renderDecision(ticker) {
    root.innerHTML = skeleton();
    let d;
    try { d = await api(`/api/v1/decisions/${encodeURIComponent(ticker)}`); } catch (err) {
      if (err.status !== 404) throw err;
      root.innerHTML = `<div class="l-stack">${pageHeader(t('decisions.title'), esc(ticker))}<section class="c-panel">${emptyState(t('decision.none', { ticker: esc(ticker) }), t('decisions.emptyHint'), `<a href="/decisions" data-link class="c-btn c-btn--sm">${t('decision.back')}</a>`)}</section></div>`;
      return;
    }
    const f = d.facts;
    const weights = { model: 35, regime: 25, contradiction: 20, data: 20 };
    const scale = Math.max(5, ...d.scenarios.map((s) => Math.abs(num(s.net_pct) ?? 0)));
    const facts = [['price', `${(num(f.price) === null ? missingTag() : price(f.price))} ${esc(f.currency || '')}`], ['data_age_sessions', val(f.data_age_sessions, 0)], ['history_sessions', val(f.history_sessions, 0)], ['median_turnover', num(f.median_turnover) === null ? missingTag() : `${fmt(f.median_turnover / 1e6, 1)} M ${esc(f.currency || '')}`], ['annual_volatility_pct', val(f.annual_volatility_pct, 1, ' %')], ['last_move_pct', signed(f.last_move_pct, 2, ' %')]];
    root.innerHTML = `<div class="l-stack">
      ${pageHeader(`<a href="/decisions" data-link>${t('decision.back')}</a> · ${t('cc.asOf', { date: dateFr(d.as_of) })}`, `${esc(d.ticker)}${d.name ? ` — ${esc(d.name)}` : ''}`, `<a href="/analyses/${encodeURIComponent(d.ticker)}" data-link class="c-btn c-btn--ghost c-btn--sm">${t('decision.company')}</a>${d.state === 'simulation_candidate' ? `<a href="/simulation" data-link class="c-btn c-btn--primary c-btn--sm">${t('decision.simulate')}</a>` : ''}`)}
      ${strip([{ k: t('decisions.state'), v: stateChip(d.state), n: t(`stateHelp.${d.state}`), text: true }, { k: t('decisions.score'), v: signed(d.score), n: t('decision.scoreNote') },
        ...['uncertainty', 'confidence', 'coverage', 'contradiction'].map((k) => ({ k: t(`decisions.${k}`), v: val(d[k] * 100, 0, ' %'), n: t(`decision.${k}Note`) }))])}
      <div class="c-asym">
        <div class="l-stack" style="gap:12px;">
          ${panel(t('decision.reasons'), `<ul class="c-list">${d.reasons.map((r) => `<li>${reasonText(r)}</li>`).join('')}</ul>`, { flush: true })}
          ${panel(t('decision.evidence'), d.modules.map(moduleDetails).join(''), { flush: true, foot: t('decision.evidenceNote') })}
        </div>
        <div class="l-stack" style="gap:12px;">
          ${panel(t('decision.scenarios'), d.scenarios.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('decision.scenarios')}"><table class="c-table"><thead><tr><th scope="col">${t('risk.scenario')}</th><th scope="col" class="is-num">${t('decision.price')}</th><th scope="col">${t('decision.net')}</th></tr></thead><tbody>${d.scenarios.map((s) => `<tr><th scope="row">${t(`decision.scenario.${s.id}`)}</th><td class="is-num">${(num(s.price) === null ? missingTag() : price(s.price))}</td><td data-value="${s.net_pct ?? ''}" style="white-space:nowrap;">${divergingBar(s.net_pct, scale, { width: 80 })} <span class="t-num">${signed(s.net_pct, 1, ' %')}</span></td></tr>`).join('')}</tbody></table></div>` : emptyState(t('reason.no_open_forecast')), { flush: true, tag: kindTag(d.scenarios.length ? 'estimated' : 'missing'), foot: d.forecast ? t('decision.scenariosNote', { issued: dateFr(d.forecast.issued_at), target: dateFr(d.forecast.target_date), costs: val(d.costs.pct) }) + (d.forecast.split_ratio ? ` ${t('decision.splitNote')}` : '') + (d.costs.purchase_tax_pct > 0 ? ` ${t('decision.taxNote', { tax: val(d.costs.purchase_tax_pct) })}` : '') : '' })}
          ${panel(t('decision.uncertaintyParts'), `<ul class="c-bars">${Object.entries(d.uncertainty_parts).map(([k, v]) => barRow({ label: `${t(`decision.part.${k}`)} <span class="t-micro">${t('decision.partWeight', { w: weights[k] })}</span>`, value: num(v) ?? 0, max: 1, text: val(v * 100, 0, ' %') })).join('')}</ul>`)}
          ${panel(t('decision.riskCheck'), d.risk ? (d.risk.breaches.length ? `<ul class="c-list">${d.risk.breaches.map((b) => `<li class="c-list__row"><span>${t(`rule.${b.rule}`)}</span><span class="t-num">${val(b.observed)} / ${val(b.limit)}</span></li>`).join('')}</ul>` : `<p>${t('decision.riskOk')}</p>`) : `<p>${t('decision.riskNone')}</p>`, { link: seeLink('/risque'), flush: Boolean(d.risk?.breaches.length) })}
          ${panel(t('decision.facts'), `<dl class="c-kv">${facts.map(([k, v]) => `<dt>${t(`decision.f.${k}`)}</dt><dd>${v}</dd>`).join('')}</dl>`, { tag: f.source_ok ? sourceTag([d.modules.flatMap((m) => m.evidence).find((e) => e.id === 'median_turnover')?.source]) : kindTag('missing') })}
          ${panel(t('decision.history'), `<ol class="c-timeline">${conclusionsByDay(d.history).map((h) => `<li><div class="c-list__row"><span>${dateFr(h.as_of)}${h.times > 1 ? ` <span class="t-micro">${t('decision.times', { n: h.times })}</span>` : ''}</span>${stateChip(h.state)}</div></li>`).join('')}</ol>`)}
        </div>
      </div>
      <p class="t-micro" style="overflow-wrap:anywhere;max-width:none;">${t('decision.traceNote', { engine: esc(d.engine_version), hash: esc(d.input_hash) })}</p>
    </div>`;
  }
