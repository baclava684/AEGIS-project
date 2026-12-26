// Fragment du client SPA — Composition d'une stratégie : ses titres, leurs poids, et ce que 100 y seraient devenus.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  /** What a strategy holds, the largest weight first, and its value over the past. The table above it gave figures, and never the stocks behind them. */
  function strategyDetail(s, { open = false } = {}) {
    const parts = parseJson(s.allocations_json, []).filter((part) => part?.ticker).sort((a, b) => b.weight - a.weight);
    const dates = s.methodology?.dates ?? []; const curve = parseJson(s.curve_json, []); const share = (v, d = 1) => (num(v) === null ? t('common.dash') : `${fmt(v, d)} %`);
    if (!parts.length) return '';
    return `<details class="c-details"${open ? ' open' : ''}><summary>${t('strategies.detail', { name: esc(s.name), n: parts.length })}</summary><div class="c-details__body">
      <div class="c-table-wrap" tabindex="0" role="region" aria-label="${esc(t('strategies.detail', { name: s.name, n: parts.length }))}"><table class="c-table">
        <thead><tr><th>${t('dashboard.ticker')}</th><th>${t('dashboard.company')}</th><th>${t('dashboard.sector')}</th>${['weight', 'riskShare', 'partYield', 'partVolatility'].map((key) => `<th class="is-num">${t(`strategies.${key}`)}</th>`).join('')}</tr></thead>
        <tbody>${parts.map((part) => `<tr><td><a href="/analyses/${encodeURIComponent(part.ticker)}" data-link class="t-mono">${esc(part.ticker)}</a></td><td>${esc(part.name || t('common.dash'))}</td><td class="t-low">${part.sector ? storedLabel(part.sector) : t('common.dash')}</td>
          <td class="is-num"><strong>${share(num(part.weight) === null ? null : part.weight * 100)}</strong></td><td class="is-num">${share(part.risk_contribution_pct)}</td><td class="is-num">${share(part.dividend_yield, 2)}</td><td class="is-num">${share(part.volatility)}</td></tr>`).join('')}</tbody></table></div>
      ${curve.length > 1 && curve.length === dates.length ? `<h3 style="margin:0;font-size:15px;">${t('strategies.curve')}</h3>${viz({ label: t('strategies.curve'), height: 220, digits: 1, series: [{ name: s.name, color: 'var(--cat-1)', points: dates.map((date, i) => [date, curve[i]]), area: true }] })}<p class="t-micro">${t('strategies.curveNote')}</p>` : ''}
    </div></details>`;
  }
