export function renderLiveAppHtml({ brandName = 'Méridien', initialRoute = '/' } = {}) {
  const safeBrand = String(brandName).replace(/[<>&"]/g, '');
  return `<!DOCTYPE html>
<html lang="fr" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${safeBrand} — Terminal d'analyse boursière &amp; mémoire Obsidian</title>
  <meta name="description" content="Application web d'analyse financière multi-couches, prévisions P10–P90 calibrées, stratégies comparées, calendrier dividendes et mémoire centrale Obsidian.">
  <meta name="color-scheme" content="dark light">
  <style>
    :root {
      --font-display: "Suisse Int'l", "Inter Tight", "Helvetica Neue", Inter, system-ui, sans-serif;
      --font-ui: Inter, "SF Pro Text", system-ui, -apple-system, sans-serif;
      --font-mono: "IBM Plex Mono", "JetBrains Mono", ui-monospace, monospace;
      --bg-void: #040506; --bg-base: #07090B; --bg-elev-1: #0C0F12; --bg-elev-2: #121619; --bg-elev-3: #191E23;
      --line-subtle: rgba(255,255,255,.055); --line-base: rgba(255,255,255,.09); --line-strong: rgba(255,255,255,.16);
      --text-hi: #F2F5F6; --text-mid: #A6AEB5; --text-low: #7B848C; --text-invert: #05070A;
      --accent: #C8A96A; --accent-soft: rgba(200,169,106,.14); --accent-line: rgba(200,169,106,.42); --accent-glow: rgba(200,169,106,.22);
      --up: #22C58B; --up-soft: rgba(34,197,139,.12); --down: #F0554F; --down-soft: rgba(240,85,79,.12);
      --warn: #E8A33D; --warn-soft: rgba(232,163,61,.14); --info: #5B9BD5; --info-soft: rgba(91,155,213,.14);
      --viz-band: rgba(200,169,106,.12); --viz-grid: rgba(255,255,255,.055);
      --r-sm: 6px; --r-md: 10px; --r-lg: 16px;
      --dur-1: 120ms; --dur-2: 200ms; --dur-3: 320ms;
      --ease-out-quart: cubic-bezier(.25,1,.5,1);
    }
    [data-theme="light"] {
      --bg-void:#F2F1ED; --bg-base:#F7F6F2; --bg-elev-1:#FFFFFF; --bg-elev-2:#EFEDE7; --bg-elev-3:#E5E2D9;
      --line-subtle:rgba(12,15,18,.07); --line-base:rgba(12,15,18,.12); --line-strong:rgba(12,15,18,.22);
      --text-hi:#0B0E11; --text-mid:#3F4750; --text-low:#58616B; --text-invert:#F7F6F2;
      --accent:#87682B; --accent-soft:rgba(135,104,43,.12); --accent-line:rgba(135,104,43,.45);
      --up:#0F7A53; --down:#C2302B; --warn:#9A6008; --info:#245D94; --viz-grid:rgba(12,15,18,.08);
    }
    *, *::before, *::after { box-sizing: border-box; }
    html, body { margin:0; padding:0; background:var(--bg-base); color:var(--text-hi); font-family:var(--font-ui); line-height:1.55; }
    body { min-height:100vh; display:flex; flex-direction:column; background: radial-gradient(ellipse 80% 45% at 10% 0%, rgba(200,169,106,.05), transparent 60%), var(--bg-base); }
    :focus-visible { outline:2px solid var(--accent); outline-offset:2px; border-radius:3px; }
    .u-skip { position:fixed; top:-80px; left:16px; z-index:900; background:var(--text-hi); color:var(--text-invert); padding:10px 16px; border-radius:6px; text-decoration:none; }
    .u-skip:focus { top:16px; }
    h1,h2,h3 { font-family:var(--font-display); margin:0; font-weight:500; letter-spacing:-0.02em; }
    h1 { font-size:clamp(1.75rem,3.4vw,2.75rem); line-height:1.1; }
    h2 { font-size:clamp(1.3rem,2.2vw,1.8rem); line-height:1.2; }
    h3 { font-size:1.1rem; }
    p { margin:0; color:var(--text-mid); }
    .t-mono, .t-num { font-family:var(--font-mono); font-variant-numeric:tabular-nums; font-feature-settings:"tnum","ss01"; }
    .t-micro { font-family:var(--font-mono); font-size:11px; letter-spacing:.08em; text-transform:uppercase; color:var(--text-low); }
    .t-up { color:var(--up); } .t-down { color:var(--down); } .t-warn { color:var(--warn); } .t-accent { color:var(--accent); }
    .l-wrap { width:100%; max-width:1440px; margin-inline:auto; padding-inline:clamp(16px,3.5vw,36px); }

    .c-header { position:sticky; top:0; z-index:200; background:rgba(7,9,11,.84); backdrop-filter:blur(12px); border-bottom:1px solid var(--line-base); }
    [data-theme="light"] .c-header { background:rgba(247,246,242,.9); }
    .c-header__inner { min-height:64px; display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; padding-block:8px; }
    .c-brand { display:inline-flex; align-items:center; gap:10px; text-decoration:none; color:var(--text-hi); font-family:var(--font-display); font-weight:600; }
    .c-brand__mark { width:24px; height:24px; border:1px solid var(--accent-line); border-radius:4px; display:grid; place-items:center; color:var(--accent); font-family:var(--font-mono); font-size:12px; }
    .c-nav { display:flex; align-items:center; gap:2px; flex-wrap:wrap; }
    .c-nav a { padding:8px 11px; min-height:40px; display:inline-flex; align-items:center; text-decoration:none; color:var(--text-mid); font-size:13.5px; border-radius:6px; transition:color var(--dur-1), background var(--dur-1); }
    .c-nav a:hover, .c-nav a[aria-current="page"] { color:var(--text-hi); background:var(--line-subtle); }
    .c-nav a[aria-current="page"] { color:var(--accent); }

    .c-degraded-banner { background:var(--warn-soft); border-bottom:1px solid rgba(232,163,61,.4); color:var(--text-hi); padding:10px 0; font-size:13px; }
    .c-degraded-banner[hidden] { display:none; }

    main { flex:1; padding-block:32px 64px; }
    .c-grid-4 { display:grid; grid-template-columns:repeat(4, minmax(0,1fr)); gap:16px; }
    .c-grid-3 { display:grid; grid-template-columns:repeat(3, minmax(0,1fr)); gap:16px; }
    .c-grid-2 { display:grid; grid-template-columns:repeat(2, minmax(0,1fr)); gap:20px; }
    .c-asym { display:grid; grid-template-columns:minmax(0,7fr) minmax(0,5fr); gap:24px; align-items:start; }

    .c-card { background:var(--bg-elev-1); border:1px solid var(--line-base); border-radius:var(--r-md); padding:20px; display:grid; gap:12px; }
    .c-card__label { font-family:var(--font-mono); font-size:11px; letter-spacing:.08em; text-transform:uppercase; color:var(--text-low); display:flex; justify-content:space-between; align-items:center; gap:8px; }
    .c-card__value { font-family:var(--font-mono); font-size:clamp(1.4rem,2.4vw,2rem); font-weight:500; color:var(--text-hi); }

    .c-btn { display:inline-flex; align-items:center; justify-content:center; gap:8px; min-height:44px; padding:0 18px; border-radius:var(--r-md); font-size:13.5px; font-weight:500; text-decoration:none; cursor:pointer; border:1px solid transparent; transition:all var(--dur-2) var(--ease-out-quart); }
    .c-btn--primary { background:var(--text-hi); color:var(--text-invert); }
    .c-btn--primary:hover:not(:disabled) { box-shadow:0 0 0 1px var(--accent-line), 0 10px 28px -12px var(--accent-glow); }
    .c-btn--ghost { background:transparent; color:var(--text-hi); border-color:var(--line-strong); }
    .c-btn--ghost:hover:not(:disabled) { background:var(--bg-elev-2); border-color:var(--accent-line); }
    .c-btn--sm { min-height:38px; padding:0 12px; font-size:12.5px; }
    .c-btn:disabled { opacity:.45; cursor:not-allowed; }

    .c-chip { display:inline-flex; align-items:center; gap:6px; padding:3px 8px; border-radius:4px; font-family:var(--font-mono); font-size:11px; text-transform:uppercase; letter-spacing:.05em; border:1px solid var(--line-strong); }
    .c-chip--fait { background:rgba(255,255,255,.04); color:var(--text-hi); }
    .c-chip--estimation { background:var(--accent-soft); color:var(--accent); border-color:var(--accent-line); }
    .c-chip--hypothese { background:transparent; color:var(--text-mid); border-style:dashed; }
    .c-chip--up { background:var(--up-soft); color:var(--up); border-color:rgba(34,197,139,.35); }
    .c-chip--down { background:var(--down-soft); color:var(--down); border-color:rgba(240,85,79,.35); }
    .c-chip--warn { background:var(--warn-soft); color:var(--warn); border-color:rgba(232,163,61,.35); }
    .c-chip--missing { background:var(--bg-elev-2); color:var(--text-low); border-style:dotted; }

    .c-status { display:inline-flex; align-items:center; gap:8px; font-family:var(--font-mono); font-size:12px; color:var(--text-mid); }
    .c-status__dot { width:8px; height:8px; border-radius:50%; }
    .c-status--ok .c-status__dot { background:var(--up); }
    .c-status--degraded .c-status__dot { background:var(--warn); }
    .c-status--down .c-status__dot { background:var(--down); }

    .c-table-wrap { overflow-x:auto; border:1px solid var(--line-base); border-radius:var(--r-md); background:var(--bg-elev-1); }
    .c-table { width:100%; border-collapse:collapse; font-size:13.5px; }
    .c-table th, .c-table td { padding:11px 14px; text-align:left; border-bottom:1px solid var(--line-subtle); }
    .c-table thead th { background:var(--bg-elev-2); font-family:var(--font-mono); font-size:11px; text-transform:uppercase; letter-spacing:.07em; color:var(--text-low); white-space:nowrap; }
    .c-table .is-num { text-align:right; font-family:var(--font-mono); white-space:nowrap; }
    .c-table tbody tr:hover { background:rgba(255,255,255,.025); }

    .c-field { display:grid; gap:6px; }
    .c-field label { font-size:13px; color:var(--text-hi); }
    .c-field input, .c-field select, .c-field textarea { width:100%; min-height:42px; padding:9px 12px; background:var(--bg-void); border:1px solid var(--line-strong); border-radius:6px; color:var(--text-hi); font-family:var(--font-ui); }
    .c-code { margin:0; padding:16px; background:var(--bg-void); border:1px solid var(--line-base); border-radius:var(--r-md); font-family:var(--font-mono); font-size:12px; line-height:1.6; overflow-x:auto; white-space:pre-wrap; color:var(--text-mid); }

    .c-footer { background:var(--bg-void); border-top:1px solid var(--line-base); padding:28px 0; font-size:12.5px; color:var(--text-low); }
    @media (max-width: 980px) { .c-grid-4, .c-grid-3, .c-grid-2, .c-asym { grid-template-columns: 1fr; } }
    @media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition-duration:0.01ms !important; animation-duration:0.01ms !important; } }
  </style>
</head>
<body>
  <a href="#app-main" class="u-skip">Aller au contenu principal</a>

  <header class="c-header">
    <div class="l-wrap c-header__inner">
      <a href="/" class="c-brand" data-link>
        <span class="c-brand__mark" aria-hidden="true">M</span>
        <span>${safeBrand}</span>
      </a>
      <nav class="c-nav" aria-label="Navigation principale" id="main-nav">
        <a href="/" data-link>Vue globale</a>
        <a href="/analyses" data-link>Analyses</a>
        <a href="/previsions" data-link>Prévisions</a>
        <a href="/recommandations" data-link>Recommandations</a>
        <a href="/strategies" data-link>Stratégies</a>
        <a href="/calendrier" data-link>Calendrier</a>
        <a href="/discord" data-link>Discord</a>
        <a href="/rapports" data-link>Rapports</a>
        <a href="/status" data-link>Santé</a>
      </nav>
      <div style="display:flex;gap:8px;align-items:center;">
        <a href="/meridien.html" class="c-btn c-btn--ghost c-btn--sm" title="Ouvrir la landing autonome LIVRABLE A">Vitrine HTML</a>
        <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="app-theme-btn">Thème</button>
      </div>
    </div>
  </header>

  <div class="c-degraded-banner" id="degraded-banner" role="alert" hidden>
    <div class="l-wrap" id="degraded-banner-text"></div>
  </div>

  <main id="app-main" class="l-wrap" tabindex="-1">
    <p class="t-micro">Chargement du terminal ${safeBrand}…</p>
  </main>

  <footer class="c-footer">
    <div class="l-wrap" style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:14px;align-items:center;">
      <div id="footer-health" class="c-status c-status--ok"><span class="c-status__dot"></span>Vérification de la santé système…</div>
      <div>Analyses informatives — ne constituent pas un conseil en investissement. Performance passée ≠ performance future.</div>
    </div>
  </footer>

  <script>
  (() => {
    'use strict';
    const root = document.getElementById('app-main');
    const navLinks = [...document.querySelectorAll('#main-nav a')];
    const fmt = (n, d = 2) => n === null || n === undefined ? null : new Intl.NumberFormat('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }).format(Number(n));
    const missing = '<span class="c-chip c-chip--missing">Donnée manquante</span>';
    const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

    async function api(url, opts = {}) {
      const res = await fetch(url, {
        headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
        ...opts,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Erreur API ' + res.status);
      return data;
    }

    async function refreshHealth() {
      try {
        const h = await api('/health');
        const footer = document.getElementById('footer-health');
        footer.className = 'c-status c-status--' + (h.status === 'ok' ? 'ok' : h.status === 'degraded' ? 'degraded' : 'down');
        footer.innerHTML = '<span class="c-status__dot"></span>Statut : ' + esc(h.status.toUpperCase())
          + ' · Vault : ' + (h.vault.synced_at ? esc(h.vault.synced_at.slice(0, 19).replace('T', ' ')) : 'non sync')
          + ' · File attente : ' + h.vault.pending_writes;

        const banner = document.getElementById('degraded-banner');
        if (h.status !== 'ok') {
          banner.hidden = false;
          document.getElementById('degraded-banner-text').textContent =
            'Données partielles — mode ' + h.status.toUpperCase()
            + ' · Sources indisponibles : ' + ((h.sources?.sourcesDown || []).join(', ') || 'aucune')
            + ' · Dernière synchro vault fiable : ' + (h.vault.synced_at || 'inconnue');
        } else {
          banner.hidden = true;
        }
        return h;
      } catch (err) {
        const footer = document.getElementById('footer-health');
        footer.className = 'c-status c-status--down';
        footer.innerHTML = '<span class="c-status__dot"></span>API indisponible : ' + esc(err.message);
      }
    }

    function renderSvgChart(quotes, fc) {
      if (!quotes || quotes.length === 0) return '<p class="t-micro">Aucune série de cours.</p>';
      const ordered = [...quotes].reverse();
      const vals = ordered.map((q) => q.close);
      const all = [...vals, ...(fc ? [fc.p10, fc.p50, fc.p90] : [])];
      const minV = Math.min(...all) * 0.97, maxV = Math.max(...all) * 1.03;
      const W = 680, H = 260, pL = 48, pR = 20, pT = 16, pB = 26;
      const xEnd = fc ? pL + (W - pL - pR) * 0.72 : W - pR;
      const sx = (i) => pL + (i / Math.max(1, vals.length - 1)) * (xEnd - pL);
      const sy = (v) => pT + ((maxV - v) / Math.max(0.01, maxV - minV)) * (H - pT - pB);
      const path = vals.map((v, i) => (i === 0 ? 'M' : 'L') + sx(i).toFixed(1) + ',' + sy(v).toFixed(1)).join(' ');
      // MM20 overlay
      const mm = vals.map((_, i) => {
        const slice = vals.slice(Math.max(0, i - 19), i + 1);
        return slice.reduce((a, b) => a + b, 0) / slice.length;
      });
      const mmPath = mm.map((v, i) => (i === 0 ? 'M' : 'L') + sx(i).toFixed(1) + ',' + sy(v).toFixed(1)).join(' ');
      let grid = '';
      for (let i = 0; i <= 4; i++) {
        const v = minV + (i / 4) * (maxV - minV);
        const y = sy(v);
        grid += '<line x1="' + pL + '" y1="' + y.toFixed(1) + '" x2="' + (W - pR) + '" y2="' + y.toFixed(1) + '" stroke="var(--viz-grid)"/>'
          + '<text x="' + (pL - 6) + '" y="' + (y + 3).toFixed(1) + '" text-anchor="end" font-family="var(--font-mono)" font-size="10" fill="var(--text-low)">' + v.toFixed(0) + '</text>';
      }
      let proj = '';
      if (fc) {
        const lx = sx(vals.length - 1), ly = sy(vals[vals.length - 1]);
        proj = '<polygon points="' + lx.toFixed(1) + ',' + ly.toFixed(1) + ' ' + (W - pR) + ',' + sy(fc.p90).toFixed(1) + ' ' + (W - pR) + ',' + sy(fc.p10).toFixed(1) + '" fill="var(--viz-band)" stroke="var(--accent-line)"/>'
          + '<line x1="' + lx.toFixed(1) + '" y1="' + ly.toFixed(1) + '" x2="' + (W - pR) + '" y2="' + sy(fc.p50).toFixed(1) + '" stroke="var(--accent)" stroke-width="2"/>'
          + '<line x1="' + lx.toFixed(1) + '" y1="' + sy(fc.p10).toFixed(1) + '" x2="' + (W - pR) + '" y2="' + sy(fc.p10).toFixed(1) + '" stroke="var(--down)" stroke-dasharray="5 4"/>';
      }
      return '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:auto;" role="img" aria-label="Historique des cours, moyenne mobile 20 séances et bande de prévision P10–P90">'
        + grid + proj
        + '<path d="' + mmPath + '" fill="none" stroke="var(--info)" stroke-width="1.2" stroke-dasharray="3 3"/>'
        + '<path d="' + path + '" fill="none" stroke="var(--text-hi)" stroke-width="1.8"/>'
        + '<text x="' + pL + '" y="' + (H - 6) + '" font-family="var(--font-mono)" font-size="10" fill="var(--text-low)">' + esc(ordered[0].date) + '</text>'
        + '<text x="' + xEnd.toFixed(1) + '" y="' + (H - 6) + '" text-anchor="end" font-family="var(--font-mono)" font-size="10" fill="var(--text-mid)">' + esc(ordered[ordered.length - 1].date) + '</text>'
        + '</svg>';
    }

    async function renderDashboard() {
      const [overview, health] = await Promise.all([api('/api/v1/overview'), refreshHealth()]);
      const sc = overview.scorecard;
      root.innerHTML = \`
        <div style="display:grid;gap:24px;">
          <div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:12px;">
            <div>
              <span class="t-micro">Terminal autonome · SQLite + Obsidian Vault</span>
              <h1>Vue d'ensemble Méridien</h1>
            </div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;">
              <a href="/analyses/AIR.PA" data-link class="c-btn c-btn--primary c-btn--sm">Ouvrir AIR.PA</a>
              <a href="/rapports" data-link class="c-btn c-btn--ghost c-btn--sm">Rapport hebdo</a>
            </div>
          </div>

          <div class="c-grid-4">
            <article class="c-card"><div class="c-card__label">Prévisions résolues</div><div class="c-card__value">\${sc.n_resolved}</div><div class="t-micro">Ouvertes : \${sc.n_open}</div></article>
            <article class="c-card"><div class="c-card__label">Direction correcte</div><div class="c-card__value t-up">\${sc.hit_rate !== null ? fmt(sc.hit_rate, 1) + ' %' : missing}</div><div class="t-micro">Couverture P10–P90 : \${sc.coverage_p10_p90 !== null ? fmt(sc.coverage_p10_p90, 1) + ' %' : 'N/A'}</div></article>
            <article class="c-card"><div class="c-card__label">Brier score moyen</div><div class="c-card__value t-accent">\${sc.brier_mean !== null ? fmt(sc.brier_mean, 3) : missing}</div><div class="t-micro">Cible contractuelle &lt; 0,22</div></article>
            <article class="c-card"><div class="c-card__label">Sociétés &amp; Vault</div><div class="c-card__value">\${overview.companies.length}</div><div class="t-micro">Intégrité vault : \${esc(health?.vault?.integrity || 'ok')}</div></article>
          </div>

          <div class="c-asym">
            <div class="c-table-wrap">
              <table class="c-table">
                <thead><tr><th>Ticker</th><th>Société</th><th>Secteur</th><th class="is-num">Cours</th><th class="is-num">Cible P50</th><th>Reco</th></tr></thead>
                <tbody>
                  \${overview.companies.map((c) => \`<tr>
                    <td class="t-mono"><a href="/analyses/\${encodeURIComponent(c.ticker)}" data-link style="color:var(--accent);text-decoration:none;font-weight:600;">\${esc(c.ticker)}</a></td>
                    <td>\${esc(c.name)}</td>
                    <td style="color:var(--text-low);">\${esc(c.sector)}</td>
                    <td class="is-num">\${c.latest_close !== null ? fmt(c.latest_close) + ' ' + esc(c.currency) : missing}</td>
                    <td class="is-num t-accent">\${c.latest_p50 !== null ? fmt(c.latest_p50) + ' ' + esc(c.currency) : missing}</td>
                    <td>\${c.latest_action ? '<span class="c-chip c-chip--estimation">' + esc(c.latest_action) + '</span>' : missing}</td>
                  </tr>\`).join('')}
                </tbody>
              </table>
            </div>
            <div class="c-card">
              <div class="c-card__label">Prochains dividendes (3 dates)</div>
              \${overview.upcoming_dividends.slice(0, 5).map((d) => \`
                <div style="padding:10px;background:var(--bg-void);border:1px solid var(--line-subtle);border-radius:6px;display:grid;gap:4px;">
                  <div style="display:flex;justify-content:space-between;"><strong class="t-mono">\${esc(d.ticker)}</strong><span class="t-mono t-accent">\${fmt(d.amount)} \${esc(d.currency)} (\${d.yield_pct ? fmt(d.yield_pct) + ' %' : 'N/A'})</span></div>
                  <div class="t-micro">Annonce \${esc(d.announce_date || 'N/A')} · Ex \${esc(d.ex_date || 'N/A')} · Versement \${esc(d.pay_date || 'N/A')}</div>
                </div>
              \`).join('')}
            </div>
          </div>
        </div>\`;
    }

    async function renderCompany(ticker) {
      const data = await api('/api/v1/companies/' + encodeURIComponent(ticker));
      const c = data.company;
      const fc = data.forecasts[0] || null;
      const rec = data.recommendations[0] || null;
      const div = data.dividends[0] || null;
      const earn = data.earnings[0] || null;
      const args = rec ? JSON.parse(rec.arguments_json || '[]') : [];
      const risks = rec ? JSON.parse(rec.risks_json || '[]') : [];
      const invs = fc ? JSON.parse(fc.invalidation_json || '[]') : [];

      root.innerHTML = \`
        <div style="display:grid;gap:22px;">
          <div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:12px;">
            <div>
              <span class="t-micro">\${esc(c.sector)} · ISIN \${esc(c.isin || 'N/A')} · Vault notes liées : \${data.vault_context.total_related_notes}</span>
              <h1>\${esc(c.ticker)} — \${esc(c.name)}</h1>
            </div>
            <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
              <span class="t-num" style="font-size:1.5rem;font-weight:600;">\${data.quotes[0] ? fmt(data.quotes[0].close) + ' ' + esc(c.currency) : missing}</span>
              \${rec ? '<span class="c-chip c-chip--estimation">' + esc(rec.action) + ' · ' + fmt(rec.conviction) + '</span>' : ''}
              <button type="button" class="c-btn c-btn--primary c-btn--sm" id="run-analysis-btn">Relancer l'analyse (Vault + 7 couches)</button>
            </div>
          </div>

          <div class="c-asym">
            <div class="c-card">
              <div class="c-card__label">Historique + MM20 + Bande P10–P90 <span class="t-accent">\${fc ? 'Horizon ' + esc(fc.horizon) : ''}</span></div>
              \${renderSvgChart(data.quotes, fc)}
              <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;padding-top:10px;border-top:1px solid var(--line-subtle);">
                <div><div class="t-micro">Dividende annoncé</div><div class="t-num">\${div ? fmt(div.amount) + ' ' + esc(div.currency) : missing}</div></div>
                <div><div class="t-micro">Date d'annonce</div><div class="t-num">\${esc(div?.announce_date || 'N/A')}</div></div>
                <div><div class="t-micro">Détachement (ex)</div><div class="t-num t-accent">\${esc(div?.ex_date || 'N/A')}</div></div>
                <div><div class="t-micro">Versement</div><div class="t-num t-up">\${esc(div?.pay_date || 'N/A')}</div></div>
              </div>
            </div>

            <div style="display:grid;gap:14px;">
              <div class="c-card">
                <div class="c-card__label">Prévision &amp; Invalidation \${fc?.degraded ? '<span class="c-chip c-chip--warn">Dégradée</span>' : ''}</div>
                \${fc ? \`
                  <div class="c-grid-3">
                    <div><div class="t-micro">P10</div><div class="t-num t-down">\${fmt(fc.p10)} €</div></div>
                    <div><div class="t-micro">P50 (\${fc.expected_return_pct}%)</div><div class="t-num t-accent">\${fmt(fc.p50)} €</div></div>
                    <div><div class="t-micro">P90</div><div class="t-num t-up">\${fmt(fc.p90)} €</div></div>
                  </div>
                  <div style="font-size:13px;color:var(--text-mid);">\${invs.map((i) => '<div>• <strong>Invalidation :</strong> ' + esc(i.condition) + '</div>').join('')}</div>
                \` : missing}
              </div>

              <div class="c-card">
                <div class="c-card__label">Arguments épistémiques</div>
                \${args.map((a) => '<div style="display:flex;gap:8px;align-items:flex-start;font-size:13px;"><span class="c-chip c-chip--' + (a.tag === 'FAIT' ? 'fait' : a.tag === 'ESTIMATION' ? 'estimation' : 'hypothese') + '">' + esc(a.tag) + '</span><span>' + esc(a.text) + '</span></div>').join('') || missing}
              </div>
            </div>
          </div>

          <div class="c-grid-3">
            <div class="c-card">
              <div class="c-card__label">Fondamentaux (\${esc(earn?.period || 'N/A')})</div>
              <div style="font-size:13px;display:grid;gap:6px;">
                <div>CA : <strong class="t-num">\${earn?.revenue ? fmt(earn.revenue / 1e9) + ' Md€' : missing}</strong></div>
                <div>FCF : <strong class="t-num">\${earn?.fcf ? fmt(earn.fcf / 1e9) + ' Md€' : missing}</strong></div>
                <div>Marge EBIT : <strong class="t-num">\${earn?.ebit_margin_pct !== null && earn?.ebit_margin_pct !== undefined ? fmt(earn.ebit_margin_pct, 1) + ' %' : missing}</strong></div>
                <div>PER : <strong class="t-num">\${earn?.per ? fmt(earn.per, 1) + 'x' : missing}</strong></div>
                <p style="margin-top:6px;">\${esc(earn?.guidance || '')}</p>
              </div>
            </div>
            <div class="c-card">
              <div class="c-card__label">Risques identifiés</div>
              \${risks.map((r) => '<div style="font-size:13px;"><strong>' + esc(r.description) + '</strong><br><span class="t-micro">Prob. ' + Math.round((r.probability || 0) * 100) + ' % · Impact ' + esc(r.impact) + '</span></div>').join('') || missing}
            </div>
            <div class="c-card">
              <div class="c-card__label">Enseignements Obsidian lus (\${data.vault_context.lessons.length})</div>
              \${data.lessons.map((l) => '<div style="font-size:13px;"><span class="t-micro">' + esc(l.date) + ' · ' + esc(l.responsible_layer) + '</span><p>' + esc(l.description) + '</p></div>').join('') || '<p style="font-size:13px;">Aucune erreur significative archivée sur ce titre.</p>'}
            </div>
          </div>
        </div>\`;

      document.getElementById('run-analysis-btn').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = 'Lecture vault & calcul…';
        try {
          await api('/api/v1/companies/' + encodeURIComponent(ticker) + '/analyze', { method: 'POST', body: JSON.stringify({ horizon: '3M' }) });
          await renderCompany(ticker);
        } catch (err) {
          alert(err.message);
          btn.disabled = false;
        }
      });
    }

    async function renderPrevisions() {
      const data = await api('/api/v1/forecasts');
      const sc = data.scorecard;
      root.innerHTML = \`
        <div style="display:grid;gap:20px;">
          <h1>Prévisions &amp; Calibration</h1>
          <div class="c-grid-4">
            <div class="c-card"><div class="c-card__label">Résolues</div><div class="c-card__value">\${sc.n_resolved}</div></div>
            <div class="c-card"><div class="c-card__label">Hit rate</div><div class="c-card__value t-up">\${sc.hit_rate !== null ? fmt(sc.hit_rate, 1) + ' %' : missing}</div></div>
            <div class="c-card"><div class="c-card__label">Brier moyen</div><div class="c-card__value t-accent">\${sc.brier_mean !== null ? fmt(sc.brier_mean, 3) : missing}</div></div>
            <div class="c-card"><div class="c-card__label">Couverture P10–P90</div><div class="c-card__value">\${sc.coverage_p10_p90 !== null ? fmt(sc.coverage_p10_p90, 1) + ' %' : missing}</div></div>
          </div>
          <div class="c-table-wrap">
            <table class="c-table">
              <thead><tr><th>Émise le</th><th>Ticker</th><th>Horizon</th><th class="is-num">Réf.</th><th class="is-num">P50</th><th class="is-num">Réalisé</th><th class="is-num">Erreur %</th><th class="is-num">Brier</th><th>Statut</th></tr></thead>
              <tbody>
                \${data.forecasts.map((f) => \`<tr>
                  <td class="t-mono">\${esc(f.issued_at.slice(0, 10))}</td>
                  <td class="t-mono"><a href="/analyses/\${encodeURIComponent(f.ticker)}" data-link style="color:var(--accent);">\${esc(f.ticker)}</a></td>
                  <td class="t-mono">\${esc(f.horizon)}</td>
                  <td class="is-num">\${fmt(f.reference_price)}</td>
                  <td class="is-num t-accent">\${fmt(f.p50)}</td>
                  <td class="is-num">\${f.outcome_price !== null ? fmt(f.outcome_price) : missing}</td>
                  <td class="is-num">\${f.error_pct !== null ? fmt(f.error_pct, 1) + ' %' : '—'}</td>
                  <td class="is-num">\${f.brier !== null ? fmt(f.brier, 3) : '—'}</td>
                  <td><span class="c-chip \${f.status === 'open' ? 'c-chip--estimation' : 'c-chip--fait'}">\${esc(f.status)}</span></td>
                </tr>\`).join('')}
              </tbody>
            </table>
          </div>
        </div>\`;
    }

    async function renderRecommendations() {
      const data = await api('/api/v1/recommendations');
      const groups = { acheter: [], conserver: [], vendre: [], surveiller: [] };
      for (const r of data.recommendations) (groups[r.action] || groups.conserver).push(r);
      const col = (title, items, cls) => \`
        <div style="display:grid;gap:12px;align-content:start;">
          <div class="t-micro \${cls}">\${title} (\${items.length})</div>
          \${items.map((r) => \`
            <article class="c-card">
              <div class="c-card__label"><a href="/analyses/\${encodeURIComponent(r.ticker)}" data-link style="color:var(--accent);text-decoration:none;">\${esc(r.ticker)}</a><span>Conviction \${fmt(r.conviction)}</span></div>
              <p style="font-size:13.5px;color:var(--text-hi);">\${esc(r.thesis)}</p>
              <div class="t-micro">Invalidation : \${esc(r.invalidation_level)}</div>
              <div class="t-micro">Revue obligatoire : \${esc(r.review_date)}</div>
            </article>\`).join('') || '<div class="c-card"><span class="t-micro">Aucune ligne</span></div>'}
        </div>\`;
      root.innerHTML = \`<div style="display:grid;gap:20px;"><h1>Recommandations datées</h1><div class="c-grid-3">\${col('Acheter', groups.acheter, 't-up')}\${col('Conserver / Surveiller', [...groups.conserver, ...groups.surveiller], 't-accent')}\${col('Vendre', groups.vendre, 't-down')}</div></div>\`;
    }

    async function renderStrategies() {
      const data = await api('/api/v1/strategies');
      root.innerHTML = \`
        <div style="display:grid;gap:22px;">
          <div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:12px;">
            <div><span class="t-micro">Utilisateur &amp; propositions automatiques</span><h1>Stratégies d'investissement</h1></div>
          </div>
          <div class="c-table-wrap">
            <table class="c-table">
              <thead><tr><th>Stratégie</th><th>Auteur</th><th>Statut</th><th class="is-num">CAGR</th><th class="is-num">Volatilité</th><th class="is-num">Sharpe</th><th class="is-num">Max DD</th><th class="is-num">Div.</th></tr></thead>
              <tbody>
                \${data.strategies.map((s) => \`<tr>
                  <td><strong>\${esc(s.name)}</strong><br><span class="t-micro">\${esc(s.thesis.slice(0, 90))}</span></td>
                  <td><span class="c-chip \${s.author === 'engine' ? 'c-chip--estimation' : 'c-chip--fait'}">\${esc(s.author)}</span></td>
                  <td class="t-mono">\${esc(s.status)}</td>
                  <td class="is-num t-up">\${s.cagr !== null ? fmt(s.cagr, 1) + ' %' : missing}</td>
                  <td class="is-num">\${s.volatility !== null ? fmt(s.volatility, 1) + ' %' : missing}</td>
                  <td class="is-num t-accent">\${s.sharpe !== null ? fmt(s.sharpe, 2) : missing}</td>
                  <td class="is-num t-down">\${s.max_drawdown !== null ? fmt(s.max_drawdown, 1) + ' %' : missing}</td>
                  <td class="is-num">\${s.dividend_yield !== null ? fmt(s.dividend_yield, 1) + ' %' : missing}</td>
                </tr>\`).join('')}
              </tbody>
            </table>
          </div>

          <form class="c-card" id="live-strat-form">
            <div class="c-card__label">Générer une nouvelle stratégie (enregistrée en DB + Obsidian)</div>
            <div class="c-grid-4">
              <div class="c-field"><label for="ls-name">Nom (optionnel)</label><input id="ls-name" placeholder="Ex : Europe Cash-Flow 2027"></div>
              <div class="c-field"><label for="ls-risk">Risque</label><select id="ls-risk"><option value="faible">Faible</option><option value="moderee" selected>Modérée</option><option value="elevee">Élevée</option></select></div>
              <div class="c-field"><label for="ls-dd">Drawdown max (%)</label><input id="ls-dd" type="number" min="5" max="35" value="15"></div>
              <div class="c-field"><label for="ls-yield">Part dividendes (%)</label><input id="ls-yield" type="number" min="0" max="100" value="50"></div>
            </div>
            <div style="display:flex;justify-content:flex-end;">
              <button type="submit" class="c-btn c-btn--primary c-btn--sm">Générer &amp; persister dans le vault</button>
            </div>
          </form>
        </div>\`;

      document.getElementById('live-strat-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        await api('/api/v1/strategies/propose', {
          method: 'POST',
          body: JSON.stringify({
            name: document.getElementById('ls-name').value || null,
            risk_level: document.getElementById('ls-risk').value,
            max_drawdown_pct: Number(document.getElementById('ls-dd').value),
            yield_ratio: Number(document.getElementById('ls-yield').value),
          }),
        });
        await renderStrategies();
      });
    }

    async function renderCalendar() {
      const data = await api('/api/v1/calendar');
      root.innerHTML = \`
        <div style="display:grid;gap:20px;">
          <h1>Calendrier boursier enrichi</h1>
          <p>Annonces de dividendes, dates de détachement (ex-dividende), dates de versement, montants et publications trimestrielles.</p>
          <div class="c-table-wrap">
            <table class="c-table">
              <thead><tr><th>Ticker</th><th>Exercice / Type</th><th class="is-num">Montant</th><th class="is-num">Rendement</th><th>Annonce</th><th>Détachement (Ex)</th><th>Versement</th></tr></thead>
              <tbody>
                \${data.dividends.map((d) => \`<tr>
                  <td class="t-mono"><a href="/analyses/\${encodeURIComponent(d.ticker)}" data-link style="color:var(--accent);">\${esc(d.ticker)}</a></td>
                  <td>FY\${d.fiscal_year} · \${esc(d.label)}</td>
                  <td class="is-num">\${fmt(d.amount)} \${esc(d.currency)}</td>
                  <td class="is-num">\${d.yield_pct ? fmt(d.yield_pct) + ' %' : missing}</td>
                  <td class="t-mono">\${esc(d.announce_date || 'N/A')}</td>
                  <td class="t-mono t-accent">\${esc(d.ex_date || 'N/A')}</td>
                  <td class="t-mono t-up">\${esc(d.pay_date || 'N/A')}</td>
                </tr>\`).join('')}
              </tbody>
            </table>
          </div>
        </div>\`;
    }

    async function renderDiscord() {
      const data = await api('/api/v1/discord');
      root.innerHTML = \`
        <div style="display:grid;gap:20px;">
          <h1>Observatoire Discord — Fiabilité mesurée</h1>
          <p>Shrinkage bayésien (α = 20). Aucun contributeur n'est pondéré ni présenté comme fiable avant n ≥ 20 prévisions résolues.</p>
          <div class="c-table-wrap">
            <table class="c-table">
              <thead><tr><th>Contributeur</th><th>Serveur</th><th class="is-num">Résolues (n)</th><th class="is-num">Hit rate</th><th class="is-num">p̂ bayésien</th><th class="is-num">Poids C7</th><th>Tier</th></tr></thead>
              <tbody>
                \${data.contributors.map((c) => \`<tr>
                  <td class="t-mono">\${esc(c.handle)}</td>
                  <td>\${esc(c.server)}</td>
                  <td class="is-num">\${c.n_resolved}</td>
                  <td class="is-num">\${c.hit_rate !== null ? fmt(c.hit_rate * 100, 1) + ' %' : missing}</td>
                  <td class="is-num t-accent">\${fmt(c.shrunk_score, 3)}</td>
                  <td class="is-num">\${fmt(c.layer_weight, 3)}</td>
                  <td><span class="c-chip \${c.n_resolved < 20 ? 'c-chip--warn' : c.reliability_tier === 'reliable' ? 'c-chip--up' : 'c-chip--fait'}">\${c.n_resolved < 20 ? 'Échantillon insuffisant (n < 20)' : esc(c.reliability_tier)}</span></td>
                </tr>\`).join('')}
              </tbody>
            </table>
          </div>
        </div>\`;
    }

    async function renderReports() {
      const data = await api('/api/v1/reports');
      const latest = data.reports[0] || null;
      root.innerHTML = \`
        <div style="display:grid;gap:20px;">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
            <div><span class="t-micro">Validateur anti-banalité actif (min 1200 mots · 9 sections)</span><h1>Rapports hebdomadaires</h1></div>
            <button type="button" class="c-btn c-btn--primary c-btn--sm" id="gen-rep-btn">Générer le rapport de la semaine</button>
          </div>
          \${latest ? \`
            <div class="c-card">
              <div class="c-card__label"><span>\${esc(latest.week_iso)} · \${latest.word_count} mots · statut : \${esc(latest.status)}</span>
                <a class="c-btn c-btn--ghost c-btn--sm" href="/api/v1/reports/\${encodeURIComponent(latest.week_iso)}/markdown" download="RAPPORT--\${esc(latest.week_iso)}.md">Télécharger .md</a>
              </div>
              <pre class="c-code">\${esc(latest.markdown)}</pre>
            </div>\` : '<p>Aucun rapport généré.</p>'}
        </div>\`;
      document.getElementById('gen-rep-btn').addEventListener('click', async () => {
        await api('/api/v1/reports/generate', { method: 'POST', body: '{}' });
        await renderReports();
      });
    }

    async function renderStatus() {
      const h = await refreshHealth();
      root.innerHTML = \`
        <div style="display:grid;gap:20px;">
          <h1>Santé, Jobs &amp; Intégrité Vault</h1>
          <div class="c-grid-3">
            <div class="c-card"><div class="c-card__label">Statut global</div><div class="c-card__value">\${esc(h.status.toUpperCase())}</div><div class="t-micro">Version \${esc(h.version)} · DB : \${esc(h.db)}</div></div>
            <div class="c-card"><div class="c-card__label">Vault Obsidian</div><div class="c-card__value">\${esc(h.vault.integrity)}</div><div class="t-micro">File persistante : \${h.vault.pending_writes} · Mode : \${esc(h.vault.mode)}</div></div>
            <div class="c-card"><div class="c-card__label">Sources externes</div><div class="c-card__value">\${esc(h.sources.overall)}</div><div class="t-micro">HS : \${(h.sources.sourcesDown || []).join(', ') || 'aucune'}</div></div>
          </div>
          <div class="c-table-wrap">
            <table class="c-table">
              <thead><tr><th>Job</th><th>Fenêtre</th><th>Dernier statut</th><th class="is-num">Lignes</th><th>Dernière fin</th></tr></thead>
              <tbody>
                \${Object.entries(h.jobs).map(([name, j]) => \`<tr>
                  <td class="t-mono">\${esc(name)}</td>
                  <td>\${esc(j.window)}</td>
                  <td><span class="c-chip \${j.last_status === 'ok' ? 'c-chip--up' : j.last_status === 'failed' ? 'c-chip--down' : 'c-chip--fait'}">\${esc(j.last_status)}</span></td>
                  <td class="is-num">\${j.last_rows}</td>
                  <td class="t-mono">\${esc(j.last_ended_at || '—')}</td>
                </tr>\`).join('')}
              </tbody>
            </table>
          </div>
        </div>\`;
    }

    async function navigate(pathname, push = true) {
      if (push && window.location.pathname !== pathname) {
        window.history.pushState({}, '', pathname);
      }
      navLinks.forEach((a) => {
        const href = a.getAttribute('href');
        const active = href === '/' ? pathname === '/' : pathname.startsWith(href);
        a.toggleAttribute('aria-current', active);
        if (active) a.setAttribute('aria-current', 'page');
      });
      try {
        if (pathname === '/' || pathname === '/analyses') await renderDashboard();
        else if (pathname.startsWith('/analyses/')) await renderCompany(decodeURIComponent(pathname.slice('/analyses/'.length)));
        else if (pathname === '/previsions') await renderPrevisions();
        else if (pathname === '/recommandations') await renderRecommendations();
        else if (pathname === '/strategies') await renderStrategies();
        else if (pathname === '/calendrier') await renderCalendar();
        else if (pathname === '/discord') await renderDiscord();
        else if (pathname === '/rapports') await renderReports();
        else if (pathname === '/status') await renderStatus();
        else await renderDashboard();
      } catch (err) {
        root.innerHTML = '<div class="c-card"><h2>Erreur</h2><p>' + esc(err.message) + '</p></div>';
      }
    }

    document.addEventListener('click', (e) => {
      const a = e.target.closest('a[data-link]');
      if (!a) return;
      e.preventDefault();
      navigate(a.getAttribute('href'));
    });
    window.addEventListener('popstate', () => navigate(window.location.pathname, false));

    const savedTheme = localStorage.getItem('meridien_theme') || 'dark';
    document.documentElement.setAttribute('data-theme', savedTheme);
    document.getElementById('app-theme-btn').addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('meridien_theme', next);
    });

    navigate(${JSON.stringify(initialRoute)}, false);
  })();
  </script>
</body>
</html>`;
}
