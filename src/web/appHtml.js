/**
 * Shell HTML du terminal web : structure, styles et configuration injectée.
 * Le comportement vit dans `src/web/appClient.js` (servi sous /app.js) : aucun script inline,
 * ce qui permet une CSP stricte `script-src 'self' 'nonce-…'`.
 */
import { I18N_CATALOG, normalizeLocale, translate } from './i18n.js';
import { vendorAssetPath } from './vendorAssets.js';

/**
 * Base absolue (origine + chemin) de l'URL publique d'une instance, ou '' si absente/invalidée.
 * N'accepte que http(s) sans identifiants : `siteUrl` ne peut jamais injecter d'attribut arbitraire.
 */
function absoluteSiteBase(value) {
  try {
    const url = new URL(String(value));
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    if (url.username || url.password) return '';
    return (url.origin + url.pathname.replace(/\/+$/, '')).replace(/"/g, '%22');
  } catch {
    return '';
  }
}

export function renderLiveAppHtml({ brandName = 'Méridien', initialRoute = '/', nonce = '', themeDefault = 'dark', locale = 'fr-FR', translations = I18N_CATALOG, siteUrl = '' } = {}) {
  const safeBrand = String(brandName).replace(/[<>&\"]/g, '');
  const nonceAttr = nonce ? ` nonce="${String(nonce).replace(/[^A-Za-z0-9+/=]/g, '')}"` : '';
  const theme = themeDefault === 'light' ? 'light' : 'dark';
  const normalizedLocale = normalizeLocale(locale);
  const htmlLang = normalizedLocale === 'en' ? 'en' : 'fr';
  const tr = (key, vars) => translate(normalizedLocale, key, vars);
  // Canonical/og:url : émis uniquement si l'instance déclare une URL publique (SITE_URL).
  const siteBase = absoluteSiteBase(siteUrl);
  const pageUrl = siteBase ? `${siteBase}${initialRoute === '/' ? '/' : initialRoute}` : '';
  const seoTags = pageUrl ? `\n  <link rel="canonical" href="${pageUrl}">\n  <meta property="og:url" content="${pageUrl}">` : '';
  // `<` est échappé pour qu'aucune valeur ne puisse fermer la balise de configuration
  const bootConfig = JSON.stringify({ initialRoute, themeDefault: theme, locale: normalizedLocale, brandName: safeBrand, translations, chartLib: vendorAssetPath('lightweight-charts') }).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="${htmlLang}" data-theme="${theme}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${tr('app.title', { brand: safeBrand })}</title>
  <meta name="description" content="${tr('app.description')}">${seoTags}
  <meta name="color-scheme" content="dark light">
  <link rel="icon" href="/favicon.svg?v=2" type="image/svg+xml">
  <link rel="icon" href="/favicon.ico?v=2" sizes="any">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png?v=2">
  <link rel="manifest" href="/manifest.webmanifest?v=2">
  <meta name="theme-color" content="#07090B" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#F7F6F2" media="(prefers-color-scheme: light)">
  <meta property="og:image" content="/icon-512.png?v=2">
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
      --accent:#735720; --accent-soft:rgba(115,87,32,.12); --accent-line:rgba(115,87,32,.45);
      --up:#0F7A53; --down:#C2302B; --warn:#9A6008; --info:#245D94; --viz-grid:rgba(12,15,18,.08);
    }
    *, *::before, *::after { box-sizing: border-box; }
    /* L’attribut hidden l’emporte toujours, y compris sur un display en ligne (onglets, champs optionnels). */
    [hidden] { display: none !important; }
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
    .c-nav { display:grid; gap:1px; }
    .c-nav a { position:relative; padding:7px 12px; min-height:36px; display:flex; align-items:center; text-decoration:none; color:var(--text-mid); font-size:13.5px; border-radius:6px; transition:color var(--dur-1), background var(--dur-1), transform var(--dur-2) var(--ease-out-quart); }
    .c-nav a:hover { color:var(--text-hi); background:var(--line-subtle); }
    .c-nav a[aria-current="page"] { color:var(--text-hi); background:var(--accent-soft); font-weight:500; }
    .c-nav a[aria-current="page"]::before { content:""; position:absolute; left:0; top:8px; bottom:8px; width:3px; border-radius:2px; background:var(--accent); }
    .c-nav a.c-nav__sub { padding-left:26px; font-size:13px; }
    .c-nav__group { display:grid; gap:1px; margin-top:16px; }
    .c-nav__heading { margin:0; padding:0 12px 6px; font-family:var(--font-mono); font-size:10.5px; font-weight:600; letter-spacing:.12em; text-transform:uppercase; color:var(--text-low); transition:color var(--dur-2); }
    .c-nav__group.is-active .c-nav__heading { color:var(--accent); }
    .l-shell { flex:1; display:grid; grid-template-columns:var(--side-w, 236px) minmax(0,1fr); min-height:0; }
    .c-side { position:sticky; top:var(--header-h, 65px); align-self:start; height:calc(100vh - var(--header-h, 65px)); overflow-y:auto; overscroll-behavior:contain; padding:18px 12px 32px; border-right:1px solid var(--line-base); background:linear-gradient(180deg, var(--bg-void), transparent 70%); scrollbar-width:thin; scrollbar-color:var(--line-strong) transparent; }
    .l-content { min-width:0; display:flex; flex-direction:column; }
    @media (max-width:980px) {
      .l-shell { grid-template-columns:minmax(0,1fr); }
      .c-side { position:static; height:auto; overflow-x:auto; overflow-y:hidden; padding:8px clamp(16px,3.5vw,36px); border-right:0; border-bottom:1px solid var(--line-base); }
      .c-nav { display:flex; align-items:center; gap:4px; width:max-content; }
      .c-nav__group { display:flex; align-items:center; gap:2px; margin:0 0 0 8px; padding-left:10px; border-left:1px solid var(--line-base); }
      .c-nav__heading { padding:0 6px 0 0; }
      .c-nav a { white-space:nowrap; }
      .c-nav a.c-nav__sub { padding-left:12px; }
      .c-nav a[aria-current="page"]::before { left:10px; right:10px; top:auto; bottom:2px; width:auto; height:2px; }
    }

    .c-degraded-banner { background:var(--warn-soft); border-bottom:1px solid rgba(232,163,61,.4); color:var(--text-hi); padding:10px 0; font-size:13px; }
    .c-degraded-banner[hidden] { display:none; }

    main { flex:1; padding-block:32px 64px; }
    .c-grid-4 { display:grid; grid-template-columns:repeat(4, minmax(0,1fr)); gap:16px; }
    .c-grid-3 { display:grid; grid-template-columns:repeat(3, minmax(0,1fr)); gap:16px; }
    .c-grid-2 { display:grid; grid-template-columns:repeat(2, minmax(0,1fr)); gap:20px; }
    .c-asym { display:grid; grid-template-columns:minmax(0,7fr) minmax(0,5fr); gap:24px; align-items:start; }

    .c-card { min-width:0; background:var(--bg-elev-1); border:1px solid var(--line-base); border-radius:var(--r-md); padding:20px; display:grid; gap:12px; }
    .c-card__label { font-family:var(--font-mono); font-size:11px; letter-spacing:.08em; text-transform:uppercase; color:var(--text-low); display:flex; justify-content:space-between; align-items:center; gap:8px; }
    .c-card__value { font-family:var(--font-mono); font-size:clamp(1.4rem,2.4vw,2rem); font-weight:500; color:var(--text-hi); }

    .c-btn { background:var(--bg-elev-2); color:var(--text-hi); display:inline-flex; align-items:center; justify-content:center; gap:8px; min-height:44px; padding:0 18px; border-radius:var(--r-md); font-size:13.5px; font-weight:500; text-decoration:none; cursor:pointer; border:1px solid transparent; transition:all var(--dur-2) var(--ease-out-quart); }
    .c-btn--primary { background:var(--text-hi); color:var(--text-invert); }
    .c-btn--primary:hover:not(:disabled) { box-shadow:0 0 0 1px var(--accent-line), 0 10px 28px -12px var(--accent-glow); }
    .c-btn--ghost { background:transparent; color:var(--text-hi); border-color:var(--line-strong); }
    .c-btn--ghost:hover:not(:disabled) { background:var(--bg-elev-2); border-color:var(--accent-line); }
    .c-btn--sm { min-height:38px; padding:0 12px; font-size:12.5px; }
    .c-btn:disabled { opacity:.45; cursor:not-allowed; }
    .c-seg { display:inline-flex; gap:4px; padding:4px; border:1px solid var(--line-base); border-radius:8px; background:var(--bg-void); }
    .c-seg__btn { min-height:38px; padding:0 16px; border-radius:6px; border:1px solid transparent; background:transparent; color:var(--text-mid); font-size:13px; font-weight:500; cursor:pointer; transition: background var(--dur-1) var(--ease-out-quart), color var(--dur-1) var(--ease-out-quart), transform var(--dur-1) var(--ease-out-quart), box-shadow var(--dur-1); }
    .c-seg__btn:hover { color:var(--text-hi); }
    .c-seg__btn:active { transform: scale(.97); }
    .c-seg__btn:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
    .c-choice { border:0; margin:0; padding:0; min-width:0; display:grid; gap:6px; }
    .c-choice > legend { padding:0; margin-bottom:6px; font-size:13px; color:var(--text-hi); }
    .c-choice__opts { display:flex; flex-wrap:wrap; gap:6px; }
    .c-choice__opt { position:relative; display:inline-flex; }
    .c-choice__opt input { position:absolute; opacity:0; width:1px; height:1px; pointer-events:none; }
    .c-choice__opt span { display:inline-flex; align-items:center; min-height:38px; padding:0 14px; border:1px solid var(--line-strong); border-radius:999px; background:var(--bg-void); color:var(--text-mid); font-size:13px; cursor:pointer; user-select:none; transition:background var(--dur-1) var(--ease-out-quart), color var(--dur-1), border-color var(--dur-1), transform var(--dur-1) var(--ease-out-quart); }
    .c-choice__opt span:hover { color:var(--text-hi); border-color:var(--accent-line); }
    .c-choice__opt span:active { transform:scale(.97); }
    .c-choice__opt input:checked + span { background:var(--accent-soft); border-color:var(--accent-line); color:var(--text-hi); font-weight:500; }
    .c-choice__opt input:focus-visible + span { outline:2px solid var(--accent); outline-offset:2px; }
    .c-choice__opt input:disabled + span { opacity:.45; cursor:not-allowed; }
    .c-choice--compact .c-choice__opt span { min-height:32px; padding:0 10px; font-size:12px; }
    .c-meter { position:relative; height:6px; min-width:90px; border-radius:3px; background:var(--line-subtle); overflow:hidden; }
    .c-meter > span { display:block; height:100%; border-radius:3px; }
    .c-chart { display:grid; gap:10px; }
    .c-chart__bar { display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; }
    .c-chart__bar .c-seg__btn { min-height:30px; padding:0 10px; font-family:var(--font-mono); font-size:11px; }
    .c-chart__bar .c-seg__btn[aria-pressed="true"] { background:var(--accent-soft); color:var(--text-hi); border-color:var(--accent-line); }
    .c-chart__bar [data-chart-legend] { font-variant-numeric:tabular-nums; }
    .c-chart__canvas { position:relative; height:340px; }
    @media (max-width: 640px) { .c-chart__canvas { height:260px; } }
    .c-seg__btn.is-active { background:var(--text-hi); color:var(--text-invert); box-shadow: 0 1px 0 rgba(255,255,255,.08) inset; }
    .c-seg__btn.is-active:hover { color:var(--text-invert); }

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

    .c-table-tools { display:flex; flex-wrap:wrap; align-items:center; justify-content:flex-end; gap:8px; margin:0 0 6px; }
    .c-table-tools [data-export-status]:empty { display:none; }
    .c-table-wrap { position:relative; min-width:0; max-width:100%; overflow-x:auto; border:1px solid var(--line-base); border-radius:var(--r-md); background:var(--bg-elev-1); }
    .c-table a { color:var(--text-hi); text-decoration:underline; text-underline-offset:.15em; }
    /* Liens de contenu sans classe : jamais le bleu par défaut du navigateur (contraste insuffisant en thème sombre). */
    #app-main a:not([class]) { color:var(--text-hi); text-decoration:underline; text-underline-offset:.15em; }
    .c-table { width:100%; border-collapse:collapse; font-size:13.5px; }
    .c-table th, .c-table td { padding:11px 14px; text-align:left; border-bottom:1px solid var(--line-subtle); }
    .c-table thead th { background:var(--bg-elev-2); font-family:var(--font-mono); font-size:11px; text-transform:uppercase; letter-spacing:.07em; color:var(--text-low); white-space:nowrap; }
    .c-table .is-num { text-align:right; font-family:var(--font-mono); white-space:nowrap; }
    .c-table tbody tr:hover { background:rgba(255,255,255,.025); }
    /* Vue globale : tableau pleine largeur, toutes colonnes visibles sans défilement horizontal.
       La provenance du cours passe à la ligne sous le montant au lieu d'élargir la colonne. */
    .c-dashboard-table td { vertical-align:top; }
    .c-dashboard-table .c-dash-price { display:block; }
    .c-dashboard-table .c-dash-price__meta { display:block; max-width:26ch; margin-left:auto; text-align:right; line-height:1.45; white-space:normal; overflow-wrap:anywhere; }
    .c-dash-dividends { display:grid; gap:10px; grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr)); }
    @media (max-width: 860px) {
      .c-dashboard-table thead { display:none; }
      .c-dashboard-table, .c-dashboard-table tbody, .c-dashboard-table tr, .c-dashboard-table td { display:block; width:100%; }
      .c-dashboard-table tr { padding:10px 0; border-bottom:1px solid var(--line-subtle); }
      .c-dashboard-table tr:last-child { border-bottom:0; }
      .c-dashboard-table td, .c-dashboard-table td.is-num { padding:4px 14px; border:0; text-align:left; white-space:normal; }
      .c-dashboard-table td::before { content:attr(data-label); display:block; margin-bottom:2px; font-family:var(--font-mono); font-size:11px; letter-spacing:.07em; text-transform:uppercase; color:var(--text-low); }
      .c-dashboard-table .c-dash-price__meta { max-width:none; margin-left:0; text-align:left; }
    }

    .c-field { display:grid; gap:6px; }
    .c-field label { font-size:13px; color:var(--text-hi); }
    .c-field input, .c-field select, .c-field textarea { width:100%; min-height:42px; padding:9px 12px; background:var(--bg-void); border:1px solid var(--line-strong); border-radius:6px; color:var(--text-hi); font-family:var(--font-ui); }
    .c-code { margin:0; padding:16px; background:var(--bg-void); border:1px solid var(--line-base); border-radius:var(--r-md); font-family:var(--font-mono); font-size:12px; line-height:1.6; overflow-x:auto; white-space:pre-wrap; color:var(--text-mid); }

    .c-footer { background:var(--bg-void); border-top:1px solid var(--line-base); padding:28px 0; font-size:12.5px; color:var(--text-low); }
    @media (max-width: 980px) { .c-grid-4, .c-grid-3, .c-grid-2, .c-asym { grid-template-columns: minmax(0,1fr); } }
    /* Dividendes, vue mensuelle : grille sur grand écran, agenda (jours avec événements) sur petit écran. */
    .c-month-agenda { display: none !important; }
    @media (max-width: 980px) { .c-month-grid { display: none !important; } .c-month-agenda { display: grid !important; } }
    @media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition-duration:0.01ms !important; animation-duration:0.01ms !important; } }
    /* Préférences d’interface (page Paramètres) */
    html { zoom: var(--font-scale, 1); }
    [data-motion-pref="reduced"] *, [data-motion-pref="reduced"] *::before, [data-motion-pref="reduced"] *::after { transition-duration:0.01ms !important; animation-duration:0.01ms !important; animation-iteration-count:1 !important; scroll-behavior:auto !important; }
    [data-density="compact"] .c-card { padding:14px; gap:8px; }
    [data-density="compact"] .c-table th, [data-density="compact"] .c-table td { padding:7px 10px; }
    [data-density="compact"] main { padding-block:20px 48px; }
    [data-density="compact"] .c-nav a { min-height:32px; padding-block:5px; }
    [data-density="spacious"] .c-card { padding:28px; gap:16px; }
    [data-density="spacious"] .c-table th, [data-density="spacious"] .c-table td { padding:15px 18px; }
    [data-density="spacious"] main { padding-block:44px 80px; }
    [data-font="system"] { --font-ui: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; --font-display: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
    [data-font="readable"] { --font-ui: "Atkinson Hyperlegible", Verdana, "DejaVu Sans", sans-serif; --font-display: "Atkinson Hyperlegible", Verdana, "DejaVu Sans", sans-serif; }
    [data-font="readable"] body { letter-spacing:.01em; line-height:1.65; }
    [data-width="full"] .l-wrap { max-width:none; }
    .c-swatch { width:38px; height:38px; border-radius:999px; border:2px solid var(--line-strong); cursor:pointer; padding:0; transition:transform var(--dur-1) var(--ease-out-quart), border-color var(--dur-1); }
    .c-swatch:hover { transform:scale(1.08); }
    .c-swatch[aria-checked="true"] { border-color:var(--text-hi); box-shadow:0 0 0 3px var(--bg-base), 0 0 0 5px var(--text-hi); }
    .c-swatch:focus-visible { outline:2px solid var(--accent); outline-offset:4px; }
    .c-swatches { display:flex; flex-wrap:wrap; gap:12px; align-items:center; }
    .c-color-input { width:46px; height:38px; padding:2px; border:1px solid var(--line-strong); border-radius:var(--r-sm); background:var(--bg-void); cursor:pointer; }
    .c-settings-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(min(100%, 380px), 1fr)); gap:16px; align-items:start; }
    .c-preview { display:flex; flex-wrap:wrap; gap:10px; align-items:center; padding:14px; border:1px dashed var(--line-strong); border-radius:var(--r-md); }
    .c-settings-nav { display:flex; flex-wrap:wrap; gap:6px; }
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

    /* --- Logo, éléments 3D & animations (connexion) --- */
    .c-brand { perspective: 600px; }
    .c-brand__logo { width:34px; height:34px; flex:none; filter: drop-shadow(0 4px 10px rgba(47,211,127,.28)); transition: transform var(--dur-2) var(--ease-out-quart), filter var(--dur-2); }
    .c-brand:hover .c-brand__logo, .c-brand:focus-visible .c-brand__logo { transform: rotateY(22deg) rotateX(8deg) scale(1.08); filter: drop-shadow(0 8px 18px rgba(47,211,127,.45)); }
    .c-card { transform-style: preserve-3d; transition: transform var(--dur-2) var(--ease-out-quart), box-shadow var(--dur-2) var(--ease-out-quart), border-color var(--dur-2); }
    .c-card:hover { transform: translateY(-3px) rotateX(1.5deg) rotateY(-1.5deg); border-color: var(--accent-line); box-shadow: 0 18px 40px -18px rgba(0,0,0,.55), 0 0 0 1px var(--accent-line); }
    .c-btn { transform: translateZ(0); }
    .c-btn--primary:hover:not(:disabled) { transform: translateY(-1px); }
    .c-btn:active:not(:disabled) { transform: translateY(0) scale(.98); }
    @keyframes m-fade-up { from { opacity:0; transform: translateY(14px); } to { opacity:1; transform:none; } }
    #app-main > div > * { animation: m-fade-up .5s var(--ease-out-quart) both; }
    #app-main > div > *:nth-child(2) { animation-delay: 60ms; }
    #app-main > div > *:nth-child(3) { animation-delay: 120ms; }
    #app-main > div > *:nth-child(4) { animation-delay: 180ms; }
    #app-main > div > *:nth-child(5) { animation-delay: 240ms; }
    #app-main > div > *:nth-child(6) { animation-delay: 300ms; }
    #app-main > div > *:nth-child(7) { animation-delay: 360ms; }
    #app-main > div > *:nth-child(8) { animation-delay: 420ms; }
    .c-login { display:grid; place-items:center; padding-block: clamp(24px, 6vh, 64px); perspective: 1000px; }
    .c-login__card { width:100%; max-width:440px; text-align:center; gap:16px; padding:32px 28px; position:relative; overflow:hidden; }
    .c-login__card::before { content:""; position:absolute; inset:0; background: radial-gradient(ellipse 70% 40% at 20% 0%, rgba(47,211,127,.16), transparent 70%), radial-gradient(ellipse 70% 40% at 85% 100%, rgba(240,85,79,.14), transparent 70%); pointer-events:none; }
    .c-login__logo { width:84px; height:84px; margin-inline:auto; animation: m-float 5s ease-in-out infinite; filter: drop-shadow(0 10px 24px rgba(47,211,127,.3)) drop-shadow(0 4px 14px rgba(240,85,79,.22)); }
    .c-login__logo svg { width:100%; height:100%; display:block; }
    @keyframes m-float { 0%,100% { transform: translateY(0) rotateY(0deg); } 50% { transform: translateY(-6px) rotateY(14deg); } }
    .c-login__title { font-size:1.6rem; }
    .c-login__form { display:grid; gap:14px; text-align:left; }
    .c-login__form .c-field input { transition: border-color var(--dur-2), box-shadow var(--dur-2), transform var(--dur-2); }
    .c-login__form .c-field input:focus { border-color: var(--accent-line); box-shadow: 0 0 0 3px var(--accent-soft); transform: translateY(-1px); }
    .c-btn__spinner { width:16px; height:16px; border-radius:50%; border:2px solid currentColor; border-top-color: transparent; animation: m-spin .7s linear infinite; display:none; }
    .c-btn.is-loading .c-btn__spinner { display:inline-block; }
    .c-btn.is-loading { opacity:.85; pointer-events:none; }
    @keyframes m-spin { to { transform: rotate(360deg); } }
    .c-login__card.is-connecting { animation: m-pulse-glow 1.2s ease-in-out infinite; }
    @keyframes m-pulse-glow { 0%,100% { box-shadow: 0 0 0 1px var(--accent-line); } 50% { box-shadow: 0 0 0 1px var(--accent-line), 0 0 32px -6px var(--accent-glow); } }
    .c-login__card.is-error { animation: m-shake .45s ease; border-color: rgba(240,85,79,.55); }
    @keyframes m-shake { 0%,100% { transform: translateX(0); } 20% { transform: translateX(-8px); } 40% { transform: translateX(8px); } 60% { transform: translateX(-5px); } 80% { transform: translateX(5px); } }
    .c-login__success { display:grid; place-items:center; gap:10px; }
    .c-login__check { width:64px; height:64px; }
    .c-login__check circle { stroke-dasharray: 160; stroke-dashoffset: 160; animation: m-draw .6s ease forwards; }
    .c-login__check path { stroke-dasharray: 48; stroke-dashoffset: 48; animation: m-draw .4s .5s ease forwards; }
    @keyframes m-draw { to { stroke-dashoffset: 0; } }

    /* --- Écran de démarrage (splash) — s'efface dès que le terminal est prêt --- */
    #app-splash.c-splash {
      position: fixed;
      inset: 0;
      z-index: 700;
      display: grid;
      place-items: center;
      background: var(--bg-base);
      color: var(--text-hi);
      transition: opacity var(--dur-3) var(--ease-out-quart);
      isolation: isolate;
    }
    #app-splash[hidden] { display:none; }
    .c-reg-list { list-style: none; margin: 10px 0 12px; padding: 0; display: grid; gap: 0; }
    .c-reg-list li { display: grid; gap: 3px; padding: 10px 0; border-top: 1px solid var(--line-subtle); min-width: 0; }
    .c-reg-list li:first-child { border-top: 0; }
    .c-reg-list time { white-space: nowrap; }
    .c-reg-list a { color: var(--accent); overflow-wrap: anywhere; }
    .c-reg-list a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .u-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; border: 0; }
    #app-splash.c-splash.is-hidden {
      opacity: 0;
      pointer-events: none;
    }
    .c-splash__inner { display: grid; align-items: center; gap: 14px; text-align: center; }
    .c-splash__mark { width: 48px; height: 48px; flex: none; filter: drop-shadow(0 8px 20px rgba(47,211,127,.35)); animation: m-splash-float 3s ease-in-out infinite; }
    .c-splash__brand { font-family: var(--font-display); font-weight: 600; font-size: clamp(1.25rem, 2.5vw, 1.75rem); letter-spacing: -0.02em; }
    .c-splash__msg { font-family: var(--font-mono); font-size: 12px; letter-spacing: .12em; text-transform: uppercase; color: var(--text-mid); }
    .c-splash__bar { width: clamp(140px, 25vw, 260px); height: 2px; background: var(--line-base); border-radius: 2px; overflow: hidden; position: relative; }
    .c-splash__bar::after { content: ""; position: absolute; inset: 0; transform: translateX(-100%); background: linear-gradient(90deg, transparent, var(--accent), transparent); animation: m-splash-bar 1.6s ease-in-out infinite; }
    @keyframes m-splash-float { 0%, 100% { transform: translateY(0) rotateY(0deg); } 50% { transform: translateY(-8px) rotateY(8deg); } }
    @keyframes m-splash-bar { to { transform: translateX(220%); } }

    /* --- Scène 3D : globe méridien (CSS 3D pur, zéro image) --- */
    .c-hero3d { position:relative; display:grid; grid-template-columns: minmax(170px, 270px) 1fr; align-items:center; gap:24px; padding:20px; overflow:hidden;
      background:
        radial-gradient(ellipse 60% 120% at 12% 50%, rgba(47,211,127,.10), transparent 62%),
        radial-gradient(ellipse 45% 90% at 34% 88%, rgba(240,85,79,.07), transparent 70%),
        var(--bg-elev-1);
      border:1px solid var(--line-base);
      border-radius:var(--r-lg);
      box-shadow: 0 20px 50px -20px rgba(0,0,0,.35); }
    .c-hero3d__scene { perspective: 900px; display:grid; place-items:center; min-height:210px; }
    .c-hero3d__globe { position:relative; width:160px; height:160px; transform-style:preserve-3d; animation: m-globe-spin 26s linear infinite; }
    .c-hero3d__ring { position:absolute; inset:0; border-radius:50%; border:1px solid rgba(47,211,127,.34); opacity:.85; }
    .c-hero3d__ring--y-0 { transform: rotateY(0deg); }
    .c-hero3d__ring--y-45 { transform: rotateY(45deg); border-color: rgba(200,169,106,.4); }
    .c-hero3d__ring--y-90 { transform: rotateY(90deg); border-color: rgba(200,169,106,.5); }
    .c-hero3d__ring--y-135 { transform: rotateY(135deg); border-color: rgba(47,211,127,.34); }
    .c-hero3d__ring--x { transform: rotateX(72deg); border-color: rgba(240,85,79,.5); box-shadow: 0 0 18px -6px rgba(240,85,79,.22); }
    .c-hero3d__meridian { position:absolute; inset:0; border-radius:50%; border:1px solid rgba(200,169,106,.22); opacity:.7; }
    .c-hero3d__meridian--a { transform: rotateX(60deg) rotateZ(18deg); }
    .c-hero3d__meridian--b { transform: rotateX(50deg) rotateZ(-22deg); border-color: rgba(47,211,127,.18); }
    .c-hero3d__core { position:absolute; inset:46px; border-radius:50%; background: radial-gradient(circle at 35% 30%, rgba(47,211,127,.25), transparent 68%); border:1px solid rgba(47,211,127,.45);
      box-shadow: inset 0 0 26px -8px rgba(47,211,127,.35), 0 0 34px -12px rgba(47,211,127,.3); animation: m-core-pulse 4s var(--ease-out-quart) infinite; }
    .c-hero3d__orbit { position:absolute; inset:-14px; border-radius:50%; transform: rotateX(78deg) rotateZ(0deg); animation: m-orbit 10s linear infinite; }
    .c-hero3d__orbit i { position:absolute; top:-4px; left:50%; width:9px; height:9px; margin-left:-4px; border-radius:50%; background:#F0554F; box-shadow: 0 0 14px 2px rgba(240,85,79,.45); }
    @keyframes m-globe-spin { from { transform: rotateX(-12deg) rotateY(0deg); } to { transform: rotateX(-12deg) rotateY(360deg); } }
    @keyframes m-orbit { from { transform: rotateX(78deg) rotateZ(0deg); } to { transform: rotateX(78deg) rotateZ(360deg); } }
    @keyframes m-core-pulse { 0%,100% { transform: scale(1); opacity:.85; } 50% { transform: scale(1.1); opacity:1; } }
    .c-hero3d__title { font-size: clamp(1.1rem, 2.2vw, 1.5rem); margin:6px 0 8px; letter-spacing:-0.02em; }
    @media (max-width: 640px) { .c-hero3d { grid-template-columns: 1fr; text-align:left; } .c-hero3d__scene { min-height:170px; } }
    .c-hero3d__body { display:grid; gap:6px; }

    @media (prefers-reduced-motion: reduce) {
      .c-login__logo, .c-hero3d__globe, .c-hero3d__core, .c-hero3d__orbit,
      #app-main > div > *, .c-btn__spinner, .c-login__check circle, .c-login__check path { animation: none !important; }
      .c-login__check circle { stroke-dashoffset: 0; }
      .c-login__check path { stroke-dashoffset: 0; }
      .c-card:hover, .c-brand:hover .c-brand__logo, .c-brand:focus-visible .c-brand__logo { transform: none; }
      .c-login__card.is-connecting, .c-login__card.is-error { animation: none !important; }
      #app-splash.c-splash { transition-duration: 0.01ms !important; }
      .c-splash__mark, .c-splash__bar::after { animation: none !important; }
    }
  </style>
</head>
<body>
  <a href="#app-main" class="u-skip">Aller au contenu principal</a>

  <header class="c-header">
    <div class="l-wrap c-header__inner">
      <a href="/" class="c-brand" data-link>
        <svg class="c-brand__logo" viewBox="0 0 512 512" role="img" aria-label="Logo ${safeBrand}"><defs><radialGradient id="brand-up" cx="0.26" cy="0.24" r="0.6"><stop offset="0" stop-color="#2FD37F" stop-opacity="0.2"/><stop offset="1" stop-color="#2FD37F" stop-opacity="0"/></radialGradient><radialGradient id="brand-down" cx="0.76" cy="0.82" r="0.6"><stop offset="0" stop-color="#F0554F" stop-opacity="0.18"/><stop offset="1" stop-color="#F0554F" stop-opacity="0"/></radialGradient></defs><rect width="512" height="512" rx="112" fill="#07090B"/><rect width="512" height="512" rx="112" fill="url(#brand-up)"/><rect width="512" height="512" rx="112" fill="url(#brand-down)"/><circle cx="256" cy="256" r="152" fill="none" stroke="#969EA6" stroke-opacity="0.36" stroke-width="5"/><path d="M164 348 L208 194" fill="none" stroke="#2FD37F" stroke-width="40" stroke-linecap="round"/><path d="M208 194 L256 296" fill="none" stroke="#F0554F" stroke-width="40" stroke-linecap="round"/><path d="M256 296 L304 194" fill="none" stroke="#2FD37F" stroke-width="40" stroke-linecap="round"/><path d="M304 194 L348 348" fill="none" stroke="#F0554F" stroke-width="40" stroke-linecap="round"/><rect x="1" y="1" width="510" height="510" rx="112" fill="none" stroke="#969EA6" stroke-opacity="0.22" stroke-width="2"/></svg>
        <span>${safeBrand}</span>
      </a>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <span class="c-chip c-chip--fait" id="session-badge">${tr('common.loading')}</span>
        <a href="/meridien.html" class="c-btn c-btn--ghost c-btn--sm" title="Ouvrir la landing autonome" data-i18n="nav.landing">${tr('nav.landing')}</a>
        <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="app-theme-btn" aria-label="${tr('common.themeTitle')}" title="${tr('common.themeTitle')}"></button>
      </div>
    </div>
  </header>

  <div class="c-degraded-banner" id="degraded-banner" role="alert" hidden>
    <div class="l-wrap" id="degraded-banner-text"></div>
  </div>

  <div class="l-shell">
    <aside class="c-side" id="app-side">
      <nav class="c-nav" aria-label="${tr('common.mainNav')}" id="main-nav">
        <a href="/" data-link data-i18n="nav.dashboard">${tr('nav.dashboard')}</a>
        <section class="c-nav__group" id="nav-menu-analyses" aria-labelledby="nav-h-analyses">
          <h2 class="c-nav__heading" id="nav-h-analyses" data-i18n="nav.analyses">${tr('nav.analyses')}</h2>
          <a href="/analyses" data-link data-i18n="nav.companies">${tr('nav.companies')}</a>
          <a href="/previsions" data-link data-i18n="nav.forecasts">${tr('nav.forecasts')}</a>
          <a href="/registre" data-link data-i18n="nav.trackRecord" class="c-nav__sub">${tr('nav.trackRecord')}</a>
          <a href="/recommandations" data-link data-i18n="nav.recommendations">${tr('nav.recommendations')}</a>
          <a href="/strategies" data-link data-i18n="nav.strategies">${tr('nav.strategies')}</a>
          <a href="/discord" data-link data-i18n="nav.discordSub" class="c-nav__sub">${tr('nav.discordSub')}</a>
          <a href="/assistant" data-link data-i18n="nav.assistantSub" class="c-nav__sub">${tr('nav.assistantSub')}</a>
          <a href="/calendrier" data-link data-i18n="nav.calendar">${tr('nav.calendar')}</a>
        </section>
        <section class="c-nav__group" id="nav-menu-signaux" aria-labelledby="nav-h-signaux">
          <h2 class="c-nav__heading" id="nav-h-signaux" data-i18n="nav.signals">${tr('nav.signals')}</h2>
          <a href="/insider" data-link data-i18n="nav.insider">${tr('nav.insider')}</a>
          <a href="/politique" data-link data-i18n="nav.political">${tr('nav.political')}</a>
          <a href="/movers" data-link data-i18n="nav.movers">${tr('nav.movers')}</a>
          <a href="/dividendes" data-link data-i18n="nav.dividends">${tr('nav.dividends')}</a>
          <a href="/alertes" data-link data-i18n="nav.alerts" id="nav-alerts-link">${tr('nav.alerts')}</a>
          <a href="/cross-ref" data-link data-i18n="nav.crossref">${tr('nav.crossref')}</a>
        </section>
        <section class="c-nav__group" id="nav-menu-recherche" aria-labelledby="nav-h-recherche">
          <h2 class="c-nav__heading" id="nav-h-recherche" data-i18n="nav.research">${tr('nav.research')}</h2>
          <a href="/recherche" data-link data-i18n="nav.researchLab">${tr('nav.researchLab')}</a>
          <a href="/rapports" data-link data-i18n="nav.reports">${tr('nav.reports')}</a>
          <a href="/journal" data-link data-i18n="nav.journal">${tr('nav.journal')}</a>
          <a href="/methode" data-link data-i18n="nav.method">${tr('nav.method')}</a>
        </section>
        <section class="c-nav__group" id="nav-menu-admin" aria-labelledby="nav-h-admin">
          <h2 class="c-nav__heading" id="nav-h-admin" data-i18n="nav.admin">${tr('nav.admin')}</h2>
          <a href="/admin" data-link data-i18n="nav.adminConsole">${tr('nav.adminConsole')}</a>
          <a href="/operations" data-link data-i18n="nav.operations">${tr('nav.operations')}</a>
          <a href="/donnees" data-link data-i18n="nav.data">${tr('nav.data')}</a>
          <a href="/acces" data-link data-i18n="nav.access">${tr('nav.access')}</a>
          <a href="/status" data-link data-i18n="nav.status">${tr('nav.status')}</a>
          <a href="/settings" data-link data-i18n="nav.settings">${tr('nav.settings')}</a>
          <a href="/styleguide" data-link data-i18n="nav.styleguide">${tr('nav.styleguide')}</a>
        </section>
      </nav>
    </aside>
    <div class="l-content">
  <main id="app-main" class="l-wrap l-main" tabindex="-1">
    ${initialRoute === '/404'
      ? `<div style="display:grid;gap:16px;max-width:60ch;"><span class="t-micro">${tr('notfound.kicker')}</span><h1>${tr('notfound.title')}</h1><p>${tr('notfound.body')}</p><div><a href="/" class="c-btn c-btn--primary">${tr('notfound.back')}</a></div></div>`
      : `<p class="t-micro">${tr('common.loadingTerminal')}</p>`}
  </main>

  <div id="app-splash" class="c-splash" role="status" aria-label="${tr('app.splashAria', { brand: safeBrand })}" aria-live="polite">
    <div class="c-splash__inner">
      <svg class="c-splash__mark" viewBox="0 0 512 512" aria-hidden="true" focusable="false"><defs><radialGradient id="splash-up" cx="0.26" cy="0.24" r="0.6"><stop offset="0" stop-color="#2FD37F" stop-opacity="0.2"/><stop offset="1" stop-color="#2FD37F" stop-opacity="0"/></radialGradient><radialGradient id="splash-down" cx="0.76" cy="0.82" r="0.6"><stop offset="0" stop-color="#F0554F" stop-opacity="0.18"/><stop offset="1" stop-color="#F0554F" stop-opacity="0"/></radialGradient></defs><rect width="512" height="512" rx="112" fill="#07090B"/><rect width="512" height="512" rx="112" fill="url(#splash-up)"/><rect width="512" height="512" rx="112" fill="url(#splash-down)"/><circle cx="256" cy="256" r="152" fill="none" stroke="#969EA6" stroke-opacity="0.36" stroke-width="5"/><path d="M164 348 L208 194" fill="none" stroke="#2FD37F" stroke-width="40" stroke-linecap="round"/><path d="M208 194 L256 296" fill="none" stroke="#F0554F" stroke-width="40" stroke-linecap="round"/><path d="M256 296 L304 194" fill="none" stroke="#2FD37F" stroke-width="40" stroke-linecap="round"/><path d="M304 194 L348 348" fill="none" stroke="#F0554F" stroke-width="40" stroke-linecap="round"/><rect x="1" y="1" width="510" height="510" rx="112" fill="none" stroke="#969EA6" stroke-opacity="0.22" stroke-width="2"/></svg>
      <div class="c-splash__text">
        <div class="c-splash__brand">${safeBrand}</div>
        <div class="c-splash__msg">${tr('common.loadingTerminal')}</div>
      </div>
      <div class="c-splash__bar"></div>
    </div>
  </div>

  <footer class="c-footer">
    <div class="l-wrap" style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:14px;align-items:center;">
      <div id="footer-health" class="c-status c-status--ok"><span class="c-status__dot"></span>${tr('common.healthChecking')}</div>
    </div>
  </footer>
    </div>
  </div>

  <script type="application/json" id="app-config">${bootConfig}</script>
  <script${nonceAttr} src="/app.js" defer></script>
</body>
</html>`;
}
