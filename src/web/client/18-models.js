// Fragment du client SPA — Registre de modèles, étude de validation et barrières.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  const MODEL_TONE = { validated: 'up', simulation_active: 'accent', rejected: 'down', candidate: 'missing', retired: 'missing' };
  const modelChip = (s) => `<span class="c-chip c-chip--${MODEL_TONE[s] || 'fait'}">${t(`modelStatus.${s}`)}</span>`;
  const criterionText = (v) => (Array.isArray(v) ? v.map((x) => fmt(x, 2)).join(' – ') : val(v, Number.isInteger(v) ? 0 : 3));

  /** The demo shows the measured results of the published study: they must not be read as fictitious, nor as local. */
  const publishedStudyNote = (models) => (models.some((m) => m.validation?.published_report) ? t('models.published') : '');

  function modelCard(m, admin) {
    const v = m.validation || {};
    const folds = v.folds || [];
    const protection = v.role === 'protection';
    const gain = (f) => (protection ? f.drawdown_saved_pct : f.excess_pct);
    const scale = Math.max(1, ...folds.map((f) => Math.abs(num(gain(f)) ?? 0)));
    const actions = admin ? `<div class="c-list__row" style="justify-content:flex-start;">${m.status === 'validated' ? `<button type="button" class="c-btn c-btn--primary c-btn--sm" data-model="${esc(m.id)}" data-status="simulation_active">${t('models.activate')}</button>` : ''}${m.status === 'simulation_active' ? `<button type="button" class="c-btn c-btn--sm" data-model="${esc(m.id)}" data-status="candidate">${t('models.deactivate')}</button>` : ''}${m.status !== 'retired' ? `<button type="button" class="c-btn c-btn--ghost c-btn--sm" data-model="${esc(m.id)}" data-status="retired">${t('models.retire')}</button>` : `<button type="button" class="c-btn c-btn--sm" data-model="${esc(m.id)}" data-status="candidate">${t('models.restore')}</button>`}</div>` : '';
    return `<details class="c-details"><summary><span style="flex:1;">${t(`models.name.${m.name}`)}</span><span class="t-micro">${t(`models.kind.${m.kind}`)}</span>${modelChip(m.status)}</summary>
      <div class="c-details__body"><div class="c-grid-2">
        <div class="l-stack" style="gap:8px;"><h3>${t('models.gate')}</h3>${protection ? `<p class="t-micro">${t('models.role.protection')}</p>` : ''}<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('models.gate')}"><table class="c-table"><thead><tr><th scope="col"></th><th scope="col" class="is-num">${t('cc.observed')}</th><th scope="col" class="is-num">${t('cc.limit')}</th><th scope="col"></th></tr></thead><tbody>${m.gate.criteria.map((c) => `<tr><th scope="row">${t(`gate.${c.id}`)}</th><td class="is-num">${criterionText(c.value)}</td><td class="is-num">${criterionText(c.limit)}</td><td><span class="c-chip c-chip--${c.ok === null ? 'missing' : c.ok ? 'up' : 'down'}">${t(`models.${c.ok === null ? 'unknown' : c.ok ? 'pass' : 'fail'}`)}</span></td></tr>`).join('')}</tbody></table></div>
          ${folds.length ? `<h3>${t('models.folds')}</h3><div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('models.folds')}"><table class="c-table"><thead><tr><th scope="col">${t('models.period')}</th><th scope="col" class="is-num">${t('models.foldReturn')}</th><th scope="col">${t(protection ? 'models.saved' : 'models.foldExcess')}</th></tr></thead><tbody>${folds.map((f) => `<tr><td class="t-num">${esc(f.start.slice(0, 7))} – ${esc(f.end.slice(0, 7))}</td><td class="is-num">${signed(f.return_pct, 1, ' %')}</td><td data-value="${gain(f) ?? ''}" style="white-space:nowrap;">${divergingBar(gain(f), scale, { width: 80 })} <span class="t-num">${signed(gain(f), 1, ' %')}</span></td></tr>`).join('')}</tbody></table></div>` : ''}</div>
        <div class="l-stack" style="gap:8px;"><h3>${t('models.parameters')}</h3><dl class="c-kv"><dt>${t('models.trainingPeriod')}</dt><dd>${m.training_start ? `${esc(m.training_start)} – ${esc(m.training_end)}` : missingTag()}</dd>${v.test_start ? `<dt>${t('models.testPeriod')}</dt><dd>${esc(v.test_start)} – ${esc(v.test_end)}</dd>` : ''}${v.evaluated_at ? `<dt>${t('models.evaluatedAt')}</dt><dd>${dateFr(v.evaluated_at)}</dd>` : ''}<dt>${t('models.sources')}</dt><dd>${esc((m.data_sources || []).join(', '))}</dd>${Object.entries(m.parameters || {}).map(([k, x]) => `<dt class="t-mono">${esc(k)}</dt><dd>${typeof x === 'object' ? esc(JSON.stringify(x)) : storedLabel(x)}</dd>`).join('')}</dl>
          <h3>${t('models.limitations')}</h3><ul class="c-list">${m.limitations.map((l) => `<li>${storedLabel(l)}</li>`).join('')}</ul></div>
      </div>${actions}<span class="t-micro">${esc(m.id)}</span></div></details>`;
  }

  async function renderModels() {
    const again = drawAgain(renderModels);
    root.innerHTML = skeleton();
    const [{ models }, scopes] = await Promise.all([api('/api/v1/models?detail=full'), sessionScopes()]);
    const detailed = [...models].sort((a, b) => (a.status === 'retired') - (b.status === 'retired'));
    const curves = detailed.filter((m) => m.kind === 'strategy' && m.status !== 'retired' && m.validation?.curve)
      .sort((a, b) => (num(b.validation.metrics.sharpe) ?? -9) - (num(a.validation.metrics.sharpe) ?? -9));
    const first = curves[0]?.validation;
    const years = first ? (Date.parse(first.test_end) - Date.parse(first.test_start)) / 31_557_600_000 : null;
    const metricRow = (name, x, excess, status, dash) => `<tr><th scope="row">${name}</th><td class="is-num">${signed(x.cagr_pct, 1, ' %')}</td><td class="is-num">${val(x.volatility_annualized_pct, 1, ' %')}</td><td class="is-num">${val(x.sharpe)}</td><td class="is-num">${val(x.sortino)}</td><td class="is-num">${val(x.max_drawdown_pct, 1, ' %')}</td><td class="is-num">${val(x.average_exposure_pct, 0, ' %')}</td><td class="is-num">${val(num(x.total_turnover_pct) === null || !years ? null : x.total_turnover_pct / years, 0, ' %')}</td><td class="is-num">${dash ? t('common.dash') : `${signed(excess?.mean_pct, 1, ' %')}<br><span class="t-micro">${t('models.ci', { low: val(excess?.ci_low_pct, 1), high: val(excess?.ci_high_pct, 1) })}</span>`}</td><td>${status}</td></tr>`;
    root.innerHTML = `<div class="l-stack">
      ${pageHeader(t('models.kicker'), t('models.title'), `<a href="/recherche" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.researchLab')}</a><a href="/registre" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.trackRecord')}</a>`)}
      <p>${t('models.intro')}</p>
      ${publishedStudyNote(models) ? `<div class="c-card" role="note">${kindTag('real')}<span>${publishedStudyNote(models)}</span></div>` : ''}
      ${first ? `${panel(t('models.curves'), viz({ label: t('models.curves'), height: 320, digits: 1, series: [{ name: t('models.benchmark'), color: 'var(--text-mid)', dash: true, points: first.benchmark_curve }, ...curves.slice(0, 4).map((m, i) => ({ name: t(`models.name.${m.name}`), color: `var(--cat-${i + 1})`, points: m.validation.curve }))] }), { tag: kindTag('simulated'), foot: t('models.curvesNote', { start: dateFr(first.test_start), n: first.universe_size ?? t('common.na') }) })}
      ${panel(t('models.compare'), `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('models.compare')}"><table class="c-table"><thead><tr><th scope="col">${t('models.model')}</th>${['cagr', 'vol', 'sharpe', 'sortino', 'maxDd', 'exposure', 'turnover', 'excess'].map((k) => `<th scope="col" class="is-num">${t(`models.${k}`)}</th>`).join('')}<th scope="col">${t('cc.status')}</th></tr></thead><tbody>${metricRow(t('models.benchmark'), first.benchmark_metrics, null, '', true)}${curves.map((m) => metricRow(t(`models.name.${m.name}`), m.validation.metrics, m.validation.excess, modelChip(m.status))).join('')}</tbody></table></div>`, { flush: true, tag: kindTag('simulated'), foot: t(first.benchmark_metrics?.ratio_definition ? 'models.ratioNote' : 'models.ratioNoteOld') })}` : ''}
      ${models.length ? detailed.map((m) => modelCard(m, scopes.includes('admin:jobs'))).join('') : `<section class="c-panel">${emptyState(t('models.empty'), t('models.emptyHint'))}</section>`}
    </div>`;
    mountViz();
    root.querySelectorAll('[data-model]').forEach((b) => b.addEventListener('click', async () => {
      if (b.dataset.status === 'retired' && !window.confirm(t('models.confirmRetire'))) return;
      try { await api(`/api/v1/models/${encodeURIComponent(b.dataset.model)}/status`, { method: 'POST', body: JSON.stringify({ status: b.dataset.status }) }); notify(t('models.statusSaved'), 'ok'); await again(); } catch (err) { notify(err.message, 'error'); }
    }));
  }
