// Fragment du client SPA — Comptes publiés d’une société : trois années côte à côte, et ce que le cours en vaut.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  const ACCOUNTS_SHOWN = 4;
  /** "Année 2025", "T3 2026"; a period written in another way stays as it is. */
  const accountsPeriod = (period, { inside = false } = {}) => {
    const year = /^(?:FY(\d{4})|(\d{4})-FY)$/.exec(period); if (year) return t(inside ? 'accounts.yearInside' : 'accounts.year', { n: year[1] ?? year[2] });
    const quarter = /^(\d{4})-Q([1-4])$/.exec(period); return quarter ? t('accounts.quarter', { q: quarter[2], n: quarter[1] }) : esc(period);
  };

  function accountsPanel({ earnings, price_to_earnings: ratio }) {
    const rows = earnings.slice(0, ACCOUNTS_SHOWN); if (!rows.length) return panel(t('accounts.title'), `<p>${t('accounts.none')}</p>`);
    const none = t('common.dash'); const amount = (value, currency) => { const n = num(value); return n === null ? none : t('company.billions', { v: fmt(n / 1e9), currency: esc(currency) }); };
    const cells = (e) => [amount(e.revenue, e.currency), num(e.revenue_change_pct) === null ? none : signed(e.revenue_change_pct, 1, ' %'), num(e.ebit_margin_pct) === null ? none : `${fmt(e.ebit_margin_pct, 1)} %`, num(e.eps_today) === null ? none : `${fmt(e.eps_today, 2)} ${esc(e.currency)}`, amount(e.fcf, e.currency)];
    const periods = (ratio?.periods ?? []).map((period) => accountsPeriod(period, { inside: true })).join(', '); const said = ratio?.value ? t('accounts.per', { per: fmt(ratio.value, 1), periods }) : ['loss', 'other_share_or_currency'].includes(ratio?.reason) ? t(`accounts.per.${ratio.reason}`, { periods }) : '';
    return panel(t('accounts.title'), `${said ? `<p><strong>${said}</strong></p>` : ''}
      <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('accounts.title')}"><table class="c-table">
        <thead><tr><th>${t('accounts.period')}</th>${['revenue', 'change', 'margin', 'eps', 'fcf'].map((key) => `<th class="is-num">${t(`accounts.${key}`)}</th>`).join('')}<th>${t('accounts.published')}</th><th>${t('accounts.source')}</th></tr></thead>
        <tbody>${rows.map((e) => `<tr><td style="white-space:nowrap;"><strong>${accountsPeriod(e.period)}</strong></td>${cells(e).map((cell) => `<td class="is-num">${cell}</td>`).join('')}<td style="white-space:nowrap;">${dateFr(e.date_publication)}</td><td style="overflow-wrap:anywhere;">${sourceLabel(e.source)}</td></tr>`).join('')}</tbody></table></div>
      <p class="t-micro">${t('accounts.note')}</p>`);
  }
