// Fragment du client SPA — Graphiques AEGIS (SVG natif) : courbes, matrices, barres de limite, bande de régimes.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  // Un graphique est déclaré par `viz(spec)` (renvoie un conteneur) puis dessiné par `mountViz()` à la largeur
  // réelle du conteneur : les libellés gardent leur taille sur téléphone. Chaque courbe a sa table de valeurs.

  /** Nature de la donnée : real | historical | simulated | estimated | missing. */
  const kindTag = (kind) => `<span class="c-kind c-kind--${kind}">${t(`kind.${kind}`)}</span>`;
  /** Provenance badge: demo rows are never announced as real data. */
  const isDemoRow = (source) => /^seed:/.test(String(source || ''));
  const sourceTag = (sources, kind = 'real') => (sources.length ? kindTag(sources.some(isDemoRow) ? 'demo' : kind) : '');
  const missingTag = () => `<span class="c-chip c-chip--missing">${t('kind.missing')}</span>`;
  /** Nombre formaté, ou étiquette « Donnée manquante » : une valeur absente ne devient jamais 0. */
  const val = (v, d = 2, unit = '') => (num(v) === null ? missingTag() : `${fmt(v, d)}${unit}`);
  /** A value as it is read, once rounded: a change of -0.00003 % is neither a fall nor "-0.00". */
  const rounded = (v, d) => Number(Number(v).toFixed(d)) || 0;
  const signed = (v, d = 2, unit = '') => (num(v) === null ? missingTag() : `${rounded(v, d) > 0 ? '+' : ''}${fmt(rounded(v, d), d)}${unit}`);
  // A stock falls by its dividend on the ex-dividend day: said under the change, so that it is not read as bad news.
  const detached = (row) => (row?.dividend ? `<br><span class="t-micro">${t('common.dividendDetached', { amount: `${fmt(row.dividend.amount, 2)} ${esc(row.dividend.currency)}`, pct: signed(row.dividend.change_excluding_pct, 2, ' %') })}</span>` : '');
  /** A large amount, three digits: 169 M, 4.21 bn. */
  const compact = (v) => new Intl.NumberFormat(locale, { notation: 'compact', maximumSignificantDigits: 3 }).format(Number(v));
  const signedClass = (v, d = 6) => (num(v) === null || rounded(v, d) === 0 ? '' : Number(v) > 0 ? 't-up' : 't-down');

  const vizSpecs = new Map(); // by id, only from the text of the page to its drawing
  const vizOf = new WeakMap(); // element -> its chart: forgotten with the element. Kept by id, every chart ever seen stayed in memory
  let vizCount = 0;
  let vizObserver = null;

  /**
   * @param {{ label:string, series:Array<{ name:string, color:string, points:Array<[string, number]>, dash?:boolean, area?:boolean }>,
   *   height?:number, digits?:number, unit?:string, zero?:boolean }} spec
   */
  function viz(spec) {
    vizCount += 1;
    const id = `viz-${vizCount}`;
    vizSpecs.set(id, spec);
    const legend = spec.series.length > 1
      ? `<div class="c-viz__legend">${spec.series.map((s) => `<span><i style="color:${s.color};${s.dash ? 'border-top-style:dashed;' : ''}"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
    // Table équivalente : dernière valeur de chaque mois, exportable comme les autres tableaux.
    const last = new Map();
    spec.series.forEach((s, i) => s.points.forEach(([date, v]) => { const m = date.slice(0, 7); const row = last.get(m) || { date, v: [] }; if (date >= row.date) row.date = date; row.v[i] = v; last.set(m, row); }));
    const rows = [...last.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
    return `<div class="c-viz-block l-stack" style="gap:8px;">${legend}<div class="c-viz" data-viz="${id}" style="min-height:${spec.height || 220}px;"></div>
      <details class="c-details"><summary>${t('cc.table')}</summary><div class="c-table-wrap" tabindex="0" role="region" aria-label="${esc(spec.label)}" style="max-height:300px;overflow:auto;"><table class="c-table"><thead><tr><th scope="col">${t('cc.date')}</th>${spec.series.map((s) => `<th scope="col" class="is-num">${esc(s.name)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.date)}</td>${spec.series.map((_, i) => `<td class="is-num">${val(r.v[i], spec.digits ?? 1)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details></div>`;
  }

  /** Graduations « rondes » : 1, 2 ou 5 × 10^n. */
  function niceTicks(lo, hi, count = 4) {
    const raw = (hi - lo) / count || 1;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw);
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
    return out;
  }

  function drawViz(el) {
    const id = el.getAttribute('data-viz'); const spec = vizOf.get(el) ?? vizSpecs.get(id);
    if (!spec) return;
    vizOf.set(el, spec); vizSpecs.delete(id);
    const W = Math.max(240, Math.round(el.clientWidth || 640));
    const H = spec.height || 220;
    const dates = [...new Set(spec.series.flatMap((s) => s.points.map((p) => p[0])))].sort();
    const index = new Map(dates.map((d, i) => [d, i]));
    const values = spec.series.flatMap((s) => s.points.map((p) => p[1])).filter(Number.isFinite);
    if (dates.length < 2 || !values.length) return;
    let lo = Math.min(...values); let hi = Math.max(...values);
    if (spec.zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    const pad = (hi - lo || Math.abs(hi) || 1) * 0.06;
    lo -= spec.zero && lo === 0 ? 0 : pad; hi += spec.zero && hi === 0 ? 0 : pad;
    const axisDigits = hi - lo < 5 ? 1 : 0;
    const pL = Math.max(...niceTicks(lo, hi).map((v) => `${fmt(v, axisDigits)}${spec.unit || ''}`.length)) * 6.4 + 10;
    const pT = 8; const pB = 22; const pR = 6;
    const x = (i) => pL + (i / (dates.length - 1)) * (W - pL - pR);
    const y = (v) => pT + ((hi - v) / (hi - lo)) * (H - pT - pB);
    const grid = niceTicks(lo, hi).map((v) => `<line x1="${pL}" x2="${W - pR}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="var(--viz-grid)"/><text x="${pL - 8}" y="${(y(v) + 3.5).toFixed(1)}" text-anchor="end">${fmt(v, axisDigits)}${spec.unit || ''}</text>`).join('');
    // Au-delà de trois ans, une graduation par année civile (éclaircie si la place manque) ; sinon des dates réparties.
    const years = (Date.parse(dates.at(-1)) - Date.parse(dates[0])) / 31_557_600_000;
    const slots = Math.max(2, Math.min(7, Math.floor((W - pL) / 110)));
    let at0 = Array.from({ length: slots }, (_, k) => Math.round((k / (slots - 1)) * (dates.length - 1)));
    if (years > 3) {
      at0 = dates.map((d, i) => i).filter((i) => i && dates[i].slice(0, 4) !== dates[i - 1].slice(0, 4));
      const every = Math.ceil(at0.length / Math.max(2, Math.floor((W - pL) / 60)));
      at0 = at0.filter((_, k) => k % every === 0);
    }
    const dateLabel = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', year: years > 3 ? 'numeric' : '2-digit', ...(years > 3 ? {} : { month: 'short' }) });
    const xAxis = at0.map((i) => `<text x="${x(i).toFixed(1)}" y="${H - 5}" text-anchor="${x(i) - pL < 24 && years <= 3 ? 'start' : W - pR - x(i) < 24 ? 'end' : 'middle'}">${esc(dateLabel.format(new Date(dates[i])))}</text>`).join('');
    const lines = spec.series.map((s) => {
      const pts = s.points.filter((p) => Number.isFinite(p[1]));
      const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(index.get(p[0])).toFixed(1)} ${y(p[1]).toFixed(1)}`).join('');
      const base = y(spec.zero ? 0 : lo).toFixed(1);
      const area = s.area && pts.length ? `<path d="${d}L${x(index.get(pts.at(-1)[0])).toFixed(1)} ${base}L${x(index.get(pts[0][0])).toFixed(1)} ${base}Z" fill="${s.color}" fill-opacity=".13"/>` : '';
      return `${area}<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round"${s.dash ? ' stroke-dasharray="5 4"' : ''}/>`;
    }).join('');
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" tabindex="0" aria-label="${esc(`${spec.label}. ${t('cc.chartHint')}`)}">${grid}${xAxis}${lines}<g data-cursor hidden><line y1="${pT}" y2="${H - pB}" stroke="var(--line-strong)"/></g></svg><div class="c-viz__tip" hidden role="status"></div>`;
    const byDate = spec.series.map((s) => new Map(s.points));
    const svg = el.querySelector('svg'); const cursor = el.querySelector('[data-cursor]'); const tip = el.querySelector('.c-viz__tip');
    let at = dates.length - 1;
    const show = (i) => {
      at = Math.max(0, Math.min(dates.length - 1, i));
      cursor.removeAttribute('hidden'); cursor.setAttribute('transform', `translate(${x(at).toFixed(1)} 0)`);
      tip.innerHTML = `<div class="t-low">${dateFr(dates[at])}</div>${spec.series.map((s, k) => `<div style="display:flex;justify-content:space-between;gap:12px;"><span><i style="display:inline-block;width:8px;height:8px;margin-right:6px;background:${s.color};"></i>${esc(s.name)}</span><span class="t-num">${num(byDate[k].get(dates[at])) === null ? t('common.dash') : `${fmt(byDate[k].get(dates[at]), spec.digits ?? 1)}${spec.unit || ''}`}</span></div>`).join('')}`;
      tip.hidden = false;
      const left = x(at) > W / 2 ? x(at) - tip.offsetWidth - 10 : x(at) + 10;
      tip.style.transform = `translate(${Math.max(0, Math.min(W - tip.offsetWidth, left))}px, 4px)`;
    };
    const hide = () => { cursor.setAttribute('hidden', ''); tip.hidden = true; };
    svg.addEventListener('pointermove', (e) => { const r = svg.getBoundingClientRect(); show(Math.round((((e.clientX - r.left) / r.width) * W - pL) / (W - pL - pR) * (dates.length - 1))); });
    svg.addEventListener('pointerleave', hide);
    svg.addEventListener('blur', hide);
    svg.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1, PageUp: -20, PageDown: 20 }[e.key];
      if (step) { e.preventDefault(); show(tip.hidden ? at : at + step); } else if (e.key === 'Escape') hide();
    });
  }

  function mountViz(scope = root) {
    const nodes = [...scope.querySelectorAll('[data-viz]')];
    if (vizObserver) vizObserver.disconnect();
    nodes.forEach(drawViz);
    if (typeof ResizeObserver !== 'function' || !nodes.length) return;
    const widths = new Map(nodes.map((n) => [n, n.clientWidth]));
    vizObserver = new ResizeObserver((entries) => requestAnimationFrame(() => entries.forEach(({ target }) => { if (target.isConnected && Math.abs(target.clientWidth - widths.get(target)) > 1) { widths.set(target, target.clientWidth); drawViz(target); } }))); // drawn at the next image: drawing now would change the size that is being told
    nodes.forEach((n) => vizObserver.observe(n));
  }

  /** Matrice de corrélation : deux teintes, milieu neutre ; la valeur est écrite dans chaque case. */
  function correlationHeat({ tickers, matrix }, label) {
    if (!matrix.some((row, i) => row.some((v, j) => i !== j && num(v) !== null))) return emptyState(t('market.correlationNone'));
    const cell = (v, i, j) => {
      if (i === j) return `<td class="t-low">1</td>`;
      if (num(v) === null) return `<td class="t-low" title="${t('kind.missing')}">${t('common.dash')}</td>`;
      const share = Math.min(46, Math.round(Math.abs(v) * 46));
      return `<td style="background:color-mix(in srgb, var(${v >= 0 ? '--cat-1' : '--cat-2'}) ${share}%, var(--bg-elev-1));">${fmt(v, 2)}</td>`;
    };
    return `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${esc(label)}" data-export="off"><table class="c-heat" data-export="off"><thead><tr><td></td>${tickers.map((x) => `<th scope="col">${esc(x.split('.')[0])}</th>`).join('')}</tr></thead><tbody>${matrix.map((row, i) => `<tr><th scope="row">${esc(tickers[i].split('.')[0])}</th>${row.map((v, j) => cell(v, i, j)).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  /** Barre horizontale avec repère de limite. `max` fixe l'échelle commune du groupe. */
  const barRow = ({ label, value, text, max, limit = null, tone = 'var(--cat-1)' }) => `<li><span>${label}</span><span class="c-bars__track" aria-hidden="true"><span class="c-bars__fill" style="width:${Math.max(0, Math.min(100, (value / max) * 100)).toFixed(1)}%;background:${tone};"></span>${limit === null ? '' : `<span class="c-bars__limit" style="left:${Math.min(100, (limit / max) * 100).toFixed(1)}%;"></span>`}</span><span class="t-num">${text}</span></li>`;

  /** Barre centrée sur zéro (signal de −1 à +1, effet d'un scénario). */
  function divergingBar(value, max, { width = 120 } = {}) {
    if (num(value) === null) return ''; // the number beside the bar already says that it is missing
    const half = Math.min(50, (Math.abs(value) / max) * 50);
    return `<span aria-hidden="true" style="position:relative;display:inline-block;width:${width}px;height:10px;background:var(--bg-elev-3);vertical-align:middle;"><span style="position:absolute;top:0;bottom:0;${value >= 0 ? 'left:50%' : `left:${(50 - half).toFixed(1)}%`};width:${half.toFixed(1)}%;background:var(${value >= 0 ? '--up' : '--down'});"></span><span style="position:absolute;top:-2px;bottom:-2px;left:50%;width:1px;background:var(--text-mid);"></span></span>`;
  }

  const panel = (title, body, { tag = '', link = '', foot = '', flush = false, attrs = '' } = {}) => `<section class="c-panel"${attrs ? ` ${attrs}` : ''}><div class="c-panel__head"><h2>${title}</h2><div class="c-list__row">${tag}${link}</div></div><div class="c-panel__body${flush ? ' c-panel__body--flush' : ''}">${body}</div>${foot ? `<div class="c-panel__foot">${foot}</div>` : ''}</section>`;
  const emptyState = (title, hint = '', action = '') => `<div class="c-empty"><strong>${title}</strong>${hint ? `<p>${hint}</p>` : ''}${action}</div>`;
  const strip = (items) => `<dl class="c-strip" data-n="${items.length}">${items.map(({ k, v, n = '', text = false }) => `<div><dt>${k}</dt><dd${text ? ' class="is-text"' : ''}>${v}</dd>${n ? `<dd class="c-strip__n" style="font-family:var(--font-ui);font-size:12px;font-weight:400;color:var(--text-low);">${n}</dd>` : ''}</div>`).join('')}</dl>`;
  /** Page réservée : ce n'est pas une panne. On dit ce qu'il faut et on propose de se connecter. */
  const authGate = (title, text) => `<div class="l-stack">${pageHeader('', title)}<section class="c-panel">${emptyState(t('gate.title'), text, `<a href="/admin" data-link class="c-btn c-btn--primary c-btn--sm">${t('research.lockedCta')}</a>`)}</section></div>`;
  /** Ligne unique d'un tableau vide : l'absence de donnée est dite, jamais laissée en blanc. */
  const emptyRow = (columns, text) => `<tr><td colspan="${columns}" class="t-low">${text}</td></tr>`;
  const seeLink = (href) => `<a href="${href}" data-link>${t('cc.see')}</a>`;
  const skeleton = () => `<div class="c-skel" role="status" aria-label="${t('common.loading')}"><i></i><i></i><i></i></div>`;

  /** Session courante : { authenticated, scopes }. Sert à l'affichage ; l'autorisation reste au serveur. */
  async function sessionScopes() {
    try { const me = await api('/api/v1/auth/me'); return me.authenticated ? (me.principal.scopes || []) : []; } catch { return []; }
  }
  const canDo = (scopes, scope) => scopes.includes(scope) || scopes.includes('admin:jobs');
  /** What a provider allows and what was used: "3/5 a minute · 40/120 a day". */
  const quotaText = (q) => ['minute', 'hour', 'day'].filter((unit) => q?.[`${unit}_limit`]).map((unit) => t(`quota.${unit}`, { used: fmt(q[`${unit}_used`] ?? 0, 0), limit: fmt(q[`${unit}_limit`], 0) })).join(' · ');
  /** Day and source of a closing price. That it is not confirmed is said; that it is, the usual case, is not repeated on each line. */
  const closeOrigin = (date, source, verified) => `${dateFr(date) || t('common.dateUnknown')} · ${sourceLabel(source)}${verified ? '' : `<br>${t('common.closedUnverified')}`}`;
  const loginHint = (scope) => `<p class="t-micro">${t('cc.loginNeeded', { scope: esc(scope) })} <a href="/admin" data-link>${t('cc.loginToAct')}</a></p>`;
