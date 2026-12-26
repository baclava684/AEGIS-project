// Fragment du client SPA — Préférences d’interface (couleurs, densité, typographie, mouvement, accueil).
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
// Toutes les préférences se règlent depuis la page Paramètres et sont conservées dans ce navigateur
// (clé `aegis_prefs`). Aucune ne passe par la console. Les couleurs choisies sont corrigées
// automatiquement pour respecter un contraste WCAG 2.2 AA (≥ 4,5:1) sur le fond du thème actif.

  const PREFS_KEY = 'aegis_prefs';
  const ACCENT_PRESETS = [
    { id: 'platinum', dark: '#C6CFC9', light: '#2B3A33' },
    { id: 'blue-steel', dark: '#86B6E0', light: '#1D5283' },
    { id: 'gold', dark: '#C8A96A', light: '#735720' },
    { id: 'blue', dark: '#6AA8FF', light: '#1F5FB8' },
    { id: 'emerald', dark: '#3FCF98', light: '#0E7350' },
    { id: 'violet', dark: '#B49CFF', light: '#5B3FC2' },
    { id: 'coral', dark: '#FF8A73', light: '#B23A22' },
    { id: 'cyan', dark: '#4FD1E0', light: '#0B6E7A' },
  ];
  // Couleurs de hausse / baisse : classique, adaptée aux daltoniens (bleu/orange), convention asiatique.
  const MARKET_PALETTES = {
    classic: { dark: ['#35B881', '#E8675F'], light: ['#0F6B4B', '#AD2F29'] },
    colorblind: { dark: ['#5AA9FF', '#FF9F43'], light: ['#1F5FB8', '#A65300'] },
    inverted: { dark: ['#E8675F', '#35B881'], light: ['#AD2F29', '#0F6B4B'] },
  };
  const THEME_BG = { dark: '#090C0B', light: '#F2F4F1' };
  const PREF_DEFAULTS = Object.freeze({
    theme: 'dark',            // dark | light | system
    accent: 'platinum',          // id de preset ou couleur #RRGGBB
    market: 'classic',        // classic | colorblind | inverted
    density: 'comfortable',   // compact | comfortable | spacious
    fontScale: '100',         // 90 | 100 | 110 | 125
    font: 'default',          // default | system | readable
    radius: 'standard',       // square | standard | round
    motion: 'system',         // system | reduced | full
    cardTilt: 'off',          // on | off
    width: 'standard',        // standard | full
    sidebar: 'standard',      // narrow | standard | wide
    // home : route ouverte au démarrage ; refresh : secondes entre deux rafraîchissements (0 = jamais).
    home: '/',
    refresh: '0',
  });
  const PREF_CHOICES = {
    theme: ['dark', 'light', 'system'],
    market: Object.keys(MARKET_PALETTES),
    density: ['compact', 'comfortable', 'spacious'],
    fontScale: ['90', '100', '110', '125'],
    font: ['default', 'system', 'readable'],
    radius: ['square', 'standard', 'round'],
    motion: ['system', 'reduced', 'full'],
    cardTilt: ['on', 'off'],
    width: ['standard', 'full'],
    sidebar: ['narrow', 'standard', 'wide'],
    home: ['/', '/marche', '/decisions', '/portefeuille', '/simulation', '/risque', '/modeles', '/analyses', '/previsions', '/recommandations', '/strategies', '/insider', '/movers', '/dividendes', '/alertes', '/recherche', '/journal'],
    refresh: ['0', '30', '60', '300'],
  };
  const HEX_RE = /^#[0-9a-f]{6}$/i;

  /** Préférences validées : toute valeur inconnue retombe sur le défaut (stockage corrompu, ancienne version). */
  function sanitizePrefs(raw) {
    const out = { ...PREF_DEFAULTS };
    if (!raw || typeof raw !== 'object') return out;
    for (const [key, allowed] of Object.entries(PREF_CHOICES)) {
      if (allowed.includes(String(raw[key]))) out[key] = String(raw[key]);
    }
    if (typeof raw.accent === 'string' && (HEX_RE.test(raw.accent) || ACCENT_PRESETS.some((p) => p.id === raw.accent))) out.accent = raw.accent;
    return out;
  }

  function loadPrefs() {
    let stored = null;
    try { stored = parseJson(localStorage.getItem(PREFS_KEY), null); } catch { stored = null; }
    // L'accent « or » était l'ancien défaut, enregistré sans avoir été choisi : il cède la place à celui d'AEGIS.
    // Après cette bascule (identity: 2), « or » redevient un choix explicite et il est respecté.
    if (stored && stored.identity !== 2 && stored.accent === 'gold') stored.accent = PREF_DEFAULTS.accent;
    const prefs = sanitizePrefs(stored);
    // Compatibilité : l’ancien réglage de thème isolé reste respecté.
    if (!stored || !stored.theme) {
      try {
        const legacy = localStorage.getItem('aegis_theme');
        if (legacy === 'light' || legacy === 'dark') prefs.theme = legacy;
        else if (config.themeDefault === 'light') prefs.theme = 'light';
      } catch { /* stockage indisponible */ }
    }
    return prefs;
  }

  let prefs = loadPrefs();

  let prefsUnsaved = false; // the storage is full or refused: what it holds is older than this session
  /** Only what the person has just changed: another tab may have changed the rest since this one was opened. */
  function savePrefs(changes) {
    let stored = null; try { stored = localStorage.getItem(PREFS_KEY); } catch { /* no storage: the choices of this session are the base */ }
    prefs = sanitizePrefs({ ...(stored && !prefsUnsaved ? loadPrefs() : prefs), ...changes });
    prefsUnsaved = true;
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ ...prefs, identity: 2 }));
      if (prefs.theme !== 'system') localStorage.setItem('aegis_theme', prefs.theme);
      prefsUnsaved = false;
    } catch {
      // Stockage indisponible : préférences valables pour la session seulement.
    }
    applyPreferences();
    return prefs;
  }

  window.addEventListener('storage', (e) => { if (e.key === PREFS_KEY) { prefs = loadPrefs(); applyPreferences(); } }); // chosen in another tab

  // --- Couleur & contraste (WCAG 2.2) ---------------------------------------
  const hexToRgb = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const rgbToHex = (rgb) => `#${rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
  function relativeLuminance(hex) {
    const [r, g, b] = hexToRgb(hex).map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  function contrastRatio(a, b) {
    const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  }
  /**
   * Éclaircit (fond sombre) ou assombrit (fond clair) une couleur jusqu’à atteindre `target`:1.
   * Retourne la couleur d’origine si elle est déjà conforme.
   */
  function ensureContrast(hex, bg, target = 4.5) {
    if (contrastRatio(hex, bg) >= target) return { color: hex.toUpperCase(), adjusted: false };
    const towards = relativeLuminance(bg) < 0.5 ? [255, 255, 255] : [0, 0, 0];
    const base = hexToRgb(hex);
    for (let step = 1; step <= 40; step += 1) {
      const mix = step / 40;
      const candidate = rgbToHex(base.map((v, i) => v + (towards[i] - v) * mix));
      if (contrastRatio(candidate, bg) >= target) return { color: candidate, adjusted: true };
    }
    return { color: rgbToHex(towards), adjusted: true };
  }
  const rgba = (hex, alpha) => `rgba(${hexToRgb(hex).join(',')},${alpha})`;

  function effectiveTheme(p = prefs) {
    if (p.theme === 'system') {
      const light = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: light)').matches;
      return light ? 'light' : 'dark';
    }
    return p.theme === 'light' ? 'light' : 'dark';
  }

  /** Couleur d’accent effective (preset ou personnalisée), corrigée pour le contraste AA du thème. */
  function resolveAccent(p = prefs, theme = effectiveTheme(p)) {
    const preset = ACCENT_PRESETS.find((x) => x.id === p.accent);
    const raw = preset ? preset[theme] : (HEX_RE.test(p.accent) ? p.accent : ACCENT_PRESETS[0][theme]);
    const fixed = ensureContrast(raw, THEME_BG[theme]);
    return { ...fixed, requested: raw.toUpperCase(), ratio: contrastRatio(fixed.color, THEME_BG[theme]) };
  }

  function reducedMotionWanted(p = prefs) {
    if (p.motion === 'reduced') return true;
    if (p.motion === 'full') return false;
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  let refreshTimer = null;
  /** Applique les préférences au document (variables CSS + attributs), sans rechargement. */
  function applyPreferences() {
    const html = document.documentElement;
    const theme = effectiveTheme();
    if (typeof applyTheme === 'function') applyTheme(theme);
    else html.setAttribute('data-theme', theme);
    const accent = resolveAccent(prefs, theme).color;
    const [up, down] = MARKET_PALETTES[prefs.market][theme];
    const style = html.style;
    if (style && typeof style.setProperty === 'function') {
      style.setProperty('--accent', accent);
      style.setProperty('--accent-soft', rgba(accent, theme === 'dark' ? 0.14 : 0.12));
      style.setProperty('--accent-line', rgba(accent, theme === 'dark' ? 0.42 : 0.45));
      style.setProperty('--accent-glow', rgba(accent, 0.22));
      style.setProperty('--viz-band', rgba(accent, 0.12));
      style.setProperty('--up', up);
      style.setProperty('--up-soft', rgba(up, 0.12));
      style.setProperty('--down', down);
      style.setProperty('--down-soft', rgba(down, 0.12));
      const radius = { square: ['0', '0', '0'], standard: ['2px', '3px', '4px'], round: ['5px', '8px', '12px'] }[prefs.radius];
      style.setProperty('--r-sm', radius[0]);
      style.setProperty('--r-md', radius[1]);
      style.setProperty('--r-lg', radius[2]);
      style.setProperty('--side-w', { narrow: '208px', standard: '232px', wide: '264px' }[prefs.sidebar]);
      style.setProperty('--font-scale', String(Number(prefs.fontScale) / 100));
    }
    // Application de bureau : les boutons de la fenêtre prennent les teintes de l'en-tête.
    if (window.aegisDesktop) {
      const css = getComputedStyle(html);
      window.aegisDesktop.update({ chrome: { color: css.getPropertyValue('--bg-void').trim(), symbolColor: css.getPropertyValue('--text-mid').trim() } });
    }
    html.setAttribute('data-density', prefs.density);
    html.setAttribute('data-font', prefs.font);
    html.setAttribute('data-width', prefs.width);
    html.setAttribute('data-motion-pref', reducedMotionWanted() ? 'reduced' : 'full');
    if (refreshTimer && typeof clearInterval === 'function') clearInterval(refreshTimer);
    refreshTimer = null;
    const every = Number(prefs.refresh);
    if (every > 0 && typeof setInterval === 'function') {
      refreshTimer = setInterval(() => {
        if (document.hidden) return;
        refreshHealth().catch(() => {});
        if (typeof refreshSessionBadge === 'function') refreshSessionBadge();
      }, every * 1000);
    }
  }

  // Le thème « système » suit les changements du système d’exploitation en direct.
  if (typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    if (mq && typeof mq.addEventListener === 'function') mq.addEventListener('change', () => { if (prefs.theme === 'system') applyPreferences(); });
  }
