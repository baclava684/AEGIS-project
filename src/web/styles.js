/**
 * Système de design AEGIS : jetons et composants du terminal (ADR-021, docs/design/AEGIS-BRAND.md).
 *
 * Règles : surfaces planes séparées par des filets, une seule couleur d'accent, aucune ombre portée hors
 * éléments flottants, aucun dégradé, aucun halo. Les chiffres sont en chasse fixe et alignés à droite.
 * Les paires texte/fond sont vérifiées par `npm run check:contracts`, qui lit THEME_TOKENS ci-dessous.
 */
export const THEME_TOKENS = Object.freeze({
  dark: {
    'bg-void': '#050706', 'bg-base': '#090C0B', 'bg-elev-1': '#0E1211', 'bg-elev-2': '#151A18', 'bg-elev-3': '#1F2623',
    'text-hi': '#E8EAE6', 'text-mid': '#A6ADA8', 'text-low': '#7F8883', 'text-invert': '#090C0B',
    // Accent d'interaction neutre : le vert et le rouge restent réservés au sens financier.
    accent: '#C6CFC9', up: '#35B881', down: '#E8675F', warn: '#D3A24A', info: '#8FA9C9',
    'brand-body': '#E8EAE6', 'brand-keel': '#2FAE78',
    // Séries d'un graphique, dans cet ordre fixe. Ni vert ni rouge : une série n'est pas un gain ou une perte.
    'cat-1': '#5A8FC7', 'cat-2': '#C48A2E', 'cat-3': '#9A7FD0', 'cat-4': '#1FA09A',
  },
  light: {
    'bg-void': '#E6E9E5', 'bg-base': '#F2F4F1', 'bg-elev-1': '#FFFFFF', 'bg-elev-2': '#EBEEEA', 'bg-elev-3': '#DBE0DB',
    'text-hi': '#101512', 'text-mid': '#3D4641', 'text-low': '#555E58', 'text-invert': '#FFFFFF',
    accent: '#2B3A33', up: '#0C6A45', down: '#AB2E27', warn: '#7A5005', info: '#3A5A80',
    'brand-body': '#101512', 'brand-keel': '#0F7A50',
    'cat-1': '#2F6FA8', 'cat-2': '#A66A00', 'cat-3': '#7650B0', 'cat-4': '#00807A',
  },
});

/** Printed colours win over those a person chose for the screen, set on the page itself. */
const important = (rules) => rules.replaceAll(';', ' !important;');
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',');
const declare = (tokens) => Object.entries(tokens).map(([k, v]) => `--${k}:${v};`).join(' ');
/** Fonds translucides et filets dérivés des couleurs pleines : jamais saisis à la main. */
const derived = (t, line) => [
  ...['up', 'down', 'warn', 'info', 'accent'].flatMap((k) => [`--${k}-soft:rgba(${rgb(t[k])},.13);`, `--${k}-line:rgba(${rgb(t[k])},.42);`]),
  `--accent-glow:rgba(${rgb(t.accent)},.18);`, `--viz-band:rgba(${rgb(t.accent)},.14);`,
  `--line-subtle:rgba(${line},.10);`, `--line-base:rgba(${line},.17);`, `--line-strong:rgba(${line},.34);`, `--viz-grid:rgba(${line},.12);`,
].join(' ');

const font = (family, file, weight) => `@font-face { font-family:"${family}"; font-weight:${weight}; font-style:normal; font-display:swap; src:url("/vendor/fonts/${file}.woff2") format("woff2"); }`;
const FONT_FACES = [
  font('IBM Plex Sans', 'ibm-plex-sans-latin-400-normal', 400),
  font('IBM Plex Sans', 'ibm-plex-sans-latin-500-normal', 500),
  font('IBM Plex Sans', 'ibm-plex-sans-latin-600-normal', 600),
  font('IBM Plex Sans Condensed', 'ibm-plex-sans-condensed-latin-600-normal', 600),
  font('IBM Plex Mono', 'ibm-plex-mono-latin-400-normal', 400),
  font('IBM Plex Mono', 'ibm-plex-mono-latin-500-normal', 500),
].join('\n    ');

