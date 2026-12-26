// Fragment du client SPA — Dividendes : calendrier, rendements, mois.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  async function renderDividends(state = {}) {
    const tab = ['yields', 'month'].includes(state.tab) ? state.tab : 'calendar';
    // Mois affiché (AAAA-MM) : mois courant par défaut ; la grille ne montre que des ex-dates stockées, jamais estimées.
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(state.month || '') ? state.month : marketToday().slice(0, 7);
    const [monthYear, monthIndex] = month.split('-').map(Number);
    const monthDays = new Date(Date.UTC(monthYear, monthIndex, 0)).getUTCDate();
    const shiftMonth = (delta) => { const d = new Date(Date.UTC(monthYear, monthIndex - 1 + delta, 1)); return d.toISOString().slice(0, 7); };
    const filters = { timing: 'upcoming', ...(state.filters || {}) };
    const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== ''));
    const wl = filters.watchlist ? '1' : '';
    const calendarQuery = clean({ timing: filters.timing === 'all' ? '' : filters.timing, country: filters.country, currency: filters.currency, ticker: filters.ticker, watchlist: wl, limit: '200' });
    const yieldsQuery = clean({ country: filters.country, currency: filters.currency, ticker: filters.ticker, watchlist: wl, limit: '200' });
    const monthQuery = clean({ from: `${month}-01`, to: `${month}-${String(monthDays).padStart(2, '0')}`, country: filters.country, currency: filters.currency, ticker: filters.ticker, watchlist: wl, limit: '500' });
    const [events, yields, monthEvents] = await Promise.all([
      api(`/api/v1/dividends?${new URLSearchParams(calendarQuery)}`),
      api(`/api/v1/dividends/yields?${new URLSearchParams(yieldsQuery)}`),
      api(`/api/v1/dividends?${new URLSearchParams(monthQuery)}`),
    ]);
    // Vue « à venir » vide : les sources gratuites publient surtout des détachements passés. On l'indique
    // avec le nombre réel de détachements passés plutôt qu'une page vide sans explication.
    let pastHint = ''; let landmarks = '';
    if (filters.timing === 'upcoming' && !events.data.length) {
      const [past, calendar] = await Promise.all([api(`/api/v1/dividends?${new URLSearchParams(clean({ ...calendarQuery, timing: 'past', limit: '1' }))}`).catch(() => null), api('/api/v1/calendar').catch(() => null)]);
      const asked = (filters.ticker || '').trim().toUpperCase(); if (!filters.country && !filters.currency) landmarks = yearLaterPanel((calendar?.a_year_later ?? []).filter((d) => !asked || d.ticker === asked));
      const n = past?.pagination.total ?? 0;
      if (n > 0) pastHint = ` ${t('dividends.pastAvailable', { n })}`;
    }
    const missing = t('common.missing');
    const money = (amount, currency) => (amount === null || amount === undefined ? missing : `${fmt(amount, 4)} ${esc(currency || '')}`);
    const day = (d) => (d ? esc(dateFr(d) || d) : missing);
    const reasonLabel = (r) => t(`dividends.reason.${r}`);
    const flagChip = (f) => `<span class="c-chip ${f.startsWith('high_yield') ? 'c-chip--warn' : 'c-chip--fait'}">${t(`dividends.flag.${f}`)}</span>`;
    const calendarRows = events.data.map((e) => `<tr>
        <td><a href="/analyses/${encodeURIComponent(e.ticker)}" data-link>${esc(e.ticker)}</a><br><span class="t-micro">${esc(e.name)} · ${esc(e.country)}</span></td>
        <td class="is-num">${money(e.amount, e.currency)}${e.currency_differs_from_listing ? `<br><span class="c-chip c-chip--warn">${t('dividends.currencyDiffers', { listing: esc(e.listing_currency) })}</span>` : ''}</td>
        <td>${day(e.ex_date)}<br>${e.status === 'cancelled' ? '' : `<span class="c-chip ${e.status === 'estimated' ? 'c-chip--estimation' : e.timing === 'undated' ? 'c-chip--missing' : 'c-chip--fait'}">${t(`dividends.timing.${e.timing}`)}</span>`}</td>
        <td>${day(e.pay_date)}</td>
        <td>${day(e.announce_date)}${e.known_at ? `<br><span class="t-micro">${t('dividends.knownAt', { date: esc(dateFr(e.known_at) || e.known_at), basis: t(`dividends.knownBasis.${e.known_at_basis}`) })}</span>` : ''}</td>
        <td>${esc(t(`dividends.status.${['announced', 'paid', 'estimated', 'cancelled'].includes(e.status) ? e.status : 'unknown'}`))}<br><span class="t-micro">${storedLabel(e.label)}</span></td>
        <td style="font-size:12px;">${sourceLabel(e.source)}<br><span class="t-micro">${t('dividends.storedAt')} ${esc(dateTimeFr(e.stored_at) || e.stored_at || '')}</span></td>
      </tr>`).join('') || `<tr><td colspan="7">${t('dividends.noEvents')}${pastHint}</td></tr>`;
    const yieldRows = yields.data.map((r) => {
      const c = r.calculation;
      const calc = r.yield_pct !== null
        ? t('dividends.calcLine', { sum: fmt(c.trailing_sum, 4), cur: esc(r.listing_currency), n: c.payments_in_window.length, close: price(c.reference_price.close), date: esc(dateFr(c.reference_price.date) || c.reference_price.date) })
        : `<span class="c-chip c-chip--missing">${reasonLabel(r.unavailable_reason)}</span>${r.unavailable_reason === 'divergent_sources' ? `<br><span style="font-size:12px;">${c.payments_in_window.filter((p) => p.divergent).map((p) => `${esc(p.ex_date)}${t('common.colon')}${p.sources.map((src) => `${fmt(src.amount, 4)} ${esc(src.currency)} (${sourceLabel(src.source)})`).join(' ≠ ')}`).join('<br>')}</span>` : ''}`;
      return `<tr>
        <td><a href="/analyses/${encodeURIComponent(r.ticker)}" data-link>${esc(r.ticker)}</a><br><span class="t-micro">${esc(r.name)} · ${esc(r.country)}</span></td>
        <td class="is-num">${r.yield_pct !== null ? `${fmt(r.yield_pct, 2)} %` : missing}</td>
        <td style="font-size:12.5px;">${calc}</td>
        <td>${t(`dividends.freq.${r.observed_frequency.label}`)}<br><span class="t-micro">${t('dividends.freqCount', { n: r.observed_frequency.payments_24m })}</span></td>
        <td>${r.flags.map(flagChip).join(' ') || t('common.dash')}</td>
        <td style="font-size:12.5px;">${r.sustainability.payout_ratio !== null
          ? `${t('dividends.payout', { pct: fmt(r.sustainability.payout_ratio * 100, 1) })}<br><span class="t-micro">${t('dividends.cover', { x: fmt(r.sustainability.earnings_cover, 2), periods: esc([...new Set([r.sustainability.eps_periods.at(-1), r.sustainability.eps_periods[0]])].join(' → ')) })}${r.sustainability.currency_assumption ? ` ${t('dividends.epsCurrencyAssumed')}` : ''}</span>${(r.sustainability.flags || []).includes('payout_above_earnings') ? `<br><span class="c-chip c-chip--warn">${t('dividends.payoutAbove')}</span>` : ''}`
          : `${missing}<br><span class="t-micro">${esc(storedSentence(r.sustainability.reason || ''))}</span>`}</td>
      </tr>`;
    }).join('') || `<tr><td colspan="6">${t('dividends.noYields')}</td></tr>`;
    const byDay = new Map();
    for (const e of monthEvents.data) if (e.ex_date) byDay.set(e.ex_date, [...(byDay.get(e.ex_date) || []), e]);
    // Une société par jour : ses lignes sont listées par source. Plusieurs sources aux montants différents ⇒ divergence
    // signalée (jamais un choix silencieux) ; plusieurs lignes d'une même source = versements distincts.
    const eventChip = (rows) => {
      const first = rows[0];
      const sources = [...new Set(rows.map((r) => r.source))];
      const totals = sources.map((src) => rows.filter((r) => r.source === src && r.status !== 'cancelled').reduce((sum, r) => sum + (r.amount ?? 0), 0));
      const divergent = sources.length > 1 && new Set(totals.map((v) => Math.round(v * 1e6))).size > 1;
      const detail = rows.map((r) => `${money(r.amount, r.currency)}${r.status === 'cancelled' || r.status === 'estimated' ? ` · ${esc(t(`dividends.status.${r.status}`))}` : ''} (${sourceLabel(r.source)})`).join('<br>');
      return `<li><a href="/analyses/${encodeURIComponent(first.ticker)}" data-link>${esc(first.ticker)}</a>${divergent ? ` <span class="c-chip c-chip--warn">${t('alerts.sources.divergent')}</span>` : sources.length > 1 ? ` <span class="t-micro">${t('dividends.monthSources', { n: sources.length })}</span>` : ''}<br><span class="t-micro">${detail}</span></li>`;
    };
    const groupTickers = (list) => [...list.reduce((m, e) => m.set(e.ticker, [...(m.get(e.ticker) || []), e]), new Map()).values()];
    const firstWeekday = (new Date(Date.UTC(monthYear, monthIndex - 1, 1)).getUTCDay() + 6) % 7; // lundi = 0
    const cells = [...Array(firstWeekday).fill(null), ...Array.from({ length: monthDays }, (_, i) => i + 1)];
    while (cells.length % 7) cells.push(null);
    const weeks = Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
    const today = marketToday();
    const isoDay = (d) => `${month}-${String(d).padStart(2, '0')}`;
    const monthLabel = new Date(Date.UTC(monthYear, monthIndex - 1, 1)).toLocaleDateString(document.documentElement.lang || 'fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const weekdayNames = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)).toLocaleDateString(document.documentElement.lang || 'fr-FR', { weekday: 'short', timeZone: 'UTC' }));
    const monthGrid = `<div class="c-table-wrap c-month-grid" tabindex="0" role="region" aria-label="${esc(monthLabel)}"><table class="c-table" data-export="off" style="table-layout:fixed;">
        <caption class="t-micro" style="text-align:left;caption-side:top;padding:4px 0;">${t('dividends.monthCaption', { month: esc(monthLabel) })}</caption>
        <thead><tr>${weekdayNames.map((w) => `<th scope="col">${esc(w)}</th>`).join('')}</tr></thead>
        <tbody>${weeks.map((week) => `<tr>${week.map((d) => (d === null ? '<td aria-hidden="true"></td>' : `<td style="vertical-align:top;${isoDay(d) === today ? 'outline:2px solid var(--accent-line);outline-offset:-2px;' : ''}"><span class="t-micro"${isoDay(d) === today ? ' aria-current="date"' : ''}>${d}</span>${byDay.has(isoDay(d)) ? `<ul style="list-style:none;margin:4px 0 0;padding:0;display:grid;gap:2px;font-size:12.5px;">${groupTickers(byDay.get(isoDay(d))).map(eventChip).join('')}</ul>` : ''}</td>`)).join('')}</tr>`).join('')}</tbody>
      </table></div>`;
    const monthAgenda = `<ol class="c-month-agenda" style="list-style:none;margin:0;padding:0;display:grid;gap:8px;">${[...byDay.keys()].sort().map((d) => `<li class="c-card" style="padding:10px;"><strong>${day(d)}</strong><ul style="list-style:none;margin:4px 0 0;padding:0;display:grid;gap:2px;">${groupTickers(byDay.get(d)).map(eventChip).join('')}</ul></li>`).join('') || `<li>${t('dividends.monthEmpty')}</li>`}</ol>`;
    root.innerHTML = `<section style="display:grid;gap:20px;">
      <h1>${t('dividends.title')}</h1>
      <p>${t('dividends.intro')}</p>
      <form id="dividend-filters" class="c-card c-filters">
        ${choiceGroup({ name: 'timing', id: 'div-timing', label: t('dividends.filterTiming'), selected: filters.timing || 'upcoming', options: ['upcoming', 'past', 'undated', 'all'].map((v) => ({ value: v, label: t(`dividends.timingFilter.${v}`) })) })}
        <div class="c-field"><label for="div-ticker">${t('dividends.filterTicker')}</label><input id="div-ticker" name="ticker" maxlength="24" value="${esc(filters.ticker || '')}" placeholder="TTE.PA"></div>
        <div class="c-field"><label for="div-country">${t('dividends.filterCountry')}</label><input id="div-country" name="country" maxlength="2" value="${esc(filters.country || '')}" placeholder="FR"></div>
        <div class="c-field"><label for="div-currency">${t('dividends.filterCurrency')}</label><input id="div-currency" name="currency" maxlength="3" value="${esc(filters.currency || '')}" placeholder="EUR"></div>
        <label style="display:flex;gap:6px;align-items:center;min-height:44px;"><input type="checkbox" name="watchlist" value="1" ${filters.watchlist ? 'checked' : ''}> ${t('dividends.filterWatchlist')}</label>
        <button class="c-btn" type="submit">${t('dividends.apply')}</button>
      </form>
      <div role="tablist" aria-label="${t('dividends.title')}" style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" role="tab" id="div-tab-calendar" aria-controls="div-panel-calendar" aria-selected="${tab === 'calendar'}" tabindex="${tab === 'calendar' ? '0' : '-1'}" class="c-btn c-btn--sm ${tab === 'calendar' ? 'c-btn--primary' : 'c-btn--ghost'}">${t('dividends.tabCalendar')}</button>
        <button type="button" role="tab" id="div-tab-month" aria-controls="div-panel-month" aria-selected="${tab === 'month'}" tabindex="${tab === 'month' ? '0' : '-1'}" class="c-btn c-btn--sm ${tab === 'month' ? 'c-btn--primary' : 'c-btn--ghost'}">${t('dividends.tabMonth')}</button>
        <button type="button" role="tab" id="div-tab-yields" aria-controls="div-panel-yields" aria-selected="${tab === 'yields'}" tabindex="${tab === 'yields' ? '0' : '-1'}" class="c-btn c-btn--sm ${tab === 'yields' ? 'c-btn--primary' : 'c-btn--ghost'}">${t('dividends.tabYields')}</button>
      </div>
      <section role="tabpanel" id="div-panel-calendar" aria-labelledby="div-tab-calendar" ${tab === 'calendar' ? '' : 'hidden'} style="display:grid;gap:12px;">
        <p class="t-micro">${t('dividends.calendarCoverage', { total: events.pagination.total, excluded: events.coverage.excluded_ineligible_sources })} ${events.pagination.has_more ? t('dividends.truncated', { shown: events.data.length, total: events.pagination.total }) : ''}</p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('dividends.tabCalendar')}"><table class="c-table">
          <thead><tr><th>${t('dividends.colCompany')}</th><th class="is-num">${t('dividends.colAmount')}</th><th>${t('dividends.colExDate')}</th><th>${t('dividends.colPayDate')}</th><th>${t('dividends.colAnnounce')}</th><th>${t('dividends.colStatus')}</th><th>${t('dividends.colSource')}</th></tr></thead>
          <tbody>${calendarRows}</tbody></table></div>
        ${landmarks}
        <div class="c-card">${events.warnings.map((w) => `<p>${storedLabel(w)}</p>`).join('')}</div>
      </section>
      <section role="tabpanel" id="div-panel-month" aria-labelledby="div-tab-month" ${tab === 'month' ? '' : 'hidden'} style="display:grid;gap:12px;">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="div-month-prev" aria-label="${t('dividends.monthPrev')}">←</button>
          <h2 style="margin:0;font-size:18px;text-transform:capitalize;" aria-live="polite">${esc(monthLabel)}</h2>
          <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="div-month-next" aria-label="${t('dividends.monthNext')}">→</button>
          <span class="t-micro">${t('dividends.monthCount', { n: monthEvents.pagination.total, days: byDay.size })}${monthEvents.pagination.has_more ? ` · ${t('dividends.truncated', { shown: monthEvents.data.length, total: monthEvents.pagination.total })}` : ''}</span>
        </div>
        ${monthGrid}
        ${monthAgenda}
        <p class="t-micro" style="margin:0;">${t('dividends.monthNote')}</p>
      </section>
      <section role="tabpanel" id="div-panel-yields" aria-labelledby="div-tab-yields" ${tab === 'yields' ? '' : 'hidden'} style="display:grid;gap:12px;">
        <div class="c-card" role="note"><strong>${t('dividends.yieldWarningTitle')}</strong><p style="margin:6px 0 0;">${t('dividends.yieldWarning')}</p></div>
        <p class="t-micro">${esc(storedSentence(yields.method.definition))} ${t('dividends.priceAge', { days: yields.method.price_max_age_days })}</p>
        <p class="t-micro">${t('dividends.yieldsCoverage', { ranked: yields.coverage.ranked, unavailable: yields.coverage.unavailable, excluded: yields.coverage.excluded_ineligible_sources_in_window })} ${yields.pagination.has_more ? t('dividends.truncated', { shown: yields.data.length, total: yields.pagination.total }) : ''}</p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('dividends.tabYields')}"><table class="c-table">
          <thead><tr><th>${t('dividends.colCompany')}</th><th class="is-num">${t('dividends.colYield')}</th><th>${t('dividends.colCalc')}</th><th>${t('dividends.colFrequency')}</th><th>${t('dividends.colFlags')}</th><th>${t('dividends.colSustainability')}</th></tr></thead>
          <tbody>${yieldRows}</tbody></table></div>
        <div class="c-card">${yields.warnings.map((w) => `<p>${storedLabel(w)}</p>`).join('')}</div>
      </section>
    </section>`;
    const tabs = [...root.querySelectorAll('[role="tab"]')];
    const select = (next, focus = false) => {
      for (const btn of tabs) {
        const on = btn === next;
        btn.setAttribute('aria-selected', String(on));
        btn.tabIndex = on ? 0 : -1;
        btn.classList.toggle('c-btn--primary', on);
        btn.classList.toggle('c-btn--ghost', !on);
        document.getElementById(btn.getAttribute('aria-controls')).hidden = !on;
      }
      if (focus) next.focus();
    };
    tabs.forEach((btn, i) => {
      btn.addEventListener('click', () => select(btn));
      btn.addEventListener('keydown', (e) => {
        const map = { ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 };
        if (e.key in map) { e.preventDefault(); select(tabs[map[e.key]], true); }
      });
    });
    const currentTab = () => ({ 'div-tab-yields': 'yields', 'div-tab-month': 'month' })[tabs.find((b) => b.getAttribute('aria-selected') === 'true')?.id] || 'calendar';
    for (const [id, delta] of [['div-month-prev', -1], ['div-month-next', 1]]) {
      document.getElementById(id).addEventListener('click', () => renderDividends({ tab: 'month', month: shiftMonth(delta), filters })
        .then(() => document.getElementById(id)?.focus()).catch((err) => notify(err.message, 'error')));
    }
    document.getElementById('dividend-filters').addEventListener('submit', (e) => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      const current = currentTab();
      renderDividends({ tab: current, month, filters: {
        timing: String(form.get('timing') || 'upcoming'),
        ticker: String(form.get('ticker') || '').trim().toUpperCase(),
        country: String(form.get('country') || '').trim().toUpperCase(),
        currency: String(form.get('currency') || '').trim().toUpperCase(),
        watchlist: form.get('watchlist') === '1',
      } }).catch((err) => notify(err.message, 'error'));
    });
  }

