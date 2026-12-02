/**
 * Shell HTML du terminal web : structure, styles et configuration injectée.
 * Le comportement vit dans `src/web/appClient.js` (servi sous /app.js) : aucun script inline,
 * ce qui permet une CSP stricte `script-src 'self' 'nonce-…'`.
 */
export function renderLiveAppHtml({ brandName = 'Méridien', initialRoute = '/', nonce = '', themeDefault = 'dark', locale = 'fr-FR' } = {}) {
  const safeBrand = String(brandName).replace(/[<>&\"]/g, '');
  const nonceAttr = nonce ? ` nonce="${String(nonce).replace(/[^A-Za-z0-9+/=]/g, '')}"` : '';
  const theme = themeDefault === 'light' ? 'light' : 'dark';
  // `<` est échappé pour qu'aucune valeur ne puisse fermer la balise de configuration
  const bootConfig = JSON.stringify({ initialRoute, themeDefault: theme, locale, brandName: safeBrand }).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="fr" data-theme="${theme}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${safeBrand} — Terminal d'analyse boursière &amp; mémoire Obsidian</title>
  <meta name="description" content="Application web d'analyse financière multi-couches, prévisions P10–P90 calibrées, stratégies comparées, calendrier dividendes et mémoire centrale Obsidian.">
  <meta name="color-scheme" content="dark light">
  <style${nonceAttr}>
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
    .c-toast { position:fixed; right:20px; bottom:20px; z-index:950; max-width:min(420px,calc(100vw - 40px)); padding:12px 16px; border-radius:var(--r-md); border:1px solid var(--line-strong); background:var(--bg-elev-2); color:var(--text-hi); font-size:13.5px; box-shadow:0 18px 40px -18px rgba(0,0,0,.6); }
    .c-toast[hidden] { display:none; }
    .c-toast--ok { border-color:rgba(34,197,139,.45); }
    .c-toast--error { border-color:rgba(240,85,79,.55); }
    .c-honeypot { position:absolute; left:-9999px; width:1px; height:1px; overflow:hidden; }
    .c-prose { display:block; line-height:1.7; }
    .c-prose h2, .c-prose h3, .c-prose h4 { margin-top:18px; }
    .c-prose p { margin:0 0 12px; }
    .c-prose ul { margin:0 0 12px; padding-left:20px; color:var(--text-mid); }
    .c-prose code { font-family:var(--font-mono); font-size:12.5px; background:var(--bg-void); padding:1px 5px; border-radius:4px; }
    .c-prose blockquote { margin:0 0 12px; padding-left:14px; border-left:2px solid var(--accent-line); color:var(--text-mid); }
    .c-prose a { color:var(--accent); }
    fieldset { color:var(--text-mid); }
    #session-badge { text-transform:none; letter-spacing:0; }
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
        <a href="/journal" data-link>Journal</a>
        <a href="/methode" data-link>Méthode</a>
        <a href="/acces" data-link>Accès</a>
        <a href="/status" data-link>Santé</a>
        <a href="/admin" data-link>Admin</a>
      </nav>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <span class="c-chip c-chip--fait" id="session-badge">Session…</span>
        <a href="/meridien.html" class="c-btn c-btn--ghost c-btn--sm" title="Ouvrir la landing autonome LIVRABLE A">Vitrine HTML</a>
        <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="app-theme-btn">Thème</button>
      </div>
    </div>
  </header>

  <div class="c-degraded-banner" id="degraded-banner" role="alert" hidden>
    <div class="l-wrap" id="degraded-banner-text"></div>
  </div>

  <main id="app-main" class="l-wrap" tabindex="-1">
    ${initialRoute === '/404'
      ? '<div style="display:grid;gap:16px;max-width:60ch;"><span class="t-micro">Erreur 404</span><h1>Page introuvable</h1><p>Cette adresse ne correspond à aucune page du terminal.</p><div><a href="/" class="c-btn c-btn--primary">Retour à la vue globale</a></div></div>'
      : `<p class="t-micro">Chargement du terminal ${safeBrand}…</p>`}
  </main>

  <footer class="c-footer">
    <div class="l-wrap" style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:14px;align-items:center;">
      <div id="footer-health" class="c-status c-status--ok"><span class="c-status__dot"></span>Vérification de la santé système…</div>
      <div>Analyses informatives — ne constituent pas un conseil en investissement. Performance passée ≠ performance future.</div>
    </div>
  </footer>

  <script type="application/json" id="app-config">${bootConfig}</script>
  <script${nonceAttr} src="/app.js" defer></script>
</body>
</html>`;
}