const RULES = `
    ${FONT_FACES}
    :root {
      --font-display: "IBM Plex Sans Condensed", "Arial Narrow", system-ui, sans-serif;
      --font-ui: "IBM Plex Sans", "Segoe UI", system-ui, sans-serif;
      --font-mono: "IBM Plex Mono", ui-monospace, "Cascadia Mono", Menlo, monospace;
      ${declare(THEME_TOKENS.dark)}
      ${derived(THEME_TOKENS.dark, '196,212,203')}
      --s-1:4px; --s-2:8px; --s-3:12px; --s-4:16px; --s-5:24px; --s-6:32px; --s-7:48px;
      --r-sm:2px; --r-md:2px; --r-lg:3px;
      --dur-1:110ms; --dur-2:180ms; --dur-3:240ms;
      --header-h:48px; --status-h:28px;
      --ease-out-quart: cubic-bezier(.25,1,.5,1);
      --shadow-float: 0 12px 32px -12px rgba(0,0,0,.6);
    }
    [data-theme="light"] {
      ${declare(THEME_TOKENS.light)}
      ${derived(THEME_TOKENS.light, '24,44,34')}
      --shadow-float: 0 12px 32px -14px rgba(13,27,42,.35);
    }
    *, *::before, *::after { box-sizing: border-box; }
    /* L’attribut hidden l’emporte toujours, y compris sur un display en ligne (onglets, champs optionnels). */
    [hidden] { display: none !important; }
    /* What is reached with the keyboard, or by a link inside a page, stops between the two bars and not under one of them. */
    html { scroll-padding-block:calc(var(--header-h) + 12px) calc(var(--status-h) + 12px); }
    html { color-scheme:dark; scrollbar-color:var(--bg-elev-3) var(--bg-void); } html[data-theme="light"] { color-scheme:light; }
    html, body { margin:0; padding:0; background:var(--bg-base); color:var(--text-hi); font-family:var(--font-ui); font-size:14px; line-height:1.5; }
    body { min-height:100vh; display:flex; flex-direction:column; -webkit-font-smoothing:antialiased; }
    :focus-visible { outline:2px solid var(--accent); outline-offset:2px; border-radius:var(--r-sm); }
    .u-skip { position:fixed; top:-80px; left:16px; z-index:900; background:var(--text-hi); color:var(--text-invert); padding:10px 16px; border-radius:var(--r-md); text-decoration:none; }
    .u-skip:focus { top:16px; }
    .u-sr-only { position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip:rect(0 0 0 0); clip-path:inset(50%); white-space:nowrap; border:0; }
    h1,h2,h3,h4 { font-family:var(--font-ui); margin:0; font-weight:600; text-wrap:balance; }
    h1 { font-size:1.6rem; line-height:1.2; letter-spacing:-.005em; }
    h2 { font-size:1.08rem; line-height:1.3; }
    h3 { font-size:.96rem; line-height:1.35; }
    p { margin:0; color:var(--text-mid); max-width:78ch; }
    .t-mono { font-family:var(--font-mono); } .t-num { font-family:var(--font-ui); } .t-mono, .t-num { font-variant-numeric:tabular-nums; }
    .t-micro { font-size:12px; line-height:1.45; color:var(--text-low); }
    .t-up { color:var(--up); } .t-down { color:var(--down); } .t-warn { color:var(--warn); } .t-accent { color:var(--accent); } .t-low { color:var(--text-low); }
    .l-wrap { width:100%; max-width:2256px; padding-inline:clamp(14px,2.2vw,28px); }
    .l-stack { display:grid; gap:var(--s-4); min-width:0; }

    /* --- Coque : en-tête, navigation, barre d’état. Trois plans séparés par des filets, aucun relief. --- */
    .c-header { position:sticky; top:0; z-index:200; background:var(--bg-void); border-bottom:1px solid var(--line-base); }
    .c-header > .l-wrap { max-width:none; padding-inline:14px 16px; }
    .c-header__inner { height:var(--header-h); display:flex; align-items:center; gap:14px; }
    .c-header__tools { margin-left:auto; display:flex; gap:14px; align-items:center; min-width:0; }
    .c-brand { display:inline-flex; align-items:center; gap:10px; flex:none; width:calc(var(--side-w, 232px) - 14px); min-height:40px; text-decoration:none; color:var(--text-hi); font-weight:500; font-size:15px; letter-spacing:.2em; }
    .c-brand__logo { width:24px; height:24px; flex:none; }
    .c-crumb { display:flex; min-width:0; font-size:13px; color:var(--text-low); white-space:nowrap; overflow:hidden; }
    .c-crumb span { overflow:hidden; text-overflow:ellipsis; }
    .c-crumb span + span::before { content:"/"; margin:0 9px; color:var(--line-strong); }
    .c-crumb span:last-child { color:var(--text-hi); }
    .c-find { display:inline-flex; align-items:center; justify-content:space-between; gap:18px; min-width:190px; height:30px; padding:0 6px 0 11px; background:var(--bg-elev-1); border:1px solid var(--line-base); border-radius:var(--r-md); color:var(--text-low); font:inherit; font-size:13px; cursor:pointer; transition:border-color var(--dur-1), color var(--dur-1); }
    .c-find:hover { color:var(--text-hi); border-color:var(--line-strong); }
    .c-find kbd { font-family:var(--font-ui); font-size:11px; padding:1px 5px; border:1px solid var(--line-base); border-radius:2px; color:var(--text-low); }
    .c-mode { display:inline-flex; align-items:center; font-size:12px; white-space:nowrap; }
    .c-session { display:inline-flex; align-items:center; gap:7px; min-height:30px; max-width:220px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:12.5px; color:var(--text-mid); text-decoration:none; }
    .c-session::before { content:""; width:6px; height:6px; flex:none; border:1px solid var(--text-low); border-radius:50%; }
    .c-session.is-on::before { background:var(--up); border-color:var(--up); }
    .c-session:hover { color:var(--text-hi); }
    .c-burger { display:none; width:40px; height:40px; margin-left:-8px; padding:12px 10px; border:0; background:none; cursor:pointer; align-content:space-between; }
    .c-burger i { display:block; height:1.5px; background:var(--text-hi); }

    .l-shell { flex:1; display:grid; grid-template-columns:var(--side-w, 232px) minmax(0,1fr); min-height:0; }
    .c-side { position:sticky; top:calc(var(--header-h) + 1px); align-self:start; height:calc(100vh - var(--header-h) - var(--status-h) - 1px); overflow-y:auto; overscroll-behavior:contain; padding:12px 0 20px; border-right:1px solid var(--line-base); background:var(--bg-void); scrollbar-width:thin; scrollbar-color:var(--line-strong) transparent; }
    .c-nav { display:grid; }
    .c-nav__toggle { position:relative; width:100%; min-height:38px; padding:0 14px 0 16px; display:flex; align-items:center; gap:12px; border:0; background:none; color:var(--text-mid); font-family:var(--font-ui); font-size:13.5px; font-weight:500; text-align:left; cursor:pointer; transition:color var(--dur-1), background var(--dur-1); }
    .c-nav__toggle::after { content:""; margin-left:auto; width:5px; height:5px; flex:none; border-right:1.25px solid currentColor; border-bottom:1.25px solid currentColor; transform:rotate(-45deg); opacity:.55; transition:transform var(--dur-2) var(--ease-out-quart); }
    .c-nav__toggle:hover { color:var(--text-hi); background:var(--bg-elev-1); }
    .c-nav__toggle:focus-visible, .c-nav a:focus-visible { outline-offset:-2px; }
    .c-nav__icon { width:18px; height:18px; flex:none; fill:none; stroke:currentColor; stroke-width:1.35; stroke-linejoin:miter; }
    .c-nav__group.is-open > .c-nav__toggle::after { transform:rotate(45deg); }
    .c-nav__group.is-open > .c-nav__toggle, .c-nav__group.is-active > .c-nav__toggle { color:var(--text-hi); }
    .c-nav__group.is-active > .c-nav__toggle .c-nav__icon { color:var(--brand-keel); }
    /* Dépliage : la hauteur suit le contenu, un groupe replié sort de l’ordre de tabulation. */
    .c-nav__items { display:grid; grid-template-rows:0fr; visibility:hidden; transition:grid-template-rows var(--dur-3) var(--ease-out-quart), visibility 0s var(--dur-3); }
    .c-nav__items > div { min-height:0; overflow:hidden; position:relative; }
    .c-nav__group.is-open > .c-nav__items { grid-template-rows:1fr; visibility:inherit; /* hidden with the folded menu of a phone: its links were reached off the screen */ transition:grid-template-rows var(--dur-3) var(--ease-out-quart), visibility 0s; }
    .c-nav__items > div::before { content:""; position:absolute; left:24.5px; top:2px; bottom:10px; width:1px; background:var(--line-base); }
    .c-nav a { position:relative; min-height:30px; padding:0 14px 0 46px; display:flex; align-items:center; text-decoration:none; color:var(--text-mid); font-size:13px; transition:color var(--dur-1), background var(--dur-1); }
    .c-nav a:last-child { margin-bottom:8px; }
    .c-nav a:hover { color:var(--text-hi); background:var(--bg-elev-1); }
    .c-nav a[aria-current="page"] { color:var(--text-hi); background:var(--bg-elev-2); }
    .c-nav a[aria-current="page"]::before { content:""; position:absolute; z-index:1; left:24px; top:7px; bottom:7px; width:2px; background:var(--brand-keel); }
    .l-content { min-width:0; display:flex; flex-direction:column; }
    @media (max-width:1240px) { .c-find { min-width:0; } .c-find > span { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; } .c-find { padding:0 6px; } }
    /* Sans clavier, le raccourci ne dit rien : le bouton montre son nom. */
    @media (max-width:640px), (hover:none) and (pointer:coarse) {
      .c-find { padding:0 11px; } .c-find kbd { display:none; }
      .c-find > span { position:static; width:auto; height:auto; overflow:visible; clip-path:none; }
    }
    @media (max-width:980px) {
      .l-shell { grid-template-columns:minmax(0,1fr); }
      .c-burger { display:grid; } .c-brand { width:auto; }
      .c-side { position:fixed; z-index:190; left:0; top:calc(var(--header-h) + 1px); width:min(300px,86vw); transform:translateX(-101%); visibility:hidden; transition:transform var(--dur-3) var(--ease-out-quart), visibility 0s var(--dur-3); }
      .c-side.is-open { transform:none; visibility:visible; transition:transform var(--dur-3) var(--ease-out-quart), visibility 0s; box-shadow:0 0 0 100vmax rgba(3,5,4,.6); }
      .c-nav a { min-height:40px; } .c-nav__toggle { min-height:46px; }
    }
    @media (max-width:720px) { .c-crumb, .c-mode { display:none; } }
    @media (max-width:420px) { .c-session { max-width:104px; } }

    /* Accès direct (Ctrl+K) */
    .c-finder { width:min(560px,calc(100vw - 32px)); margin-top:12vh; overflow:hidden; }
    .c-finder input { width:100%; height:50px; padding:0 18px; border:0; border-bottom:1px solid var(--line-base); background:transparent; color:var(--text-hi); font-family:var(--font-ui); font-size:16px; outline:none; }
    .c-finder ul { list-style:none; margin:0; padding:6px 0; max-height:min(380px,52vh); overflow:auto; }
    .c-finder li { display:flex; justify-content:space-between; align-items:center; gap:16px; min-height:36px; padding:0 18px; font-size:14px; cursor:pointer; }
    .c-finder li small { font-size:12px; color:var(--text-low); }
    .c-finder li:hover { background:var(--bg-elev-2); } .c-finder li[aria-selected="true"] { background:var(--bg-elev-3); box-shadow:inset 2px 0 0 var(--brand-keel); }
    .c-finder li.is-empty { color:var(--text-mid); cursor:default; }
    .c-degraded-banner { background:var(--warn-soft); border-bottom:1px solid var(--warn-line); color:var(--text-hi); padding:7px 0; font-size:13px; }
    /* Barre d’état : toujours visible, une ligne. */
    .c-footer { position:sticky; bottom:0; z-index:180; height:var(--status-h); padding:0 16px; display:flex; align-items:center; gap:20px; background:var(--bg-void); border-top:1px solid var(--line-base); font-size:12px; color:var(--text-low); white-space:nowrap; }
    .c-footer .c-status { font-size:12px; min-width:0; overflow:hidden; text-overflow:ellipsis; } .c-footer__note { margin-left:auto; overflow:hidden; text-overflow:ellipsis; }
    .c-footer a { color:var(--text-mid); text-decoration:none; } .c-footer a:hover { color:var(--text-hi); text-decoration:underline; }
    @media (max-width:720px) { .c-footer__note, .c-status__more { display:none; } .c-footer > a { margin-left:auto; } }

    main { flex:1; padding-block:20px 40px; }
    main:focus { outline:none; }
    .c-page-head { display:flex; justify-content:space-between; align-items:flex-end; flex-wrap:wrap; gap:10px 16px; padding-bottom:2px; }
    .c-head-row { display:flex; justify-content:space-between; align-items:center; gap:8px 16px; flex-wrap:wrap; }
    .c-page-head__actions { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
    .c-grid-4 { display:grid; grid-template-columns:repeat(4, minmax(0,1fr)); gap:12px; }
    .c-grid-3 { display:grid; grid-template-columns:repeat(3, minmax(0,1fr)); gap:12px; }
    /* Tableaux côte à côte : une colonne de moins plutôt qu'un tableau coupé. */
    .c-grid-tables { display:grid; grid-template-columns:repeat(auto-fit, minmax(min(100%, 350px), 1fr)); gap:12px; align-items:start; }
    .c-grid-tables > * { min-width:0; }
    .u-nowrap { white-space:nowrap; }
    .c-grid-2 { display:grid; grid-template-columns:repeat(2, minmax(0,1fr)); gap:12px; }
    .c-asym { display:grid; grid-template-columns:minmax(0,7fr) minmax(0,5fr); gap:12px; align-items:start; }
    /* Centre de commande : un seul quadrillage, panneaux de même hauteur par rangée, quatre colonnes dès que l’écran le permet. */
    .c-desk { display:grid; gap:12px; grid-template-columns:repeat(3,minmax(0,1fr)); grid-template-areas:"dec dec reg" "pf lim mod" "pf al mod"; }
    .c-desk > :nth-child(1) { grid-area:dec; } .c-desk > :nth-child(2) { grid-area:reg; } .c-desk > :nth-child(3) { grid-area:al; }
    .c-desk > :nth-child(4) { grid-area:lim; } .c-desk > :nth-child(5) { grid-area:pf; } .c-desk > :nth-child(6) { grid-area:mod; }
    @media (max-width: 1240px) { .c-desk { grid-template-columns:repeat(2,minmax(0,1fr)); grid-template-areas:"dec dec" "reg lim" "reg al" "pf mod"; } }
    @media (max-width: 860px) { .c-desk { grid-template-columns:minmax(0,1fr); grid-template-areas:"dec" "reg" "al" "lim" "pf" "mod"; } }
    @media (min-width: 1700px) {
      .c-desk { grid-template-columns:repeat(4,minmax(0,1fr)); grid-template-areas:"dec dec reg lim" "dec dec reg al" "pf pf mod mod"; }
      .c-desk > :nth-child(6) .c-bars { grid-template-columns:repeat(2,fit-content(24%) minmax(56px,1fr) auto); }
      .c-desk > :nth-child(6) .c-bars li:nth-child(even) { padding-left:22px; }
    }
    @media (max-width: 1180px) { .c-grid-4 { grid-template-columns:repeat(2, minmax(0,1fr)); } }
    @media (max-width: 980px) { .c-grid-3, .c-grid-2, .c-asym { grid-template-columns:minmax(0,1fr); } }
    @media (max-width: 520px) { .c-grid-4 { grid-template-columns:minmax(0,1fr); } }

    /* --- Panneaux --- */
    .c-card { min-width:0; background:var(--bg-elev-1); border:1px solid var(--line-base); border-radius:var(--r-md); padding:16px; display:grid; grid-template-columns:minmax(0,1fr); gap:10px; align-content:start; }
    .c-card__label { font-size:12.5px; font-weight:500; color:var(--text-mid); display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; }
    .c-card__value { font-family:var(--font-ui); font-size:1.6rem; line-height:1.15; font-weight:500; color:var(--text-hi); font-variant-numeric:tabular-nums; }
    .c-panel { min-width:0; background:var(--bg-elev-1); border:1px solid var(--line-base); border-radius:var(--r-md); display:flex; flex-direction:column; }
    .c-panel__head { display:flex; justify-content:space-between; align-items:center; gap:6px 12px; flex-wrap:wrap; min-height:38px; padding:5px 14px; border-bottom:1px solid var(--line-base); }
    .c-panel__head h2 { font-size:13.5px; font-weight:600; }
    .c-panel__head a { color:var(--accent) !important; font-size:12.5px; text-decoration:none !important; }
    .c-panel__head a:hover { text-decoration:underline !important; }
    .c-panel__body { padding:14px; display:grid; gap:12px; min-width:0; align-content:start; }
    .c-panel__body--flush { padding:0; gap:0; }
    .c-panel__foot { margin-top:auto; padding:9px 14px; border-top:1px solid var(--line-subtle); font-size:12px; color:var(--text-low); }
    .c-panel .c-table-wrap { border:0; border-radius:0; background:transparent; }

    /* Bandeau de mesures : une grille à filets, pas une collection de cartes. */
    #app-main > div > h1 { padding-bottom:2px; }
    .c-strip, .c-kv { margin:0; }
    .c-strip { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:1px; background:var(--bg-elev-1); border:1px solid var(--line-base); border-radius:var(--r-md); overflow:hidden; }
    /* Nombre de cases connu : la rangée se divise sans laisser une case seule sur la dernière ligne. */
    .c-strip[data-n="4"] { grid-template-columns:repeat(4,minmax(0,1fr)); } .c-strip[data-n="6"] { grid-template-columns:repeat(6,minmax(0,1fr)); } .c-strip[data-n="8"] { grid-template-columns:repeat(8,minmax(0,1fr)); }
    @media (max-width: 1500px) { .c-strip[data-n="8"] { grid-template-columns:repeat(4,minmax(0,1fr)); } }
    @media (max-width: 1240px) { .c-strip[data-n="6"] { grid-template-columns:repeat(3,minmax(0,1fr)); } }
    @media (max-width: 760px) { .c-strip[data-n="4"], .c-strip[data-n="6"], .c-strip[data-n="8"] { grid-template-columns:repeat(2,minmax(0,1fr)); } }
    /* Le filet appartient à la case : une rangée incomplète ne laisse aucun aplat gris. */
    .c-strip > div { box-shadow:0 0 0 1px var(--line-base); padding:11px 14px; display:grid; gap:3px; align-content:start; min-width:0; }
    .c-strip dt, .c-strip__k { margin:0; font-size:12px; color:var(--text-low); }
    .c-strip dd, .c-strip__v { margin:0; font-family:var(--font-ui); font-size:1.32rem; font-weight:500; line-height:1.25; letter-spacing:-.005em; color:var(--text-hi); font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
    .c-strip__n { font-size:12px; color:var(--text-low); line-height:1.4; }
    .c-panel .c-strip { border:0; border-radius:0; grid-template-columns:repeat(2,minmax(0,1fr)); border-bottom:1px solid var(--line-base); }
    .l-stack > .c-panel > .c-panel__body--flush > .c-strip:only-child { grid-template-columns:repeat(auto-fit,minmax(170px,1fr)); border-bottom:0; }
    .c-strip .is-text { font-family:var(--font-ui); font-size:1rem; font-weight:600; }

    .c-kv { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:0 16px; margin:0; }
    .c-kv > dt, .c-kv > dd { margin:0; padding:6px 0; border-top:1px solid var(--line-subtle); font-size:13px; }
    .c-kv > dt:first-of-type, .c-kv > dd:first-of-type { border-top:0; }
    .c-kv > dt { color:var(--text-mid); } .c-kv > dd { text-align:right; font-family:var(--font-ui); font-variant-numeric:tabular-nums; }

    /* --- Boutons, choix, champs --- */
    .c-btn { background:var(--bg-elev-2); color:var(--text-hi); display:inline-flex; align-items:center; justify-content:center; gap:8px; min-height:40px; padding:0 16px; border-radius:var(--r-md); font-family:var(--font-ui); font-size:13.5px; font-weight:500; text-decoration:none; cursor:pointer; border:1px solid var(--line-base); transition:background var(--dur-1), border-color var(--dur-1), color var(--dur-1); }
    .c-btn:hover:not(:disabled) { background:var(--bg-elev-3); }
    .c-btn--primary { background:var(--accent); color:var(--bg-void); border-color:var(--accent); }
    [data-theme="light"] .c-btn--primary { color:#FFFFFF; }
    .c-btn--primary:hover:not(:disabled) { background:var(--text-hi); border-color:var(--text-hi); color:var(--text-invert); }
    .c-btn--ghost { background:transparent; border-color:var(--line-strong); }
    .c-btn--ghost:hover:not(:disabled) { background:var(--bg-elev-2); border-color:var(--accent-line); }
    .c-btn--danger { background:transparent; color:var(--down); border-color:var(--down-line); }
    .c-btn--danger:hover:not(:disabled) { background:var(--down-soft); }
    .c-btn--sm { min-height:34px; padding:0 12px; font-size:12.5px; }
    .c-btn:active:not(:disabled) { transform:translateY(1px); }
    .c-btn:disabled { opacity:.45; cursor:not-allowed; }
    .c-seg { display:inline-flex; flex-wrap:wrap; gap:0; border:1px solid var(--line-strong); border-radius:var(--r-md); overflow:hidden; background:var(--bg-void); }
    .c-seg__btn { min-height:36px; padding:0 14px; border:0; border-right:1px solid var(--line-base); background:transparent; color:var(--text-mid); font-family:var(--font-ui); font-size:13px; font-weight:500; cursor:pointer; transition:background var(--dur-1), color var(--dur-1); }
    .c-seg__btn:last-child { border-right:0; }
    .c-seg__btn:hover { color:var(--text-hi); background:var(--bg-elev-2); }
    .c-seg__btn:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
    .c-seg__btn.is-active, .c-seg__btn[aria-pressed="true"] { background:var(--accent-soft); color:var(--text-hi); box-shadow:inset 0 -2px 0 var(--accent); }
    .c-choice { border:0; margin:0; padding:0; min-width:0; display:grid; gap:6px; }
    .c-choice > legend { padding:0; margin-bottom:6px; font-size:13px; color:var(--text-hi); }
    .c-choice__opts { display:flex; flex-wrap:wrap; gap:6px; }
    .c-choice__opt { position:relative; display:inline-flex; }
    .c-choice__opt input { position:absolute; opacity:0; width:1px; height:1px; pointer-events:none; }
    .c-choice__opt span { display:inline-flex; align-items:center; min-height:34px; padding:0 12px; border:1px solid var(--line-strong); border-radius:var(--r-md); background:var(--bg-void); color:var(--text-mid); font-size:13px; cursor:pointer; user-select:none; transition:background var(--dur-1), color var(--dur-1), border-color var(--dur-1); }
    .c-choice__opt span:hover { color:var(--text-hi); border-color:var(--accent-line); }
    .c-choice__opt input:checked + span { background:var(--accent-soft); border-color:var(--accent); color:var(--text-hi); font-weight:500; }
    .c-choice__opt input:focus-visible + span { outline:2px solid var(--accent); outline-offset:2px; }
    .c-choice__opt input:disabled + span { opacity:.45; cursor:not-allowed; }
    .c-choice--compact .c-choice__opt span { min-height:30px; padding:0 10px; font-size:12px; }
    .c-field { display:grid; gap:5px; align-content:start; }
    /* Barre de filtres : champs compacts sur une ligne, bouton à la suite. */
    .c-filters { display:flex; flex-wrap:wrap; align-items:flex-end; gap:10px 18px; padding:12px 14px; }
    .c-filters .c-field { flex:0 1 190px; font-size:13px; color:var(--text-hi); }
    .c-card:not(.c-login__card) > .c-btn, .c-card > .c-chip { justify-self:start; }
    .c-field label { font-size:13px; color:var(--text-hi); }
    .c-field input, .c-field select, .c-field textarea { width:100%; min-height:40px; padding:8px 10px; background:var(--bg-void); border:1px solid var(--line-strong); border-radius:var(--r-md); color:var(--text-hi); font-family:var(--font-ui); font-size:14px; }
    .c-field input:focus, .c-field textarea:focus { border-color:var(--accent); }
    .c-form { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:12px; align-items:end; }
    fieldset { color:var(--text-mid); }
    .c-honeypot { position:absolute; left:-9999px; width:1px; height:1px; overflow:hidden; }

    /* --- Étiquettes : statut et nature de la donnée --- */
    .c-chip { display:inline-flex; align-items:center; gap:5px; padding:0 7px; min-height:20px; border-radius:var(--r-sm); font-family:var(--font-ui); font-size:12px; font-weight:500; line-height:1.4; border:1px solid var(--line-strong); color:var(--text-mid); }
    .c-table .c-chip, .c-strip .c-chip { white-space:nowrap; }
    .c-chip--fait { background:var(--bg-elev-2); color:var(--text-hi); }
    .c-chip--estimation, .c-chip--accent { background:var(--accent-soft); color:var(--accent); border-color:var(--accent-line); }
    .c-chip--hypothese { background:transparent; color:var(--text-mid); border-style:dashed; }
    .c-chip--up { background:var(--up-soft); color:var(--up); border-color:transparent; }
    .c-chip--down { background:var(--down-soft); color:var(--down); border-color:transparent; }
    .c-chip--warn { background:var(--warn-soft); color:var(--warn); border-color:transparent; }
    .c-chip--missing { background:transparent; color:var(--text-low); border-style:dotted; }
    /* Nature de la donnée : forme + texte, la couleur seule ne porte jamais le sens. */
    .c-kind { display:inline-flex; align-items:center; gap:6px; font-size:12px; color:var(--text-mid); white-space:nowrap; }
    .c-kind::before { content:""; width:9px; height:9px; flex:none; border:1.5px solid var(--text-mid); }
    .c-kind--real::before { background:var(--text-hi); border-color:var(--text-hi); }
    .c-kind--historical::before { background:linear-gradient(90deg, var(--text-mid) 50%, transparent 50%); }
    .c-kind--simulated::before { border-color:var(--info); transform:rotate(45deg) scale(.86); }
    .c-kind--estimated::before { border-radius:50%; border-color:var(--accent); }
    .c-kind--demo::before { border-color:var(--warn); background:repeating-linear-gradient(135deg, var(--warn) 0 1.5px, transparent 1.5px 3px); }
    .c-kind--missing::before { border-style:dotted; border-color:var(--text-low); }
    .c-status { display:inline-flex; align-items:center; gap:8px; font-size:12.5px; color:var(--text-mid); }
    .c-status a { color:inherit; }
    .c-status__dot { width:8px; height:8px; flex:none; border-radius:50%; background:var(--text-low); }
    .c-status--ok .c-status__dot { background:var(--up); }
    .c-status--degraded .c-status__dot { background:var(--warn); border-radius:1px; }
    .c-status--down .c-status__dot { background:var(--down); border-radius:0; transform:rotate(45deg); }

    /* --- Tables --- */
    .c-table caption { padding:9px 14px; text-align:left; font-size:12px; color:var(--text-low); }
    .c-table-tools { display:flex; flex-wrap:wrap; align-items:center; justify-content:flex-end; gap:2px; margin:0 0 -8px; }
    .c-table-tools [data-export-status]:empty { display:none; }
    .c-panel__head .c-table-tools { margin:0 0 0 auto; gap:2px; }
    /* Export : utile, jamais au premier plan. */
    .c-table-tools .c-btn { min-height:26px; padding:2px 7px; border-color:transparent; background:none; color:var(--text-low); font-size:12px; font-weight:400; }
    .c-table-tools .c-btn:hover:not(:disabled) { color:var(--text-hi); border-color:var(--line-base); background:none; }
    .c-details .c-table-tools { margin:0; padding:6px 10px; }
    .c-table-wrap { position:relative; min-width:0; max-width:100%; overflow-x:auto; border:1px solid var(--line-base); border-radius:var(--r-md); background:var(--bg-elev-1); }
    .c-table a { color:var(--text-hi); text-decoration:underline; text-underline-offset:.15em; text-decoration-color:var(--line-strong); }
    /* Liens de contenu sans classe : jamais le bleu par défaut du navigateur (contraste insuffisant en thème sombre). */
    #app-main a:not([class]) { color:var(--text-hi); text-decoration:underline; text-underline-offset:.15em; }
    .c-table { width:100%; border-collapse:collapse; font-size:13px; }
    .c-table th, .c-table td { padding:7px 14px; text-align:left; border-bottom:1px solid var(--line-subtle); }
    .c-table--tight th, .c-table--tight td { padding-left:9px; padding-right:9px; }
    .c-table tbody tr:last-child > * { border-bottom:0; }
    .c-table thead th { background:transparent; font-family:var(--font-ui); font-size:12px; font-weight:400; color:var(--text-low); white-space:nowrap; border-bottom:1px solid var(--line-base); }
    .c-table tbody th { font-weight:500; color:var(--text-hi); }
    .c-table .is-num { text-align:right; font-family:var(--font-ui); font-variant-numeric:tabular-nums; white-space:nowrap; }
    .c-table thead th.is-num { font-family:var(--font-ui); }
    .c-table tbody tr:hover { background:var(--bg-elev-2); }
    /* Vue globale : tableau pleine largeur, toutes colonnes visibles sans défilement horizontal.
       La provenance du cours passe à la ligne sous le montant au lieu d'élargir la colonne. */
    .c-dashboard-table td { vertical-align:top; }
    .c-dashboard-table .c-dash-price { display:block; }
    .c-dashboard-table .c-dash-price__meta { display:block; margin-left:auto; text-align:right; font-family:var(--font-ui); }
    @media (min-width: 1200px) { .c-dashboard-table .c-dash-price__meta { white-space:nowrap; } }
    .c-dash-dividends { display:grid; gap:1px; background:var(--line-subtle); grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr)); }
    .c-dash-dividends > div { background:var(--bg-elev-1); padding:10px 14px; display:grid; gap:3px; }
    @media (max-width: 860px) {
      .c-dashboard-table thead { display:none; }
      .c-dashboard-table, .c-dashboard-table tbody, .c-dashboard-table tr, .c-dashboard-table td { display:block; width:100%; }
      .c-dashboard-table tr { padding:10px 0; border-bottom:1px solid var(--line-subtle); }
      .c-dashboard-table tr:last-child { border-bottom:0; }
      .c-dashboard-table td, .c-dashboard-table td.is-num { padding:4px 14px; border:0; text-align:left; white-space:normal; }
      .c-dashboard-table td::before { content:attr(data-label); display:block; margin-bottom:2px; font-family:var(--font-ui); font-size:12px; color:var(--text-low); }
      .c-dashboard-table .c-dash-price__meta { margin-left:0; text-align:left; white-space:normal; }
    }

    /* Petit écran : un tableau trop large se lit ligne par ligne (classe posée par 92-table-export.js, seulement s'il déborde). */
    .c-table-more { display:none; }
    @media screen {
      .c-table-more:not([hidden]) { display:flex; width:100%; justify-content:center; margin-top:10px; }
      .c-table tbody tr[data-rest] { display:none !important; }
    }
    @media (max-width: 640px) {
      .c-table--cards, .c-table--cards tbody { display:block; width:100%; }
      .c-table--cards thead { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
      .c-table--cards tbody tr { display:grid; grid-template-columns:repeat(2, minmax(0,1fr)); gap:8px 14px; padding:12px 14px; border-bottom:1px solid var(--line-subtle); }
      .c-table--cards tbody tr:last-child { border-bottom:0; }
      .c-table--cards tbody :is(th, td), .c-table--cards tbody td.is-num { display:block; min-width:0 !important; padding:0; border:0; text-align:left; white-space:normal; overflow-wrap:anywhere; }
      .c-table--cards tbody [data-wide], .c-table--cards tbody [colspan] { grid-column:1 / -1; }
      .c-table--cards tbody [data-label]::before { content:attr(data-label); display:block; margin-bottom:1px; font-family:var(--font-ui); font-size:12px; font-weight:400; color:var(--text-low); }
      .c-table--cards tbody [data-label]:empty { display:none; }
      .c-table--cards tbody .c-chip { white-space:normal; }
    }

    /* --- Graphiques --- */
    .c-meter { position:relative; height:6px; min-width:90px; background:var(--bg-elev-3); overflow:hidden; }
    .c-meter > span { display:block; height:100%; }
    .c-chart { display:grid; gap:10px; }
    .c-chart__bar { display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; }
    .c-chart__bar .c-seg__btn { min-height:30px; padding:0 10px; font-size:12px; }
    .c-chart__bar [data-chart-legend] { font-variant-numeric:tabular-nums; }
    .c-chart__canvas { position:relative; height:340px; }
    @media (max-width: 640px) { .c-chart__canvas { height:260px; } }
    .c-viz { position:relative; min-width:0; }
    .c-viz svg { display:block; width:100%; height:auto; overflow:visible; }
    .c-viz text { font-family:var(--font-ui); font-size:11px; fill:var(--text-low); font-variant-numeric:tabular-nums; }
    .c-viz text.is-hi { fill:var(--text-hi); }
    .c-viz__legend { display:flex; flex-wrap:wrap; gap:4px 16px; font-size:12px; color:var(--text-mid); }
    .c-viz__legend span { display:inline-flex; align-items:center; gap:6px; }
    .c-viz__legend i { width:14px; height:0; border-top:2px solid currentColor; }
    .c-viz__legend i.is-box { height:10px; width:10px; border:0; }
    .c-viz__tip { position:absolute; top:0; left:0; z-index:5; pointer-events:none; min-width:130px; max-width:260px; padding:7px 9px; background:var(--bg-elev-3); border:1px solid var(--line-strong); border-radius:var(--r-md); box-shadow:var(--shadow-float); font-size:12px; line-height:1.45; color:var(--text-hi); }
    .c-heat { width:100%; border-collapse:separate; border-spacing:2px; font-family:var(--font-mono); font-size:12px; font-variant-numeric:tabular-nums; }
    .c-heat th { font-weight:500; color:var(--text-mid); padding:3px 6px; text-align:center; }
    .c-heat tbody th { text-align:left; }
    .c-heat td { text-align:center; padding:6px 4px; min-width:46px; }
    /* Une seule grille pour toute la liste : libellés, barres et valeurs partent exactement du même point. */
    .c-bars { display:grid; grid-template-columns:fit-content(46%) minmax(56px,1fr) auto; gap:8px 12px; margin:0; padding:0; list-style:none; }
    .c-bars li { display:grid; grid-column:span 3; grid-template-columns:subgrid; align-items:center; font-size:13px; }
    .c-bars__track { position:relative; height:10px; background:var(--bg-elev-3); }
    .c-bars__fill { position:absolute; top:0; bottom:0; left:0; }
    .c-bars__limit { position:absolute; top:-3px; bottom:-3px; width:2px; background:var(--text-hi); }
    .c-regime { display:flex; height:26px; gap:1px; }
    .c-regime > i { flex:1; min-width:0; }

    /* --- Journal d’événements, preuves, dépliants --- */
    .c-timeline { list-style:none; margin:0; padding:0; }
    .c-timeline li { position:relative; padding:0 0 12px 20px; font-size:13px; }
    .c-timeline li::before { content:""; position:absolute; left:3px; top:6px; width:7px; height:7px; border:1.5px solid var(--accent); background:var(--bg-elev-1); }
    .c-timeline li::after { content:""; position:absolute; left:6px; top:15px; bottom:-4px; width:1px; background:var(--line-base); }
    .c-timeline li:last-child { padding-bottom:0; } .c-timeline li:last-child::after { display:none; }
    .c-list { list-style:none; margin:0; padding:0; }
    .c-list > li { padding:9px 14px; border-top:1px solid var(--line-subtle); font-size:13px; display:grid; gap:3px; }
    .c-list > li:first-child { border-top:0; }
    .c-list__row { display:flex; justify-content:space-between; align-items:center; gap:8px 12px; flex-wrap:wrap; }
    .c-empty { padding:18px 14px; display:grid; gap:8px; justify-items:start; }
    .c-empty strong { font-weight:600; color:var(--text-hi); }
    .c-details { border:1px solid var(--line-base); border-radius:var(--r-md); background:var(--bg-elev-1); }
    .c-details > summary { cursor:pointer; list-style:none; display:flex; flex-wrap:wrap; align-items:center; gap:10px; padding:10px 14px; min-height:42px; font-weight:500; }
    .c-details > summary::-webkit-details-marker { display:none; }
    .c-details > summary::before { content:""; width:6px; height:6px; flex:none; border-right:1.5px solid var(--text-mid); border-bottom:1.5px solid var(--text-mid); transform:rotate(-45deg); transition:transform var(--dur-2) var(--ease-out-quart); }
    .c-details[open] > summary::before { transform:rotate(45deg); }
    .c-details[open] > summary { border-bottom:1px solid var(--line-subtle); }
    .c-details__body { padding:12px 14px; display:grid; gap:10px; }
    .c-viz-block .c-details { border:0; } .c-viz-block .c-details > summary { padding:2px 0; min-height:28px; font-size:12.5px; font-weight:400; color:var(--text-mid); border:0; }
    .c-panel .c-details { border-width:1px 0 0; border-radius:0; background:transparent; } .c-panel .c-details:first-child { border-top:0; }
    .c-skel { display:grid; gap:12px; }
    .c-skel i { display:block; height:92px; background:var(--bg-elev-1); border:1px solid var(--line-base); border-radius:var(--r-md); animation:m-skel 1.3s ease-in-out infinite; }
    .c-skel i:first-child { height:44px; width:min(420px,80%); } .c-skel i:last-child { height:260px; }
    @keyframes m-skel { 50% { opacity:.5; } }

    .c-code { margin:0; padding:14px; background:var(--bg-void); border:1px solid var(--line-base); border-radius:var(--r-md); font-family:var(--font-mono); font-size:12px; line-height:1.6; overflow-x:auto; white-space:pre-wrap; color:var(--text-mid); }
    .c-prose { display:block; line-height:1.65; }
    .c-prose h2, .c-prose h3, .c-prose h4 { margin-top:18px; }
    .c-prose p { margin:0 0 12px; }
    .c-doc { display:grid; grid-template-columns:minmax(0,1fr) 300px; gap:12px; align-items:start; }
    .c-doc > aside { position:sticky; top:calc(var(--header-h) + 16px); max-height:calc(100vh - var(--header-h) - var(--status-h) - 32px); overflow-y:auto; overscroll-behavior:contain; }
    .c-doc .c-prose { padding:22px 28px 30px; gap:0; }
    .c-doc .c-prose > h2 { font-size:1.3rem; margin:0 0 14px; } .c-doc .c-prose > h3 { font-size:1.05rem; margin:24px 0 10px; padding-top:18px; border-top:1px solid var(--line-subtle); }
    .c-doc .c-prose > p, .c-doc .c-prose > ul { max-width:92ch; overflow-wrap:anywhere; } .c-doc .c-prose .c-table-wrap { margin:4px 0 16px; border:1px solid var(--line-base); border-radius:var(--r-md); }
    .c-toc { margin:0; padding:0 0 0 18px; display:grid; gap:7px; font-size:13px; } .c-toc a { color:var(--text-mid); text-decoration:none; } .c-toc a:hover { color:var(--text-hi); text-decoration:underline; }
    @media (max-width: 1100px) { .c-doc { grid-template-columns:minmax(0,1fr); } .c-doc > aside { position:static; order:-1; max-height:none; } }
    .c-prose ul { margin:0 0 12px; padding-left:20px; color:var(--text-mid); max-width:78ch; }
    .c-prose code { font-family:var(--font-mono); font-size:12.5px; background:var(--bg-void); padding:1px 5px; border-radius:var(--r-sm); }
    .c-prose blockquote { margin:0 0 12px; padding-left:14px; border-left:2px solid var(--accent-line); color:var(--text-mid); }
    .c-prose a { color:var(--accent); }
    .c-reg-list { list-style:none; margin:10px 0 12px; padding:0; display:grid; gap:0; }
    .c-reg-list li { display:grid; gap:3px; padding:9px 0; border-top:1px solid var(--line-subtle); min-width:0; }
    .c-reg-list li:first-child { border-top:0; }
    .c-reg-list time { white-space:nowrap; }
    .c-reg-list a { color:var(--accent); overflow-wrap:anywhere; }

    /* Dividendes, vue mensuelle : grille sur grand écran, agenda (jours avec événements) sur petit écran. */
    .c-month-agenda { display:none !important; }
    @media (max-width: 980px) { .c-month-grid { display:none !important; } .c-month-agenda { display:grid !important; } }

    /* --- Préférences d’interface (page Paramètres) --- */
    html { zoom: var(--font-scale, 1); }
    [data-density="compact"] .c-card, [data-density="compact"] .c-panel__body { padding:10px; gap:8px; }
    [data-density="compact"] .c-panel__body--flush { padding:0; }
    [data-density="compact"] .c-table th, [data-density="compact"] .c-table td { padding:4px 9px; }
    [data-density="compact"] main { padding-block:14px 40px; }
    [data-density="compact"] .c-nav a { min-height:26px; } [data-density="compact"] .c-nav__toggle { min-height:32px; }
    [data-density="spacious"] .c-card { padding:24px; gap:14px; }
    [data-density="spacious"] .c-table th, [data-density="spacious"] .c-table td { padding:12px 16px; }
    :root .c-table--snug th, :root .c-table--snug td { padding-left:7px; padding-right:7px; } .c-table.c-table--snug thead th { white-space:normal; vertical-align:bottom; }
    [data-density="spacious"] main { padding-block:32px 72px; }
    [data-font="system"] { --font-ui:system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; --font-display:system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
    [data-font="readable"] { --font-ui:"Atkinson Hyperlegible", Verdana, "DejaVu Sans", sans-serif; --font-display:"Atkinson Hyperlegible", Verdana, "DejaVu Sans", sans-serif; }
    [data-font="readable"] body { letter-spacing:.01em; line-height:1.65; }
    [data-width="full"] .l-wrap { max-width:none; }
    .c-swatch { width:36px; height:36px; border-radius:var(--r-md); border:2px solid var(--line-strong); cursor:pointer; padding:0; transition:border-color var(--dur-1); }
    .c-swatch[aria-checked="true"] { border-color:var(--text-hi); box-shadow:0 0 0 2px var(--bg-base), 0 0 0 4px var(--text-hi); }
    .c-swatch:focus-visible { outline:2px solid var(--accent); outline-offset:5px; }
    .c-swatches { display:flex; flex-wrap:wrap; gap:12px; align-items:center; }
    .c-color-input { width:46px; height:36px; padding:2px; border:1px solid var(--line-strong); border-radius:var(--r-sm); background:var(--bg-void); cursor:pointer; }
    /* Colonnes équilibrées : des cartes de hauteurs différentes ne laissent pas de trous. */
    .c-settings-grid { columns:380px; column-gap:12px; }
    .c-settings-grid > * { break-inside:avoid; margin-bottom:12px; }
    .c-preview { display:flex; flex-wrap:wrap; gap:10px; align-items:center; padding:14px; border:1px dashed var(--line-strong); border-radius:var(--r-md); }
    .c-settings-nav { display:flex; flex-wrap:wrap; gap:6px; }

    /* --- Éléments flottants --- */
    .c-toast { position:fixed; right:20px; bottom:20px; z-index:950; max-width:min(420px,calc(100vw - 40px)); padding:11px 14px; border-radius:var(--r-md); border:1px solid var(--line-strong); border-left:3px solid var(--accent); background:var(--bg-elev-2); color:var(--text-hi); font-size:13.5px; box-shadow:var(--shadow-float); animation:m-toast var(--dur-3) var(--ease-out-quart); }
    .c-toast--ok { border-left-color:var(--up); }
    .c-toast--error { border-left-color:var(--down); }
    @keyframes m-toast { from { opacity:0; transform:translateY(8px); } }
    .c-dialog { width:min(520px,calc(100vw - 32px)); padding:0; border:1px solid var(--line-strong); border-radius:var(--r-lg); background:var(--bg-elev-1); color:var(--text-hi); box-shadow:var(--shadow-float); }
    .c-dialog::backdrop { background:rgba(3,5,4,.66); }
    .c-dialog form { padding:18px; display:grid; gap:14px; }
    .c-dialog__actions { display:flex; justify-content:flex-end; gap:8px; flex-wrap:wrap; }

    /* --- Mouvement : l’arrivée d’une page, rien d’autre --- */
    @keyframes m-enter { from { opacity:0; transform:translateY(4px); } }
    #app-main > div { animation:m-enter var(--dur-3) var(--ease-out-quart); }

    /* --- Connexion --- */
    .c-login { display:grid; place-items:center; padding-block:clamp(24px, 8vh, 80px); }
    .c-login__card { width:100%; max-width:400px; gap:14px; padding:28px; }
    .c-login__logo { width:48px; height:48px; }
    .c-login__logo svg { width:100%; height:100%; display:block; }
    .c-login__title { font-size:1.45rem; }
    .c-login__form { display:grid; gap:14px; text-align:left; }
    .c-btn__spinner { width:14px; height:14px; border-radius:50%; border:2px solid currentColor; border-top-color:transparent; animation:m-spin .7s linear infinite; display:none; }
    .c-btn.is-loading .c-btn__spinner { display:inline-block; }
    .c-btn.is-loading { opacity:.85; pointer-events:none; }
    @keyframes m-spin { to { transform:rotate(360deg); } }
    .c-login__card.is-error { border-color:var(--down); }
    .c-login__success { display:grid; justify-items:start; gap:10px; }
    .c-login__check { width:44px; height:44px; }
    .c-login__check circle { stroke-dasharray:160; stroke-dashoffset:160; animation:m-draw .5s ease forwards; }
    .c-login__check path { stroke-dasharray:48; stroke-dashoffset:48; animation:m-draw .3s .3s ease forwards; }
    @keyframes m-draw { to { stroke-dashoffset:0; } }

    /* --- Écran de démarrage : s’efface dès que le terminal est prêt --- */
    #app-splash.c-splash { position:fixed; inset:0; z-index:700; display:grid; place-items:center; background:var(--bg-base); color:var(--text-hi); transition:opacity var(--dur-3) var(--ease-out-quart); }
    #app-splash.c-splash.is-hidden { opacity:0; pointer-events:none; }
    .c-splash__inner { display:grid; justify-items:center; gap:14px; text-align:center; }
    .c-splash__mark { width:64px; height:64px; }
    .c-splash__mark path:last-child { animation:m-keel 1.4s ease-in-out infinite; }
    @keyframes m-keel { 50% { opacity:.25; } }
    /* Application de bureau : l’écran de lancement natif couvre déjà le chargement. */
    [data-desktop] #app-splash.c-splash { display:none; }
    [data-launching] .c-brand__logo { visibility:hidden; }
    [data-desktop] .c-header { -webkit-app-region:drag; } [data-desktop] .c-header :is(a, button, input, .c-mode) { -webkit-app-region:no-drag; }
    [data-desktop="win32"] .c-header__tools, [data-desktop="linux"] .c-header__tools { margin-right:calc(100vw - env(titlebar-area-width, 100vw)); }
    [data-desktop="darwin"] .c-header > .l-wrap { padding-left:84px; } [data-desktop="darwin"] .c-brand { width:calc(var(--side-w, 232px) - 84px); }
    .c-splash__brand { font-family:var(--font-ui); font-weight:600; font-size:1.5rem; letter-spacing:.2em; margin-right:-.2em; }
    .c-splash__msg { font-size:13px; color:var(--text-mid); }

    @media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition:none !important; animation:none !important; } .c-login__check circle, .c-login__check path { stroke-dashoffset:0; } }
    [data-motion-pref="reduced"] *, [data-motion-pref="reduced"] *::before, [data-motion-pref="reduced"] *::after { transition:none !important; animation:none !important; scroll-behavior:auto !important; }
    [data-motion-pref="reduced"] .c-login__check circle, [data-motion-pref="reduced"] .c-login__check path { stroke-dashoffset:0; }
    /* High contrast of the system: it takes the backgrounds away, and with them what was drawn or chosen by a background alone. */
    @media (forced-colors: active) {
      .c-burger i, .c-status__dot, .c-bars__fill, .c-meter > * { forced-color-adjust:none; background:CanvasText; }
      .c-seg__btn:is([aria-pressed="true"], [aria-selected="true"], [aria-current], .is-active), .c-choice__opt input:checked + span, .c-nav a[aria-current="page"] { forced-color-adjust:none; background:Highlight; color:HighlightText; }
    }
    /* On paper: the light colours whatever the theme (a browser prints no background: light grey stayed on white), nothing that is only there to be clicked, nothing cut.
       The banner stays: it says that the figures are those of a demonstration. */
    @media print {
      @page { margin:14mm 12mm; }
      html:root { ${important(declare(THEME_TOKENS.light))} ${important(derived(THEME_TOKENS.light, '24,44,34'))} color-scheme:light !important; font-size:93.75%; }
      html, body { background:none; }
      .c-header, .c-side, .c-footer, .c-table-tools, .c-table-more, .c-seg, .c-filters, .c-find, .c-toast, .c-viz__tip, .u-skip, .c-splash, .c-btn, .c-page-head__actions, .c-chart__bar button { display:none !important; }
      .l-shell, .l-content { display:block; } .l-wrap { max-width:none; padding:0; }
      .c-degraded-banner { border:1px solid var(--warn-line); padding:6px 10px; margin-bottom:12px; }
      .c-table-wrap { overflow:visible; } .c-table { font-size:10.5px; min-width:0 !important; } .c-table :is(.c-chip, .c-kind) { display:inline-block; white-space:normal; } .c-table :is(th, td) { overflow-wrap:break-word; padding:5px; } .c-table :is(th, td:not(.is-num, .t-num, .t-mono)) { white-space:normal !important; }
      .c-table td[style*="min-width"] { min-width:120px !important; } .c-table td:is(.t-num, .t-mono) { white-space:nowrap; } .c-table td .t-micro { white-space:normal; font-size:10px; }
      .c-card:not(:has(.c-table)), .c-strip, .c-viz, .c-chart, .c-panel:has(.c-viz, .c-chart), .c-list__row, tr, figure { break-inside:avoid; } .c-panel__head, h1, h2, h3, .c-card__label { break-after:avoid; }
      .c-doc { display:block; } .c-doc > aside { position:static; max-height:none; }
    }
`;

/** Sent with each page: without the comments and the indentation, which stay above. */
export const APP_CSS = RULES.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\n\s+/g, '\n');
