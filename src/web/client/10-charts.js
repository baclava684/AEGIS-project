// Fragment du client SPA — Graphique interactif (Lightweight Charts), facteurs Alpha158.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  // ---------------------------------------------------------------------------
  // Graphique interactif (TradingView Lightweight Charts™, Apache-2.0, servi en même origine
  // depuis vendor/ avec SHA-256 vérifié). Amélioration progressive : le SVG ci-dessus reste
  // affiché si la bibliothèque ou l'historique sont indisponibles.
  // ---------------------------------------------------------------------------
  let chartLibPromise = null;
  const activeCharts = new Set();
  function loadChartLib() {
    if (window.LightweightCharts) return Promise.resolve(window.LightweightCharts);
    if (!config.chartLib) return Promise.reject(new Error('chart library unavailable'));
    if (!chartLibPromise) {
      chartLibPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = config.chartLib;
        script.async = true;
        script.onload = () => (window.LightweightCharts ? resolve(window.LightweightCharts) : reject(new Error('chart library missing')));
        script.onerror = () => { chartLibPromise = null; reject(new Error('chart library load failed')); };
        document.head.appendChild(script);
      });
    }
    return chartLibPromise;
  }
  function disposeCharts() {
    // Un graphique déjà détruit est ignoré.
    for (const dispose of activeCharts) { try { dispose(); } catch { /* ignore */ } }
    activeCharts.clear();
  }
  function cssVar(name, fallback) {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  }
  function chartTheme() {
    return {
      text: cssVar('--text-low', '#7B848C'), grid: cssVar('--viz-grid', 'rgba(255,255,255,.055)'),
      up: cssVar('--up', '#35B881'), down: cssVar('--down', '#E8675F'), accent: cssVar('--accent', '#C6CFC9'),
      info: cssVar('--info', '#5B9BD5'), hi: cssVar('--text-hi', '#F2F5F6'), font: cssVar('--font-mono', 'monospace'),
    };
  }
  /** Moyenne mobile simple sur `n` clôtures (aucune valeur avant n séances : jamais de 0 inventé). */
  function sma(bars, n) {
    const out = [];
    let sum = 0;
    for (let i = 0; i < bars.length; i += 1) {
      sum += bars[i].close;
      if (i >= n) sum -= bars[i - n].close;
      if (i >= n - 1) out.push({ time: bars[i].date, value: sum / n });
    }
    return out;
  }
  const CHART_RANGES = ['3m', '6m', '1y', '3y', '5y', 'max'];
  /** Jours ouvrés (lun.–ven.) strictement après `from` jusqu'à `to` inclus, au format AAAA-MM-JJ. */
  function businessDaysBetween(from, to) {
    const out = [];
    const d = new Date(`${from}T12:00:00Z`);
    const end = Date.parse(`${to}T12:00:00Z`);
    while (out.length < 800) {
      d.setUTCDate(d.getUTCDate() + 1);
      if (d.getTime() > end) break;
      const wd = d.getUTCDay();
      if (wd !== 0 && wd !== 6) out.push(d.toISOString().slice(0, 10));
    }
    return out;
  }

  async function mountPriceChart(host, { ticker, currency, fc }) {
    if (!host) return;
    let LWC;
    try { LWC = await loadChartLib(); } catch { return; }
    const panel = host.querySelector('[data-chart-canvas]');
    const legend = host.querySelector('[data-chart-legend]');
    const status = host.querySelector('[data-chart-status]');
    const fallback = host.querySelector('[data-chart-fallback]');
    if (!panel) return;
    const theme = chartTheme();
    let digits = 2;
    const chart = LWC.createChart(panel, {
      autoSize: true,
      layout: { background: { type: 'solid', color: 'transparent' }, textColor: theme.text, fontFamily: theme.font, fontSize: 11, attributionLogo: true },
      grid: { vertLines: { color: theme.grid }, horzLines: { color: theme.grid } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.08, bottom: 0.24 } },
      timeScale: { borderVisible: false, rightOffset: 6 },
      crosshair: { mode: LWC.CrosshairMode.Normal },
      localization: { locale: locale === 'en' ? 'en-US' : 'fr-FR', priceFormatter: (v) => fmt(v, digits) },
    });
    const candles = chart.addSeries(LWC.CandlestickSeries, { upColor: theme.up, downColor: theme.down, borderVisible: false, wickUpColor: theme.up, wickDownColor: theme.down, priceLineColor: theme.accent });
    const line = chart.addSeries(LWC.LineSeries, { color: theme.hi, lineWidth: 2, visible: false, priceLineColor: theme.accent });
    const volume = chart.addSeries(LWC.HistogramSeries, { priceFormat: { type: 'volume' }, priceScaleId: 'vol', lastValueVisible: false, priceLineVisible: false });
    chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    const ma20 = chart.addSeries(LWC.LineSeries, { color: theme.info, lineWidth: 1, lineStyle: LWC.LineStyle.Dashed, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
    const ma50 = chart.addSeries(LWC.LineSeries, { color: theme.accent, lineWidth: 1, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
    const fcSeries = ['p90', 'p50', 'p10'].map((k) => chart.addSeries(LWC.LineSeries, {
      color: k === 'p50' ? theme.accent : k === 'p90' ? theme.up : theme.down, lineWidth: k === 'p50' ? 2 : 1,
      lineStyle: k === 'p50' ? LWC.LineStyle.Solid : LWC.LineStyle.Dotted, lastValueVisible: true, priceLineVisible: false, title: k.toUpperCase(),
    }));
    const markers = LWC.createSeriesMarkers ? LWC.createSeriesMarkers(candles, []) : null;
    let barsByTime = new Map();
    let useLine = false;

    const fmtNum = (v) => (v === null || v === undefined ? t('common.missing') : price(v));
    const setLegend = (bar) => {
      if (!legend) return;
      if (!bar) { legend.textContent = ''; return; }
      legend.textContent = `${dateFr(bar.date)} · O ${fmtNum(bar.open)} · H ${fmtNum(bar.high)} · ${locale === 'en' ? 'L' : 'B'} ${fmtNum(bar.low)} · C ${fmtNum(bar.close)} ${currency || ''} · Vol ${bar.volume === null ? t('common.missing') : Number(bar.volume).toLocaleString(locale === 'en' ? 'en-US' : 'fr-FR')}`;
    };
    chart.subscribeCrosshairMove((param) => {
      const key = param?.time && typeof param.time === 'string' ? param.time : null;
      setLegend(key ? barsByTime.get(key) : null);
    });

    async function load(range) {
      host.querySelectorAll('[data-chart-range]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.chartRange === range)));
      if (status) status.textContent = t('chart.loading');
      let data;
      try { data = await api(`/api/v1/companies/${encodeURIComponent(ticker)}/history?range=${range}`); }
      catch { if (status) status.textContent = t('chart.error'); return; }
      const bars = Array.isArray(data.bars) ? data.bars : [];
      if (!bars.length) { if (status) status.textContent = t('common.noPriceSeries'); return; }
      barsByTime = new Map(bars.map((b) => [b.date, b]));
      // Chandeliers seulement si l'OHLC est complet ; sinon ligne de clôture (aucune valeur inventée).
      useLine = bars.some((b) => b.open === null || b.high === null || b.low === null);
      candles.applyOptions({ visible: !useLine });
      line.applyOptions({ visible: useLine });
      candles.setData(useLine ? [] : bars.map((b) => ({ time: b.date, open: b.open, high: b.high, low: b.low, close: b.close })));
      line.setData(useLine ? bars.map((b) => ({ time: b.date, value: b.close })) : []);
      volume.setData(bars.filter((b) => b.volume !== null).map((b, i, arr) => ({
        time: b.date, value: b.volume,
        color: (i > 0 && b.close < arr[i - 1].close) ? `${theme.down}66` : `${theme.up}66`,
      })));
      ma20.setData(sma(bars, 20));
      ma50.setData(sma(bars, 50));
      const last = bars[bars.length - 1];
      digits = priceDigits(last.close);
      for (const series of [candles, line, ma20, ma50, ...fcSeries]) series.applyOptions({ priceFormat: { type: 'price', precision: digits, minMove: 10 ** -digits } });
      const fcOk = fc && fc.target_date && fc.target_date > last.date && [fc.p10, fc.p50, fc.p90].every((v) => Number.isFinite(Number(v)));
      // L'axe du graphique est indexé par séance : l'éventail est échantillonné sur chaque jour ouvré
      // jusqu'à l'échéance (interpolation linéaire affichée, pas une trajectoire prévue).
      const fcDays = fcOk ? businessDaysBetween(last.date, fc.target_date) : [];
      ['p90', 'p50', 'p10'].forEach((k, i) => {
        const target = Number(fc?.[k]);
        fcSeries[i].setData(fcOk ? [{ time: last.date, value: last.close }, ...fcDays.map((d, j) => ({
          time: d, value: last.close + ((target - last.close) * (j + 1)) / fcDays.length,
        }))] : []);
      });
      if (markers) {
        markers.setMarkers(useLine ? [] : (data.dividends || []).filter((d) => barsByTime.has(d.ex_date)).map((d) => ({
          time: d.ex_date, position: 'belowBar', color: theme.accent, shape: 'circle', text: `D ${perShare(d.amount)}`,
        })));
      }
      // Rendre le conteneur visible AVANT l'ajustement : sur un conteneur masqué la largeur vaut 0.
      if (fallback) fallback.hidden = true;
      panel.hidden = false;
      requestAnimationFrame(() => chart.timeScale().fitContent());
      setLegend(last);
      if (status) status.textContent = t('chart.summary', { n: data.count, from: data.from, to: data.to });
    }
    host.querySelectorAll('[data-chart-range]').forEach((btn) => btn.addEventListener('click', () => load(btn.dataset.chartRange)));

    // Thème clair/sombre : réappliquer les couleurs sans recréer le graphique.
    const observer = new MutationObserver(() => {
      const th = chartTheme();
      chart.applyOptions({ layout: { textColor: th.text }, grid: { vertLines: { color: th.grid }, horzLines: { color: th.grid } } });
      candles.applyOptions({ upColor: th.up, downColor: th.down, wickUpColor: th.up, wickDownColor: th.down });
      line.applyOptions({ color: th.hi });
      ma20.applyOptions({ color: th.info });
      ma50.applyOptions({ color: th.accent });
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    activeCharts.add(() => { observer.disconnect(); chart.remove(); });
    await load('1y');
  }

  async function renderFactorCard(host, ticker) {
    if (!host) return;
    const data = await api(`/api/v1/companies/${encodeURIComponent(ticker)}/factors`);
    if (!data || !data.available || !Array.isArray(data.factors) || !data.factors.length) return;
    const rows = data.factors.map((f) => {
      const pct = Math.max(0, Math.min(100, Number(f.percentile)));
      const favorable = f.favorable_extreme === 'high' ? pct >= 70 : f.favorable_extreme === 'low' ? pct <= 30 : false;
      const unfavorable = f.favorable_extreme === 'high' ? pct <= 30 : f.favorable_extreme === 'low' ? pct >= 70 : false;
      const tone = favorable ? 'var(--up)' : unfavorable ? 'var(--down)' : 'var(--text-low)';
      return `<tr>
        <th scope="row" class="t-num">${esc(f.factor)}</th>
        <td><div class="c-meter" role="img" aria-label="${t('factors.percentileAria', { p: fmt(pct) })}"><span style="width:${pct}%;background:${tone};"></span></div></td>
        <td class="t-num">${fmt(pct)}</td>
        <td>${f.favorable_extreme === 'high' ? t('factors.highFavorable') : f.favorable_extreme === 'low' ? t('factors.lowFavorable') : t('common.na')}</td>
        <td class="t-num">${f.rank_ic_mean === null ? t('common.missing') : fmt(f.rank_ic_mean)}</td>
      </tr>`;
    }).join('');
    host.querySelector('[data-factors-body]').innerHTML = `
      <p class="t-micro">${t('factors.intro', { date: esc(data.study.date || ''), n: data.study.universe ?? t('common.na'), h: data.study.horizon_sessions ?? t('common.na') })}</p>
      <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}"><table class="c-table">
        <thead><tr><th scope="col">${t('factors.colFactor')}</th><th scope="col">${t('factors.colPosition')}</th><th scope="col">${t('factors.colPercentile')}</th><th scope="col">${t('factors.colReading')}</th><th scope="col">${t('factors.colIc')}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <p class="t-micro">${t('factors.disclaimer')}</p>`;
    host.hidden = false;
  }

  function renderChartShell(quotes, fc) {
    return `<div class="c-chart" data-chart role="group" aria-label="${t('chart.groupAria')}">
      <div class="c-chart__bar">
        <div class="c-seg" role="group" aria-label="${t('chart.rangeAria')}">
          ${CHART_RANGES.map((r) => `<button type="button" class="c-seg__btn" data-chart-range="${r}" aria-pressed="false">${t(`chart.range.${r}`)}</button>`).join('')}
        </div>
        <span class="t-micro" data-chart-legend aria-hidden="true"></span>
      </div>
      <div class="c-chart__canvas" data-chart-canvas hidden></div>
      <div data-chart-fallback>${renderSvgChart(quotes, fc)}</div>
      <p class="t-micro" data-chart-status role="status" aria-live="polite"></p>
    </div>`;
  }

  /** Dessin à la largeur réelle de la page : une unité vaut un pixel, les textes gardent leur taille sur grand écran. */
  const candleSize = (opts) => { const W = Math.max(480, Math.round(opts.width || 680)); return { W, tall: W > 900 ? 70 : 0 }; };

  /**
   * Graphique en chandeliers OHLC + indicateurs (MM20/MM50, RSI 14) — SVG maison,
   * zéro dépendance. Les indicateurs sont ceux de /api/v1/charts/{ticker}
   * (null pendant l'amorçage, jamais extrapolé). Usage descriptif, jamais un conseil.
   */
  function renderCandleChart(payload, opts = {}) {
    const candles = payload?.candles || [];
    if (candles.length < 2) return `<p class="t-micro">${esc(t('company.candlesUnavailable'))}</p>`;
    const showSma20 = opts.sma20 !== false;
    const showSma50 = opts.sma50 === true;
    const showRsi = opts.rsi === true;
    const ind = payload.indicators || {};
    const n = candles.length;
    // OHLC défensif : open/high/low peuvent être nuls dans l'historique ancien.
    const bars = candles.map((c) => {
      const close = Number(c.close);
      const open = Number.isFinite(c.open) ? Number(c.open) : close;
      const high = Number.isFinite(c.high) ? Math.max(Number(c.high), open, close) : Math.max(open, close);
      const low = Number.isFinite(c.low) ? Math.min(Number(c.low), open, close) : Math.min(open, close);
      return { date: c.date, open, high, low, close };
    });
    const { W, tall } = candleSize(opts);
    const pL = 52;
    const pR = 16;
    const priceTop = 16;
    const priceBottom = (showRsi ? 236 : 254) + tall;
    const rsiTop = 266 + tall;
    const rsiBottom = 342 + tall;
    const H = (showRsi ? 368 : 282) + tall;
    let minV = Math.min(...bars.map((b) => b.low));
    let maxV = Math.max(...bars.map((b) => b.high));
    const consider = (arr) => { for (const v of arr || []) if (typeof v === 'number' && Number.isFinite(v)) { if (v < minV) minV = v; if (v > maxV) maxV = v; } };
    if (showSma20) consider(ind.sma20);
    if (showSma50) consider(ind.sma50);
    const padV = (maxV - minV) * 0.05 || maxV * 0.01 || 0.01;
    minV -= padV;
    maxV += padV;
    const sy = (v) => priceTop + ((maxV - v) / (maxV - minV)) * (priceBottom - priceTop);
    const slot = (W - pL - pR) / n;
    const cx = (i) => pL + slot * (i + 0.5);
    const bodyW = Math.max(2, Math.min(14, slot * 0.62));
    const decimals = maxV >= 1000 ? 0 : maxV >= 100 ? 1 : priceDigits(maxV);

    let grid = '';
    for (let i = 0; i <= 4; i++) {
      const v = minV + (i / 4) * (maxV - minV);
      const y = sy(v);
      grid += `<line x1="${pL}" y1="${y.toFixed(1)}" x2="${W - pR}" y2="${y.toFixed(1)}" stroke="var(--viz-grid)"/>`
        + `<text x="${pL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-family="var(--font-mono)" font-size="10" fill="var(--text-low)">${fmt(v, decimals)}</text>`;
    }
    let bodies = '';
    for (let i = 0; i < n; i++) {
      const b = bars[i];
      const up = b.close >= b.open;
      const color = up ? 'var(--up)' : 'var(--down)';
      const x = cx(i);
      const yOpen = sy(b.open);
      const yClose = sy(b.close);
      const top = Math.min(yOpen, yClose);
      const h = Math.max(1, Math.abs(yClose - yOpen));
      bodies += `<line x1="${x.toFixed(1)}" y1="${sy(b.high).toFixed(1)}" x2="${x.toFixed(1)}" y2="${sy(b.low).toFixed(1)}" stroke="${color}"/>`
        + `<rect x="${(x - bodyW / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${h.toFixed(1)}" fill="${color}"/>`;
    }
    const linePath = (arr) => {
      let d = '';
      let pen = false;
      for (let i = 0; i < n; i++) {
        const v = arr?.[i];
        if (typeof v !== 'number' || !Number.isFinite(v)) { pen = false; continue; }
        d += `${pen ? 'L' : 'M'}${cx(i).toFixed(1)},${sy(v).toFixed(1)} `;
        pen = true;
      }
      return d.trim();
    };
    let overlays = '';
    if (showSma20) overlays += `<path d="${linePath(ind.sma20)}" fill="none" stroke="var(--info)" stroke-width="1.5"/>`;
    if (showSma50) overlays += `<path d="${linePath(ind.sma50)}" fill="none" stroke="var(--accent)" stroke-width="1.5"/>`;

    let rsiSvg = '';
    if (showRsi) {
      const syR = (v) => rsiTop + ((100 - v) / 100) * (rsiBottom - rsiTop);
      let rsiLines = '';
      for (const level of [30, 50, 70]) {
        const y = syR(level);
        rsiLines += `<line x1="${pL}" y1="${y.toFixed(1)}" x2="${W - pR}" y2="${y.toFixed(1)}" stroke="var(--viz-grid)" stroke-dasharray="${level === 50 ? '2 4' : '4 4'}"/>`
          + `<text x="${pL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-family="var(--font-mono)" font-size="9" fill="var(--text-low)">${level}</text>`;
      }
      let rsiPath = '';
      let pen = false;
      const rsi = ind.rsi14 || [];
      for (let i = 0; i < n; i++) {
        const v = rsi[i];
        if (typeof v !== 'number' || !Number.isFinite(v)) { pen = false; continue; }
        rsiPath += `${pen ? 'L' : 'M'}${cx(i).toFixed(1)},${syR(v).toFixed(1)} `;
        pen = true;
      }
      rsiSvg = `<text x="${pL}" y="${rsiTop - 6}" font-family="var(--font-mono)" font-size="10" fill="var(--text-mid)">RSI 14</text>`
        + rsiLines
        + `<path d="${rsiPath.trim()}" fill="none" stroke="var(--info)" stroke-width="1.4"/>`;
    }

    const firstDate = bars[0].date;
    const lastDate = bars[n - 1].date;
    return `<svg id="cndl-svg" viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;" role="img" tabindex="0" aria-label="${esc(t('company.candlesAria'))}">`
      + grid
      + bodies
      + overlays
      + rsiSvg
      + `<line x1="${pL}" y1="${priceTop}" x2="${pL}" y2="${priceBottom}" stroke="var(--accent-line)" visibility="hidden" id="cndl-v"/>`
      + `<text x="${pL}" y="${H - 6}" font-family="var(--font-mono)" font-size="10" fill="var(--text-low)">${esc(firstDate)}</text>`
      + `<text x="${W - pR}" y="${H - 6}" text-anchor="end" font-family="var(--font-mono)" font-size="10" fill="var(--text-mid)">${esc(lastDate)}</text>`
      + '</svg>';
  }

  /** Ligne de lecture OHLC sous le graphique + croix clavier/souris. */
  function wireCandleCrosshair(container, caption, payload, opts = {}) {
    const bars = payload?.candles || [];
    const n = bars.length;
    if (n === 0) return;
    const svg = container.querySelector('#cndl-svg');
    if (!svg) return;
    const { W, tall } = candleSize(opts);
    const pL = 52;
    const pR = 16;
    const priceTop = 16;
    const priceBottom = (opts.rsi ? 236 : 254) + tall;
    const slot = (W - pL - pR) / n;
    const vLine = svg.querySelector('#cndl-v');
    let activeIdx = n - 1;
    const setCaption = (i) => {
      const c = bars[i];
      if (!caption) return;
      caption.textContent = t('company.candlesCaption', {
        date: dateFr(c.date),
        open: price(c.open),
        high: price(c.high),
        low: price(c.low),
        close: price(c.close),
      });
    };
    const focus = (i) => {
      activeIdx = Math.max(0, Math.min(n - 1, i));
      const x = pL + slot * (activeIdx + 0.5);
      vLine.setAttribute('x1', x.toFixed(1));
      vLine.setAttribute('x2', x.toFixed(1));
      vLine.setAttribute('y1', String(priceTop));
      vLine.setAttribute('y2', String(priceBottom));
      vLine.setAttribute('visibility', 'visible');
      setCaption(activeIdx);
    };
    const hide = () => { vLine.setAttribute('visibility', 'hidden'); setCaption(n - 1); };
    svg.addEventListener('mousemove', (e) => {
      const rect = svg.getBoundingClientRect();
      const relX = ((e.clientX - rect.left) / rect.width) * W;
      focus(Math.floor((relX - pL) / slot));
    });
    svg.addEventListener('mouseleave', hide);
    svg.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); focus(activeIdx - 1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); focus(activeIdx + 1); }
      else if (e.key === 'Escape') hide();
    });
    setCaption(n - 1);
  }

  const reviewChip = (f) => (f && f.review_flagged === 1 ? ` <span class="c-chip c-chip--warn" title="${t('common.reviewTitle')}">${t('common.review')}</span>` : '');
  /** Why a person should look at a forecast: said in words, on the page of the company. A mark set by hand, or by an earlier version, has no reason. */
  const reviewReasons = (f) => (f?.review_flagged === 1 ? (parseJson(f.model_json, {}).review_reasons || []).map((reason) => t(`review.${reason}`)) : []);
  /** Sous-navigation de Stratégies : Discord est une sous-section, pas une entrée principale (§5.1). */
  const strategySubnav = (current) => `<nav aria-label="${t('strategies.subnavLabel')}" style="display:flex;gap:8px;flex-wrap:wrap;">
    ${[['/strategies', t('strategies.subnavOverview')], ['/discord', t('strategies.subnavDiscord')], ['/assistant', t('strategies.subnavAssistant')]].map(([href, label]) => `<a href="${href}" data-link class="c-btn c-btn--sm ${href === current ? 'c-btn--primary' : 'c-btn--ghost'}" ${href === current ? 'aria-current="page"' : ''}>${label}</a>`).join('')}
  </nav>`;
  const pageHeader = (kicker, title, actions = '') => `
    <div class="c-page-head">
      <div style="min-width:0;overflow-wrap:anywhere;"><span class="t-micro">${kicker}</span><h1>${title}</h1></div>
      <div class="c-page-head__actions">${actions}</div>
    </div>`;

