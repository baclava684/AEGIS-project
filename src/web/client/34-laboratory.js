// Fragment du client SPA — Laboratoire quantitatif : lancer une expérience, lire son résultat.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  const LAB_PAGE = 25;
  let labTyped = null; // what was typed stays in the form after a run
  /** Name of a signal in words: "Variation sur 20 séances". One made of several keeps its formula, with the names of the indicators. */
  const signalName = (expression) => {
    const indicator = (id) => { const [, name, days] = /^([a-z_]+?)_(\d+)d$/.exec(id) || [null, id, '']; const label = t(`lab.signal.${name}`, { n: days }); return label.startsWith('lab.signal.') ? esc(id) : label; };
    const alone = /^f\("([a-z0-9_]+)"\)$/.exec(expression || ''); return alone ? indicator(alone[1]) : `<code class="t-mono">${esc(String(expression || '').replace(/f\("([a-z0-9_]+)"\)/g, '$1'))}</code>`;
  };
  const labPct = (v, d = 2) => signed(num(v) === null ? null : v * 100, d, ' %');
  const labTone = { human_review_required: 'up', no_candidate_passed: 'missing', rejected_data_quality: 'warn', failed: 'down' };
  const labDecision = (decision) => (labTone[decision] ? t(`lab.decision.${decision}`) : storedLabel(decision));
  const labState = (e) => `<span class="c-chip c-chip--${labTone[e.final_decision] || 'missing'}">${labDecision(e.final_decision ?? e.status)}</span>`;

  /** What the experiment concludes, in one or two sentences. */
  function labVerdict(e, finalists, kept, tried) {
    if (e.final_decision === 'failed') return `${t('lab.verdict.failed')} ${esc(storedSentence(e.error_message || ''))}`;
    if (e.final_decision === 'rejected_data_quality') return t('lab.verdict.data', { n: fmt(e.hyperparameters?.prices_needed ?? 60 * (e.hyperparameters?.horizon ?? 5) + 1, 0) });
    return kept.length ? t('lab.verdict.kept', { tried: fmt(tried, 0), finalists: fmt(finalists.length, 0), n: fmt(kept.length, 0) }) : t('lab.verdict.none', { tried: fmt(tried, 0), finalists: fmt(finalists.length, 0) });
  }

  function labFinalists(finalists, reference) {
    const row = (name, dev, test, missing) => `<tr><th scope="row">${name}</th><td class="is-num">${dev ? labPct(dev.net_mean_return) : t('common.dash')}</td><td class="is-num">${labPct(test?.net_mean_return)}</td><td class="is-num">${val(num(test?.hit_rate) === null ? null : test.hit_rate * 100, 0, ' %')}</td><td class="is-num">${val(test?.annualized_net_sharpe)}</td><td>${missing}</td></tr>`;
    const reasons = (c) => { const list = c.statistical_results?.rejection_reasons; if (c.decision === 'candidate_for_human_review') return `<span class="c-chip c-chip--up">${t('lab.keptChip')}</span>`; return list?.length ? `<ul style="margin:0;padding-left:16px;font-size:12.5px;">${list.map((r) => `<li>${t(`lab.reason.${r}`)}</li>`).join('')}</ul>` : `<span class="t-micro">${t('lab.reason.unknown')}</span>`; };
    const known = [['buyAndHold', null, reference.buy_and_hold], ['momentum', reference.simple_momentum?.development?.metrics, reference.simple_momentum?.locked_out_of_sample?.metrics]].filter(([, , test]) => num(test?.net_mean_return) !== null);
    return `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('lab.finalists')}"><table class="c-table"><thead><tr><th scope="col">${t('lab.colSignal')}</th><th scope="col" class="is-num">${t('lab.colDev')}</th><th scope="col" class="is-num">${t('lab.colTest')}</th><th scope="col" class="is-num">${t('lab.colHit')}</th><th scope="col" class="is-num">${t('lab.colSharpe')}</th><th scope="col">${t('lab.colMissing')}</th></tr></thead><tbody>
      ${finalists.map((c) => row(signalName(c.definition?.canonical_expression), c.development?.development?.metrics, c.out_of_sample?.metrics, reasons(c))).join('')}
      ${known.map(([key, dev, test]) => row(t(`lab.reference.${key}`), dev, test, `<span class="t-micro">${t('lab.referenceNote')}</span>`)).join('')}</tbody></table></div>`;
  }

  /** The best finalist by market regime and with higher costs. An experiment made before version 1.1.0 has a regime for almost each period: not shown. */
  function labBest(best) {
    const regimes = Object.entries(best.out_of_sample?.regime_metrics || {}).filter(([name]) => /^tendance_(positive|negative)\+volatilite_(haute|basse)$/.test(name)); const costs = Object.values(best.out_of_sample?.cost_sensitivity || {}).filter((c) => num(c.net_mean_return) !== null);
    const line = (name, m) => `<tr><th scope="row">${name}</th><td class="is-num">${fmt(m.n, 0)}</td><td class="is-num">${labPct(m.net_mean_return)}</td></tr>`; const table = (label, first, rows) => `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${label}"><table class="c-table"><thead><tr><th scope="col">${first}</th><th scope="col" class="is-num">${t('lab.colPeriods')}</th><th scope="col" class="is-num">${t('lab.colTest')}</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    return `<div class="c-grid-2">${regimes.length ? `<div class="l-stack" style="gap:8px;"><h3>${t('lab.byRegime')}</h3>${table(t('lab.byRegime'), t('lab.colRegime'), regimes.map(([name, m]) => { const [trend, volatility] = name.split('+'); return line(`${t(`lab.regime.${trend}`)}, ${t(`lab.regime.${volatility}`)}`, m); }).join(''))}</div>` : ''}
      ${costs.length ? `<div class="l-stack" style="gap:8px;"><h3>${t('lab.byCosts')}</h3>${table(t('lab.byCosts'), t('lab.colCosts'), costs.map((c) => line(t('lab.costs', { n: fmt(c.costs_bps, 0) }), c)).join(''))}</div>` : ''}</div>`;
  }

  /** Nearest to being kept first: fewest conditions missing, then the best final test. */
  const labRank = (a, b) => (a.statistical_results?.rejection_reasons?.length ?? 99) - (b.statistical_results?.rejection_reasons?.length ?? 99) || (num(b.out_of_sample.metrics.annualized_net_sharpe) ?? -99) - (num(a.out_of_sample.metrics.annualized_net_sharpe) ?? -99);

  function labResult(data) {
    const e = data.experiment; const finalists = data.candidates.filter((c) => c.out_of_sample?.metrics).sort(labRank); const kept = finalists.filter((c) => c.decision === 'candidate_for_human_review'); const [best] = finalists; const stats = e.statistical_results || {}; const setup = e.hyperparameters || {};
    const left = {}; for (const c of data.candidates) if (!finalists.includes(c)) left[c.decision] = (left[c.decision] || 0) + 1; const pbo = num(stats.pbo?.pbo); const period = (p) => (p?.date_start ? `${dateFr(p.date_start)} – ${dateFr(p.date_end)}` : missingTag());
    return panel(`${esc(e.ticker)} — ${t('lab.result')}`, `<div class="l-stack" style="gap:16px;">
      <blockquote style="margin:0;padding-left:12px;border-left:2px solid var(--line-base);">${esc(storedSentence(e.hypothesis || ''))}</blockquote>
      <p><strong>${labVerdict(e, finalists, kept, data.candidate_pagination.total)}</strong></p>
      ${best ? `${strip([
        { k: t('lab.dev'), v: period(best.development?.development), n: t('lab.devNote'), text: true }, { k: t('lab.test'), v: period(best.out_of_sample), n: t('lab.testNote'), text: true },
        { k: t('lab.horizon'), v: t('lab.sessions', { n: fmt(setup.horizon ?? 0, 0) }), n: t('lab.costs', { n: fmt(setup.costs_bps ?? 0, 0) }), text: true }, { k: t('lab.pbo'), v: pbo === null ? missingTag() : `${fmt(pbo * 100, 0)} %`, n: t('lab.pboNote') }])}
      <h3>${t('lab.finalists')}</h3>${labFinalists(finalists, e.benchmark_results || {})}
      ${Object.keys(left).length ? `<p class="t-micro">${t('lab.left')} ${Object.entries(left).map(([code, n]) => `${fmt(n, 0)} ${t(`lab.leftAt.${code}`)}`).join(' · ')}.</p>` : ''}
      <h3>${t('lab.best')}${t('common.colon')}${signalName(best.definition?.canonical_expression)}</h3>${labBest(best)}` : ''}
      <p class="t-micro">${t('lab.warning')}</p>
      <details class="c-details"><summary>${t('lab.technical')}</summary><div class="c-details__body"><dl class="c-kv"><dt>${t('lab.dataUntil')}</dt><dd>${dateFr(e.data_cutoff) || missingTag()}</dd><dt>${t('lab.engine')}</dt><dd class="t-mono">${esc(e.reproducibility?.code_version || t('common.dash'))}</dd><dt>${t('lab.seed')}</dt><dd class="t-mono">${esc(e.reproducibility?.seed ?? t('common.dash'))}</dd><dt>${t('lab.fingerprint')}</dt><dd class="t-mono" style="word-break:break-all;">${esc(e.dataset_version || t('common.dash'))}</dd></dl></div></details>
      <div><a class="c-btn c-btn--ghost c-btn--sm" href="/api/v1/admin/research/experiments/${encodeURIComponent(e.id)}?limit=100" download="aegis-${esc(e.ticker)}-${esc(e.id)}.json">${t('lab.download')}</a></div></div>`, { tag: labState(e), attrs: 'id="research-detail" tabindex="-1"' });
  }

  /** `opened`: experiment whose result is shown under the form. */
  async function renderResearch(offset = 0, opened = null) {
    let list; let data;
    try { [list, data] = await Promise.all([api(`/api/v1/admin/research/experiments?limit=${LAB_PAGE}&offset=${offset}`), opened && api(`/api/v1/admin/research/experiments/${encodeURIComponent(opened)}?limit=100`)]); }
    catch (err) {
      if (![401, 403].includes(err.status)) throw err;
      root.innerHTML = authGate(t('research.lockedTitle'), t('research.lockedBody')); return;
    }
    const again = drawAgain(renderResearch); const field = (name, label, attrs, note = '') => `<div class="c-field"><label for="lab-${name}">${label}</label><input id="lab-${name}" name="${name}" ${attrs} required>${note ? `<span class="t-micro">${note}</span>` : ''}</div>`;
    root.innerHTML = `<div class="l-stack">
      ${pageHeader(t('lab.kicker'), t('research.title'), `<a href="/modeles" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.models')}</a>`)}
      <p>${t('research.intro')}</p>
      <form id="research-run" class="c-card"><h2>${t('research.hypothesisTitle')}</h2>
        <div class="c-grid-2">${field('ticker', t('research.symbol'), 'maxlength="32" placeholder="AIR.PA"')}${field('horizon', t('research.horizon'), 'type="number" min="1" max="252" value="5"', t('lab.horizonHelp'))}</div>
        <div class="c-field"><label for="lab-hypothesis">${t('research.hypothesis')}</label><textarea id="lab-hypothesis" name="hypothesis" maxlength="500" rows="2" required placeholder="${t('lab.hypothesisExample')}"></textarea></div>
        <div class="c-grid-2">${field('candidate_limit', t('research.candidateBudget'), 'type="number" min="10" max="250" value="32"', t('lab.budgetHelp'))}${field('costs_bps', t('research.costsBps'), 'type="number" min="0" max="500" value="10"', t('lab.costsHelp'))}</div>
        <p class="t-micro">${t('research.guardrails')}</p>
        <div><button type="submit" class="c-btn c-btn--primary">${t('research.launch')}</button></div><p id="research-run-status" role="status"></p>
      </form>
      ${data ? labResult(data) : ''}
      ${panel(t('research.registry', { n: fmt(list.pagination.total, 0) }), list.experiments.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('research.registry', { n: fmt(list.pagination.total, 0) })}"><table class="c-table"><thead><tr><th scope="col">${t('research.colTitle')}</th><th scope="col">${t('research.colHypothesis')}</th><th scope="col">${t('research.colState')}</th><th scope="col">${t('research.colCreated')}</th><th scope="col">${t('research.colDetails')}</th></tr></thead><tbody>${list.experiments.map((e) => `<tr><td class="t-mono">${esc(e.ticker)}</td><td>${esc(storedSentence(e.hypothesis))}</td><td>${labState(e)}</td><td class="t-num">${dateTimeFr(e.created_at)}</td><td><button type="button" class="c-btn c-btn--ghost c-btn--sm" data-research-detail="${esc(e.id)}" aria-label="${t('research.inspect')} — ${esc(e.ticker)}, ${esc(dateTimeFr(e.created_at))}"${e.id === opened ? ' aria-current="true"' : ''}>${t('research.inspect')}</button></td></tr>`).join('')}</tbody></table></div>
        ${list.pagination.total > LAB_PAGE ? `<div style="display:flex;gap:12px;padding:12px;"><button type="button" class="c-btn" id="research-prev" ${offset === 0 ? 'disabled' : ''}>${t('common.previous')}</button><button type="button" class="c-btn" id="research-next" ${list.pagination.has_more ? '' : 'disabled'}>${t('common.next')}</button></div>` : ''}` : emptyState(t('research.empty'), t('lab.emptyHint')), { flush: list.experiments.length > 0 })}
    </div>`;
    const go = (to, id = null) => again(to, id).then(() => { const shown = id && document.getElementById('research-detail'); shown?.scrollIntoView({ block: 'start' }); shown?.focus({ preventScroll: true }); }).catch((err) => notify(err.message, 'error'));
    root.querySelectorAll('[data-research-detail]').forEach((button) => button.addEventListener('click', () => go(offset, button.dataset.researchDetail)));
    document.getElementById('research-prev')?.addEventListener('click', () => go(Math.max(0, offset - LAB_PAGE))); document.getElementById('research-next')?.addEventListener('click', () => go(offset + LAB_PAGE));
    const form = document.getElementById('research-run'); for (const [name, value] of Object.entries(labTyped ?? {})) form.elements[name].value = value;
    form.addEventListener('submit', async (event) => {
      event.preventDefault(); const typed = Object.fromEntries(new FormData(form)); labTyped = typed; const status = document.getElementById('research-run-status'); const button = form.querySelector('button[type="submit"]'); button.disabled = true; status.className = ''; status.textContent = t('research.running');
      try {
        const result = await api('/api/v1/admin/research/run', { method: 'POST', body: JSON.stringify({ ticker: typed.ticker.trim().toUpperCase(), hypothesis: typed.hypothesis, horizon: Number(typed.horizon), candidate_limit: Number(typed.candidate_limit), costs_bps: Number(typed.costs_bps) }) });
        notify(t('research.saved'), 'ok'); await go(0, result.experiment?.id ?? null);
      } catch (err) { status.className = 't-down'; status.textContent = err.message; button.disabled = false; }
    });
  }
