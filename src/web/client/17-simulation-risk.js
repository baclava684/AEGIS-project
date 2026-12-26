// Fragment du client SPA — Portefeuille simulé et centre de risque.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  const ORDER_TONE = { filled: 'up', rejected: 'down', error: 'down', cancelled: 'missing', expired: 'missing', accepted: 'accent', partially_filled: 'accent' };
  const orderChip = (s) => `<span class="c-chip c-chip--${ORDER_TONE[s] || 'fait'}">${t(`order.${s}`)}</span>`;
  const ORDER_REASONS = new Set(['not_triggered', 'no_market_bar', 'bar_incomplete', 'no_reported_volume', 'volume_cap', 'capacity', 'time_in_force', 'portfolio_archived', 'stock_split']);
  const RULE_CODES = /^risk:([a-z_,]+)$/;
  /** Motif d'un ordre : codes du moteur de risque traduits, sinon texte du serveur échappé. */
  const orderReason = (reason) => {
    if (!reason) return '';
    const m = RULE_CODES.exec(reason);
    if (m) return m[1].split(',').map((r) => t(`rule.${r}`)).join(', ');
    const fill = /^([\d.]+) @ ([\d.]+)$/.exec(reason);
    if (fill) return `${fmt(fill[1], 0)} × ${fmt(fill[2])}`;
    if (reason === 'user_request') return t('sim.byUser');
    if (['emergency_shutdown', 'simulation_suspended'].includes(reason)) return t(`rule.${reason}`);
    return ORDER_REASONS.has(reason) ? t(`orderReason.${reason}`) : esc(reason);
  };
  const PERCENT_RULES = new Set(['order_size', 'position_size', 'gross_exposure', 'sector_exposure', 'liquidity', 'volatility', 'market_anomaly']);
  /** One limit that is broken, with what was measured and what is allowed: "Order size: 11.7 %, 5.0 % at most". */
  function brokenLimit(k) {
    if (k.missing || num(k.observed) === null || num(k.limit) === null) return t(`rule.${k.rule}`);
    const unit = PERCENT_RULES.has(k.rule) ? ' %' : ''; const observed = Math.abs(k.observed);
    // As many decimals as it takes to tell the two numbers apart: "5.0 %, 5.0 % at most" would explain nothing.
    let digits = k.rule === 'correlation' || (unit && !Number.isInteger(k.limit * 10)) ? 2 : unit ? 1 : 0; while (digits < 4 && observed !== k.limit && fmt(observed, digits) === fmt(k.limit, digits)) digits += 1;
    return `${t(`rule.${k.rule}`)}${t('common.colon')}${t(['history', 'no_short_selling'].includes(k.rule) ? `sim.over.${k.rule}` : 'sim.over', { value: `${fmt(observed, digits)}${unit}`, limit: `${fmt(k.limit, digits)}${unit}` })}`;
  }

  /** Why an order was refused: each limit with what the order made of it, and the quantity that would have been accepted. "Order size" alone taught nothing. */
  function refusal(order) {
    const { breaches = [], largest_quantity: largest } = order.risk ?? {};
    if (order.status !== 'rejected' || !breaches.length) return orderReason(order.reason);
    const said = breaches.map(brokenLimit);
    return `${said.join('<br>')}${num(largest) === null ? '' : `<br><strong>${largest > 0 ? t('sim.largest', { n: fmt(largest, 0) }) : t('sim.largestNone')}</strong>`}`;
  }

  /** Dividends of the shares held that the portfolio could not count, and why. */
  const heldBackDividends = (list) => (list?.length ? `<div class="c-card" role="note"><strong>${t('sim.heldTitle')}</strong>${list.slice(0, 5).map((d) => `<p class="t-micro" style="margin:0;">${t(`sim.held.${d.reason}`, {
    ticker: esc(d.ticker), date: dateFr(d.ex_date), amounts: d.sources.map((s) => esc(`${perShare(s.amount)} ${s.currency ?? ''}`.trim())).join(' · ') })}</p>`).join('')}</div>` : '');
  /** Détail d'un événement de risque : « buy 900 AIR.PA — risk:cash » devient lisible, le reste est échappé tel quel. */
  const eventDetail = (detail) => {
    const m = /^(buy|sell) (\d+) (\S+) — (.+)$/.exec(detail || '');
    return m ? `${t(`sim.${m[1]}`)} ${fmt(m[2], 0)} ${esc(m[3])}${t('common.colon')}${orderReason(m[4])}` : esc(detail || '');
  };
  /** Clé d'idempotence d'un formulaire : un double clic ou une relance réseau ne crée qu'un ordre. */
  const orderKey = () => `ui-${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`}`;

  /** "4 for 1", or "1 for 10" for a reverse split. A provider ratio such as 1.5 reads "3 for 2". */
  const splitWords = (ratio) => { for (let old = 1; old <= 100; old += 1) if (Math.abs(ratio * old - Math.round(ratio * old)) < 1e-6 && Math.round(ratio * old) > 0) return t('sim.splitRatio', { a: Math.round(ratio * old), b: old }); return `× ${fmt(ratio, 4)}`; };
  const splitNotes = (pf) => (pf.splits || []).map((s) => `<p class="t-micro">${t('sim.splitNote', { ticker: esc(s.ticker), ratio: splitWords(s.ratio), date: dateFr(s.ex_date), before: fmt(s.quantity_before, 0), after: fmt(s.quantity_after, 0) })}${s.cash > 0 ? ` ${t('sim.splitCash', { amount: `${val(s.cash)} ${esc(pf.currency)}` })}` : ''}</p>`).join('');

  function sharePanel(title, rows, foot = '') {
    const max = Math.max(1, ...rows.map((r) => r.pct));
    return panel(title, rows.length ? `<ul class="c-bars">${rows.map((r) => barRow({ label: esc(r.label), value: r.pct, max, text: `${fmt(r.pct, 1)} %` })).join('')}</ul>` : `<p>${t('sim.noPositions')}</p>`, { foot });
  }

  /**
   * The basket of reference over the life of the portfolio, brought to the same start: a gain says little without what the market did meanwhile. `null` when it does not cover the
   * first and the last day of the portfolio, a week apart at most: it would compare two periods.
   */
  function marketBeside(equity, index = []) {
    if (equity.length < 2 || !index?.length) return null;
    const [from, to] = [equity[0], equity.at(-1)]; const near = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) <= 7 * 86_400_000;
    const inside = index.filter(([date]) => date >= from[0] && date <= to[0]); const before = index.filter(([date]) => date <= from[0]).at(-1) ?? inside[0];
    if (inside.length < 2 || !near(before[0], from[0]) || !near(inside.at(-1)[0], to[0]) || !(before[1] > 0)) return null;
    return { change: (inside.at(-1)[1] / before[1] - 1) * 100, points: inside.map(([date, level]) => [date, level / before[1] * from[1]]) };
  }

  /** Portefeuille (synthèse), exposition et ordres : trois pages sur la même réponse d'API. */
  async function renderPortfolio(view = 'overview') {
    const again = drawAgain(renderPortfolio);
    root.innerHTML = skeleton();
    const [{ portfolio: pf }, ordersPayload, scopes, market] = await Promise.all([api('/api/v1/paper'), api('/api/v1/paper/orders?limit=100'), sessionScopes(), view === 'overview' ? api('/api/v1/regime').catch(() => null) : null]);
    const writer = canDo(scopes, 'write:analyses');
    if (!pf) {
      root.innerHTML = `<div class="l-stack">${pageHeader(t('nav.g.portfolio'), t('sim.title'))}
        <section class="c-panel">${emptyState(t('sim.none'), t('sim.noneHint'), writer ? '' : loginHint('write:analyses'))}
        ${writer ? `<form id="sim-create" class="c-panel__body"><div class="c-form"><div class="c-field"><label for="sim-name">${t('sim.name')}</label><input id="sim-name" maxlength="80" value="${t('sim.defaultName')}"></div><div class="c-field"><label for="sim-cash">${t('sim.capital')}</label><input id="sim-cash" type="number" min="1000" max="100000000" step="1000" value="100000" required></div><button class="c-btn c-btn--primary">${t('sim.create')}</button></div></form>` : ''}</section></div>`;
      const form = document.getElementById('sim-create');
      if (writer && form) form.addEventListener('submit', async (e) => {
        e.preventDefault();
        try { await api('/api/v1/paper/portfolio', { method: 'POST', body: JSON.stringify({ name: document.getElementById('sim-name').value, initial_cash: Number(document.getElementById('sim-cash').value) }) }); await again(view); } catch (err) { notify(err.message, 'error'); }
      });
      return;
    }
    const cur = esc(pf.currency);
    const orders = ordersPayload.orders;
    const equityPoints = pf.curve.map((p) => [p.date, p.equity]); const basket = marketBeside(equityPoints, market?.regime?.index);
    const orders_ = view === 'orders'; const overview = view === 'overview';
    root.innerHTML = `<div class="l-stack">
      ${pageHeader(t('sim.kicker', { date: pf.last_session ? t('cc.asOf', { date: dateFr(pf.last_session) }) : '' }), view === 'exposure' ? t('nav.exposure') : orders_ ? t('nav.simulation') : storedLabel(pf.name), writer && !orders_ ? '' : writer ? `<button type="button" class="c-btn c-btn--sm" id="sim-process">${t('sim.process')}</button><button type="button" class="c-btn c-btn--ghost c-btn--sm" id="sim-archive">${t('sim.archive')}</button>` : `<a href="/admin" data-link class="c-btn c-btn--ghost c-btn--sm">${t('cc.loginToAct')}</a>`)}
      ${pf.protection.state !== 'active' ? `<div class="c-card" role="alert" style="border-color:var(--down);"><strong>${t(`risk.protection.${pf.protection.state}`)}</strong><span>${esc(storedSentence(pf.protection.reason || ''))}</span></div>` : ''}
      ${strip([
        { k: t('sim.equity'), v: `${val(pf.equity, 0)} ${cur}`, n: kindTag('simulated') },
        { k: t('sim.return'), v: `<span class="${signedClass(pf.return_pct)}">${signed(pf.return_pct, 2, ' %')}</span>`, n: `${t('sim.returnNote', { capital: `${fmt(pf.initial_cash, 0)} ${cur}` })}${basket ? `<br>${t('sim.marketReturn', { change: signed(basket.change, 2, '\u00a0%') })}` : ''}` },
        { k: t('sim.drawdown'), v: val(pf.drawdown_pct, 2, ' %') },
        { k: t('sim.cash'), v: `${val(pf.cash, 0)} ${cur}` },
        { k: t('sim.costs'), v: `${val(pf.costs.fees + pf.costs.taxes + pf.costs.slippage)} ${cur}`,
          n: [t('sim.costsNote', { n: pf.costs.fills, tax: `${val(pf.costs.taxes)} ${cur}` }), pf.costs.purchases_without_tax ? t('sim.untaxed', { n: pf.costs.purchases_without_tax }) : '', pf.costs.tax_list_outdated ? t('sim.taxListOutdated') : ''].filter(Boolean).join('<br>') },
        { k: t('sim.dividends'), v: `${val(pf.dividends)} ${cur}`, n: pf.reconciliation.ok ? t('sim.reconciled') : `<span class="t-down">${t('sim.notReconciled')}</span>` },
      ])}
      ${heldBackDividends(pf.dividends_held_back)}
      ${overview ? `<div class="c-asym">
        ${panel(t('sim.curve'), equityPoints.length > 1 ? viz({ label: t('sim.curve'), height: 240, digits: 0, series: [{ name: t('sim.curve'), color: 'var(--info)', points: equityPoints, area: true }, ...(basket ? [{ name: t('sim.market'), color: 'var(--text-mid)', dash: true, points: basket.points }] : [])] }) : `<p>${t('sim.curveEmpty')}</p>`, { tag: kindTag('simulated'), foot: basket ? t('sim.marketNote', { n: fmt(market.regime.basket?.size, 0), invested: `${fmt(pf.equity > 0 ? (1 - pf.cash / pf.equity) * 100 : 0, 0)} %` }) : '' })}
        ${equityPoints.length > 1 ? panel(t('sim.drawdownCurve'), viz({ label: t('sim.drawdownCurve'), height: 240, digits: 2, unit: ' %', zero: true, series: [{ name: t('sim.drawdown'), color: 'var(--down)', points: pf.curve.map((p) => [p.date, -p.drawdown_pct]), area: true }] }), { tag: kindTag('simulated'), link: seeLink('/risque') }) : ''}
      </div>
        ${panel(t('sim.positions'), pf.positions.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('sim.positions')}"><table class="c-table"><thead><tr><th scope="col">${t('decisions.ticker')}</th><th scope="col" class="is-num">${t('sim.quantity')}</th><th scope="col" class="is-num">${t('sim.costBasis')}</th><th scope="col" class="is-num">${t('sim.price')}</th><th scope="col" class="is-num">${t('sim.value')}</th><th scope="col" class="is-num">${t('sim.weight')}</th><th scope="col" class="is-num">${t('sim.pnl')}</th></tr></thead><tbody>${pf.positions.map((p) => `<tr><td><a href="/decisions/${encodeURIComponent(p.ticker)}" data-link class="t-mono">${esc(p.ticker)}</a><br><span class="t-micro">${esc(p.name || '')}</span></td><td class="is-num">${fmt(p.quantity, 0)}</td><td class="is-num">${val(p.cost_basis)}</td><td class="is-num" title="${esc(p.price_date || '')}">${(num(p.price) === null ? missingTag() : price(p.price))}</td><td class="is-num">${val(p.value)}</td><td class="is-num">${val(p.weight_pct, 1, ' %')}</td><td class="is-num ${signedClass(p.unrealized_pnl, 2)}">${signed(p.unrealized_pnl)}${p.cost_basis > 0 && num(p.unrealized_pnl) !== null ? `<br><span class="t-micro">${signed(p.unrealized_pnl / p.cost_basis * 100, 1, ' %')}</span>` : ''}</td></tr>`).join('')}</tbody></table></div>` : `<div class="c-empty"><p>${t('sim.noPositions')}</p></div>`, { flush: true, link: seeLink('/portefeuille/exposition'), foot: splitNotes(pf) })}` : ''}
      ${view === 'exposure' ? `<div class="c-grid-2">
        ${sharePanel(t('sim.allocation'), [...pf.exposure.weights.map((w) => ({ label: [w.ticker, pf.positions.find((p) => p.ticker === w.ticker)?.name].filter(Boolean).join(' · '), pct: w.weight_pct })), { label: t('sim.cash'), pct: (pf.cash / pf.equity) * 100 }])}
        ${sharePanel(t('risk.exposure'), pf.exposure.sectors.map((x) => ({ label: x.sector ? storedText(x.sector) : t('risk.unknownSector'), pct: x.weight_pct })))}
        ${panel(t('risk.limits'), limitBars(pf.exposure.limits), { link: seeLink('/risque/politique') })}
      </div>` : ''}
      ${orders_ && writer ? panel(t('sim.newOrder'), `<form id="sim-order" class="l-stack" novalidate><div class="c-form">
          <div class="c-field"><label for="so-ticker">${t('decisions.ticker')}</label><input id="so-ticker" required maxlength="32" autocapitalize="characters" autocomplete="off" placeholder="AIR.PA"></div>
          <div class="c-field"><label for="so-qty">${t('sim.quantity')}</label><input id="so-qty" type="number" min="1" step="1" required></div>
          <div class="c-field"><label for="so-price">${t('sim.orderPrice')}</label><input id="so-price" type="number" min="0" step="any" disabled></div>
        </div><div class="c-list__row" style="justify-content:flex-start;gap:20px;align-items:flex-end;">
          ${choiceGroup({ name: 'so-side', label: t('sim.side'), options: ['buy', 'sell'].map((v) => ({ value: v, label: t(`sim.${v}`) })) })}
          ${choiceGroup({ name: 'so-type', label: t('sim.type'), options: ['market', 'limit', 'stop'].map((v) => ({ value: v, label: t(`sim.type.${v}`) })) })}
          ${choiceGroup({ name: 'so-tif', label: t('sim.tif'), options: ['day', 'gtc'].map((v) => ({ value: v, label: t(`sim.tif.${v}`) })) })}
          <button class="c-btn c-btn--primary">${t('sim.submit')}</button></div><p id="so-result" role="status" class="t-micro"></p></form>`, { tag: kindTag('simulated') }) : ''}
      ${orders_ ? panel(t('sim.orders'), orders.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('sim.orders')}"><table class="c-table"><thead><tr><th scope="col">${t('sim.created')}</th><th scope="col">${t('decisions.ticker')}</th><th scope="col">${t('sim.side')}</th><th scope="col">${t('sim.type')}</th><th scope="col" class="is-num">${t('sim.quantity')}</th><th scope="col">${t('cc.status')}</th><th scope="col">${t('cc.reason')}</th><th scope="col"></th></tr></thead><tbody>${orders.map((o) => `<tr><td class="t-num" style="white-space:nowrap;">${dateTimeFr(o.created)}</td><td class="t-mono">${esc(o.ticker)}</td><td>${t(`sim.${o.side}`)}</td><td style="white-space:nowrap;">${t(`sim.type.${o.type}`)}${o.limit_price || o.stop_price ? ` ${fmt(o.limit_price || o.stop_price)}` : ''}</td><td class="is-num">${fmt(o.filled_quantity, 0)} / ${fmt(o.quantity, 0)}</td><td>${orderChip(o.status)}</td><td>${refusal(o)}</td><td style="white-space:nowrap;"><button type="button" class="c-btn c-btn--ghost c-btn--sm" data-order="${esc(o.id)}">${t('sim.detail')}</button>${o.opened_session ? ` <span class="t-micro">${t('sim.sessionOpened', { date: dateFr(o.opened_session) })}</span>` : writer && ['accepted', 'partially_filled'].includes(o.status) ? ` <button type="button" class="c-btn c-btn--danger c-btn--sm" data-cancel-order="${esc(o.id)}">${t('sim.cancel')}</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : `<div class="c-empty"><p>${t('sim.noOrders')}</p></div>`, { flush: true }) : ''}
      <div id="sim-order-detail" tabindex="-1"></div>
    </div>`;
    mountViz();
    const act = async (fn, done) => { try { const out = await fn(); notify(done(out), 'ok'); await again(view); } catch (err) { notify(err.message, 'error'); } };
    root.querySelectorAll('[data-order]').forEach((b) => b.addEventListener('click', () => showOrder(b.dataset.order)));
    root.querySelectorAll('[data-cancel-order]').forEach((b) => b.addEventListener('click', () => act(() => api(`/api/v1/paper/orders/${b.dataset.cancelOrder}/cancel`, { method: 'POST', body: '{}' }), () => t('sim.cancelled'))));
    if (!writer || !orders_) return;
    document.getElementById('sim-process').addEventListener('click', () => act(() => api('/api/v1/paper/process', { method: 'POST', body: '{}' }), (o) => `${t('sim.processed', { n: o.sessions })}${o.waiting_for?.length ? ` ${t('sim.waiting', { tickers: o.waiting_for.join(', ') })}` : ''}`));
    document.getElementById('sim-archive').addEventListener('click', () => { if (window.confirm(t('sim.archiveConfirm'))) act(() => api('/api/v1/paper/portfolio', { method: 'POST', body: JSON.stringify({ action: 'archive' }) }), () => t('sim.archive')); });
    const form = document.getElementById('sim-order');
    const priceField = document.getElementById('so-price');
    let key = orderKey();
    form.addEventListener('change', () => { priceField.disabled = choiceValue(form, 'so-type') === 'market'; });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const type = choiceValue(form, 'so-type');
      const body = { ticker: document.getElementById('so-ticker').value.trim().toUpperCase(), side: choiceValue(form, 'so-side'), type, quantity: Number(document.getElementById('so-qty').value), time_in_force: choiceValue(form, 'so-tif'), client_order_id: key };
      if (type !== 'market') body[`${type}_price`] = Number(priceField.value);
      const result = document.getElementById('so-result');
      try {
        const { order, duplicate } = await api('/api/v1/paper/orders', { method: 'POST', body: JSON.stringify(body) });
        key = orderKey();
        notify(duplicate ? t('sim.duplicate') : order.status === 'rejected' ? t('sim.rejected', { reason: refusal(order).replaceAll('<br>', '. ').replace(/<[^>]+>/g, '') }) : t('sim.accepted'), order.status === 'rejected' ? 'error' : 'ok');
        await again(view);
      } catch (err) { result.textContent = err.message; result.className = 't-down'; }
    });
  }

  async function showOrder(id) {
    const host = document.getElementById('sim-order-detail');
    try {
      const { order, events, fills } = await api(`/api/v1/paper/orders/${encodeURIComponent(id)}`);
      const checks = order.risk?.checks || [];
      host.innerHTML = panel(`${esc(order.ticker)} · ${t(`sim.${order.side}`)} ${fmt(order.quantity, 0)}`, `<div class="c-grid-3">
        <div class="l-stack" style="gap:8px;"><h3>${t('sim.events')}</h3><ol class="c-timeline">${events.map((ev) => `<li><div>${orderChip(ev.to_status)}</div><span class="t-micro">${dateTimeFr(ev.at)}${ev.session_date ? ` · ${esc(ev.session_date)}` : ''}${ev.detail ? ` · ${orderReason(ev.detail)}` : ''}</span></li>`).join('')}</ol></div>
        <div class="l-stack" style="gap:8px;"><h3>${t('sim.checks')}</h3><dl class="c-kv">${checks.map((k) => `<dt>${t(`rule.${k.rule}`)}</dt><dd class="${k.ok ? '' : 't-down'}">${k.missing ? t('kind.missing') : num(k.observed) === null ? (k.ok ? t('models.pass') : t('models.fail')) : `${fmt(k.observed)}${num(k.limit) === null ? '' : ` / ${fmt(k.limit)}`}`}</dd>`).join('')}</dl></div>
        <div class="l-stack" style="gap:8px;"><h3>${t('sim.fills')}</h3>${fills.length ? `<dl class="c-kv">${fills.map((x) => `<dt>${esc(x.session_date)} · ${fmt(x.quantity, 0)} × ${price(x.price)}</dt><dd>${t('sim.costs')} ${fmt(x.fee + (x.tax ?? 0) + x.slippage)}</dd>`).join('')}</dl>` : `<p>${t('common.dash')}</p>`}</div></div>`, { tag: kindTag('simulated') });
      host.focus();
      host.scrollIntoView({ block: 'nearest' });
    } catch (err) { notify(err.message, 'error'); }
  }

  // ---------------------------------------------------------------------------
  // Centre de risque
  // ---------------------------------------------------------------------------
  function policyPanel(policy, admin) {
    const rows = Object.entries(policy.values);
    const table = `<dl class="c-kv">${rows.map(([k, v]) => `<dt>${t(`policy.${k}`)} <span class="t-micro">${t('risk.bounds', { min: fmt(policy.bounds[k].min, policy.bounds[k].min % 1 ? 1 : 0), max: fmt(policy.bounds[k].max, policy.bounds[k].max % 1 ? 2 : 0) })}</span></dt><dd>${fmt(v, v % 1 ? 2 : 0)}</dd>`).join('')}</dl>`;
    const form = admin ? `<details class="c-details"><summary>${t('risk.policyEdit')}</summary><form id="risk-policy" class="c-details__body"><div class="c-form">${rows.map(([k, v]) => `<div class="c-field"><label for="rp-${k}">${t(`policy.${k}`)}</label><input id="rp-${k}" name="${k}" type="number" step="any" min="${policy.bounds[k].min}" max="${policy.bounds[k].max}" value="${v}"></div>`).join('')}</div><div class="c-field"><label for="rp-reason">${t('risk.reasonField')}</label><input id="rp-reason" minlength="5" maxlength="500" required></div><div><button class="c-btn c-btn--primary">${t('risk.policySave')}</button></div></form></details>` : '';
    return panel(t('risk.policy'), table + form, { tag: `<span class="t-micro">${policy.version ? t('risk.policyVersion', { v: policy.version }) : t('risk.policyDefault')}</span>`, foot: t('risk.policyNote') });
  }

  /** Symbol of a stock held, with the name of its company below. */
  const heldName = (ticker, name) => `<span class="t-mono">${esc(ticker)}</span>${name ? `<br><span class="t-micro">${esc(name)}</span>` : ''}`;

  function riskSharesPanel(x, names = {}) {
    const max = Math.max(1, ...x.positions.map((p) => Math.abs(p.risk_share_pct)));
    return panel(t('risk.shares'), `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('risk.shares')}"><table class="c-table"><thead><tr><th scope="col">${t('decisions.ticker')}</th><th scope="col">${t('risk.share')}</th><th scope="col" class="is-num">${t('risk.weight')}</th><th scope="col" class="is-num">${t('risk.calmWeight')}</th></tr></thead><tbody>${[...x.positions].sort((a, b) => b.risk_share_pct - a.risk_share_pct).map((p) => `<tr><th scope="row">${heldName(p.ticker, names[p.ticker])}</th><td data-value="${p.risk_share_pct}"><div class="c-meter" aria-hidden="true"><span style="width:${Math.max(0, p.risk_share_pct / max * 100).toFixed(0)}%;background:var(--cat-1);"></span></div><span class="t-num">${fmt(p.risk_share_pct, 1)} %</span></td><td class="is-num">${fmt(p.weight_pct, 1)} %</td><td class="is-num">${fmt(p.calmer_weight_pct, 1)} %</td></tr>`).join('')}</tbody></table></div>`,
      { flush: true, tag: kindTag('estimated'), foot: `${t('risk.sharesNote', { now: `${fmt(x.volatility_pct, 1)} %`, calm: `${fmt(x.calmer_volatility_pct, 1)} %` })}${x.partial ? ` ${t('risk.sharesPartial')}` : ''}` });
  }

  /** Vue du risque, tests de résistance, politique : trois pages sur la même réponse d'API. */
  async function renderRisk(view = 'overview') {
    const again = drawAgain(renderRisk);
    root.innerHTML = skeleton();
    const [r, scopes] = await Promise.all([api('/api/v1/risk'), sessionScopes()]);
    const writer = canDo(scopes, 'write:analyses');
    const admin = scopes.includes('admin:jobs');
    const s = r.stress;
    const state = r.protection?.state;
    /** The same loss in money, for the portfolio as it is. */
    const amount = (pct) => (num(pct) === null || !(r.equity > 0) ? '' : `≈ ${fmt(pct / 100 * r.equity, 0)} ${esc(r.currency ?? '')}`.trim());
    const scale = s ? Math.max(1, ...s.scenarios.map((x) => Math.abs(num(x.impact_pct) ?? 0))) : 1;
    root.innerHTML = `<div class="l-stack">
      ${pageHeader(t('risk.kicker'), t(view === 'stress' ? 'nav.stress' : view === 'policy' ? 'nav.policy' : 'risk.title'), `<a href="/portefeuille" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.g.portfolio')}</a>`)}
      ${strip([
        { k: t('risk.protection'), v: `<span class="c-chip c-chip--${state === 'active' ? 'up' : state ? 'down' : 'missing'}">${protectionLabel(r.protection)}</span>`, n: esc(storedSentence(r.protection?.reason || '')), text: true },
        { k: t('sim.drawdown'), v: val(r.drawdown_pct, 2, ' %') },
        { k: t('risk.var'), v: val(s?.var_95_1d_pct, 2, ' %'), n: s ? [amount(s.var_95_1d_pct), t('cc.sessions', { n: s.observations })].filter(Boolean).join(' · ') : '' },
        { k: t('risk.cvar'), v: val(s?.cvar_95_1d_pct, 2, ' %'), n: amount(s?.cvar_95_1d_pct) },
        { k: t('risk.cdar'), v: val(s?.cdar_95_pct, 1, ' %'), n: s ? t('risk.cdarNote') : '' },
        { k: t('risk.vol'), v: val(s?.volatility_pct, 1, ' %'), n: s ? `${t('risk.volOne')}${t('common.colon')}${val(s.volatility_correlation_one_pct, 1, ' %')}` : '' },
        { k: t('risk.beta'), v: val(s?.beta), n: r.exposure ? `${t('risk.effective')}${t('common.colon')}${val(r.exposure.effective_positions, 1)}` : '' },
      ])}
      ${s?.uncovered.length ? `<div class="c-card" role="note" id="risk-uncovered"><p style="margin:0;">${t('risk.uncovered', { list: `<strong class="t-mono">${s.uncovered.map(esc).join(', ')}</strong>` })}</p></div>` : ''}
      ${view === 'stress' ? `<div class="c-asym">
        ${panel(t('risk.stress'), s ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('risk.stress')}"><table class="c-table"><thead><tr><th scope="col">${t('risk.scenario')}</th><th scope="col">${t('risk.impact')}</th><th scope="col">${t('cc.status')}</th><th scope="col" class="is-num">${t('risk.covered')}</th></tr></thead><tbody>${s.scenarios.map((x) => `<tr><th scope="row">${t(`risk.sc.${x.id}`)}${x.start ? `<br><span class="t-micro">${esc(x.start)} – ${esc(x.end)}</span>` : ''}</th><td data-value="${x.impact_pct ?? ''}" style="white-space:nowrap;">${divergingBar(x.impact_pct, scale, { width: 110 })} <span class="t-num">${signed(x.impact_pct, 1, ' %')}</span></td><td>${kindTag(x.kind === 'historical' ? 'historical' : 'estimated')}</td><td class="is-num">${val(x.coverage_pct, 0, ' %')}</td></tr>`).join('')}</tbody></table></div>` : `<div class="c-empty"><p>${t('risk.limitsEmpty')}</p></div>`, { flush: true, foot: s ? t('risk.stressNote') : '' })}
        ${panel(t('risk.correlation'), correlationHeat(r.correlation, t('risk.correlation')), { tag: kindTag('historical'), foot: t('market.correlationNote', { n: r.correlation.window }) })}
      </div>` : view === 'policy' ? `<div class="c-asym">
        ${policyPanel(r.policy, admin)}
        ${panel(t('risk.events'), r.events.length ? `<div style="padding:14px;max-height:360px;overflow:auto;" tabindex="0" role="region" aria-label="${t('risk.events')}"><ol class="c-timeline">${r.events.map((e) => `<li><strong>${t(`riskEvent.${e.kind}`)}</strong><div>${eventDetail(e.detail)}</div><span class="t-micro">${dateTimeFr(e.at)}</span></li>`).join('')}</ol></div>` : `<div class="c-empty"><p>${t('risk.noEvents')}</p></div>`, { flush: true })}
      </div>` : `<div class="c-asym">
        <div class="l-stack" style="gap:12px;">
          ${s?.risk_shares ? riskSharesPanel(s.risk_shares, r.names) : ''}
          ${s ? panel(t('risk.byPosition'), `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('risk.byPosition')}"><table class="c-table"><thead><tr><th scope="col">${t('decisions.ticker')}</th><th scope="col" class="is-num">${t('risk.beta')}</th><th scope="col" class="is-num">${t('risk.vol')}</th><th scope="col" class="is-num">${t('risk.worstGap')}</th><th scope="col" class="is-num">${t('risk.liquidate')}</th></tr></thead><tbody>${s.positions.map((p) => `<tr><td>${heldName(p.ticker, r.names?.[p.ticker])}</td><td class="is-num">${val(p.beta)}</td><td class="is-num">${val(p.volatility_pct, 1, ' %')}</td><td class="is-num" title="${esc(p.worst_gap_date || '')}">${val(p.worst_gap_pct, 1, ' %')}</td><td class="is-num">${num(p.days_to_liquidate) !== null && p.days_to_liquidate < 0.01 ? `&lt; ${fmt(0.01, 2)}` : val(p.days_to_liquidate)}</td></tr>`).join('')}</tbody></table></div>`, { flush: true }) : ''}
        </div>
        <div class="l-stack" style="gap:12px;">
          ${panel(t('risk.protection'), `<p>${t('risk.protectionNote')}</p>${!state ? '' : writer ? `<form id="risk-protect" class="l-stack" style="gap:10px;"><div class="c-field"><label for="rk-reason">${t('risk.reasonField')}</label><input id="rk-reason" minlength="5" maxlength="500" required></div><div class="c-list__row" style="justify-content:flex-start;">${state === 'active' ? `<button class="c-btn c-btn--danger" value="suspend">${t('risk.suspend')}</button>` : ''}${state !== 'shutdown' ? `<button class="c-btn c-btn--danger" value="shutdown">${t('risk.shutdown')}</button>` : ''}${state !== 'active' && admin ? `<button class="c-btn c-btn--primary" value="resume">${t('risk.resume')}</button>` : ''}</div></form>` : loginHint('write:analyses')}`)}
          ${panel(t('risk.limits'), r.exposure ? limitBars(r.exposure.limits) : `<p>${t('risk.limitsEmpty')}</p>`)}
        </div>
      </div>`}
    </div>`;
    const protect = document.getElementById('risk-protect');
    if (state && writer && protect) protect.addEventListener('submit', async (e) => {
      e.preventDefault();
      const action = e.submitter?.value;
      if (!action || (action === 'shutdown' && !window.confirm(t('risk.shutdownConfirm')))) return;
      try { await api(`/api/v1/risk/${action}`, { method: 'POST', body: JSON.stringify({ reason: document.getElementById('rk-reason').value }) }); notify(t('risk.done'), 'ok'); await again(view); } catch (err) { notify(err.message, 'error'); }
    });
    const policyForm = document.getElementById('risk-policy');
    if (admin && policyForm) policyForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const changes = Object.fromEntries(Object.entries(r.policy.values).map(([k, v]) => [k, document.getElementById(`rp-${k}`).value, v]).filter(([, raw, v]) => raw !== '' && Number(raw) !== v).map(([k, raw]) => [k, Number(raw)]));
      if (!Object.keys(changes).length) { notify(t('risk.policyUnchanged')); return; }
      try { const out = await api('/api/v1/risk/policy', { method: 'PUT', body: JSON.stringify({ changes, reason: document.getElementById('rp-reason').value }) }); notify(t('risk.policySaved', { v: out.version }), 'ok'); await again(view); } catch (err) { notify(err.message, 'error'); }
    });
  }
