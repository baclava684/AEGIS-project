/**
 * Shell HTML du terminal web : structure, styles et configuration injectée.
 * Le comportement vit dans `src/web/appClient.js` (servi sous /app.js), les textes dans un fichier par langue, que /start.js choisit : aucun script inline,
 * ce qui permet une CSP stricte `script-src 'self' 'nonce-…'`.
 */
import { DEFAULT_LOCALE, normalizeLocale, translate } from './i18n.js';
import { BRAND_COLORS, BRAND_NAME, markSvg } from './brand.js';
import { renderNavigation } from './navigation.js';
import { PUBLISHERS } from '../sourceNames.js';
import { APP_CSS } from './styles.js';
import { pageFileAddress } from './pageFiles.js';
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

export function renderLiveAppHtml({ initialRoute = '/', nonce = '', themeDefault = 'dark', locale = DEFAULT_LOCALE, siteUrl = '', timezone = 'Europe/Paris' } = {}) {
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
  const bootConfig = JSON.stringify({ initialRoute, themeDefault: theme, locale: normalizedLocale, brandName: BRAND_NAME, publishers: PUBLISHERS, timezone, chartLib: vendorAssetPath('lightweight-charts') }).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="${htmlLang}" data-theme="${theme}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${tr('app.title', { brand: BRAND_NAME })}</title>
  <meta name="description" content="${tr('app.description')}">${seoTags}
  <meta name="color-scheme" content="dark light">
  <link rel="icon" href="/favicon.svg?v=4" type="image/svg+xml">
  <link rel="icon" href="/favicon.ico?v=4" sizes="any">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png?v=4">
  <link rel="manifest" href="/manifest.webmanifest?v=4">
  <meta name="theme-color" content="${BRAND_COLORS.dark.bg}" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="${BRAND_COLORS.light.bg}" media="(prefers-color-scheme: light)">
  <meta property="og:image" content="/icon-512.png?v=4">
  <link rel="preload" href="${pageFileAddress('/app.js')}" as="script">
  <style${nonceAttr}>${APP_CSS}  </style>
</head>
<body>
  <a href="#app-main" class="u-skip" data-i18n="common.skip">${tr('common.skip')}</a>

  <header class="c-header">
    <div class="l-wrap c-header__inner">
      <button type="button" class="c-burger" id="nav-burger" aria-expanded="false" aria-controls="app-side" data-i18n-aria="nav.menu" aria-label="${tr('nav.menu')}"><i></i><i></i><i></i></button>
      <a href="/" class="c-brand" data-link>
        ${markSvg({ className: 'c-brand__logo' })}
        <span>${BRAND_NAME}</span>
      </a>
      <div class="c-crumb" id="crumb" aria-hidden="true"></div>
      <div class="c-header__tools">
        <button type="button" class="c-find" id="nav-find" aria-haspopup="dialog" aria-keyshortcuts="Control+K"><span data-i18n="nav.find">${tr('nav.find')}</span><kbd>Ctrl K</kbd></button>
        <span class="c-mode"><span class="c-kind c-kind--simulated" data-i18n="common.simulationOnly">${tr('common.simulationOnly')}</span></span>
        <a href="/admin" data-link class="c-session" id="session-badge">${tr('common.loading')}</a>
      </div>
    </div>
  </header>

  <div class="c-degraded-banner" id="degraded-banner" role="alert" hidden>
    <div class="l-wrap" id="degraded-banner-text"></div>
  </div>

  <div class="l-shell">
    <aside class="c-side" id="app-side">
      <nav class="c-nav" data-i18n-aria="common.mainNav" aria-label="${tr('common.mainNav')}" id="main-nav">
        ${renderNavigation(tr, initialRoute)}
      </nav>
    </aside>
    <div class="l-content">
  <main id="app-main" class="l-wrap l-main" tabindex="-1">
    ${initialRoute === '/404'
      ? `<div style="display:grid;gap:16px;max-width:60ch;"><span class="t-micro">${tr('notfound.kicker')}</span><h1>${tr('notfound.title')}</h1><p>${tr('notfound.body')}</p><div><a href="/" class="c-btn c-btn--primary">${tr('notfound.back')}</a></div></div>`
      : `<p class="t-micro">${tr('common.loadingTerminal')}</p>`}
  </main>

  <div id="app-splash" class="c-splash" role="status" aria-label="${tr('app.splashAria', { brand: BRAND_NAME })}" aria-live="polite">
    <div class="c-splash__inner">
      ${markSvg({ className: 'c-splash__mark' })}
      <div class="c-splash__text">
        <div class="c-splash__brand">${BRAND_NAME}</div>
        <div class="c-splash__msg">${tr('common.loadingTerminal')}</div>
      </div>
    </div>
  </div>

    </div>
  </div>

  <footer class="c-footer">
    <div id="footer-health" class="c-status c-status--ok"><span class="c-status__dot"></span>${tr('common.healthChecking')}</div>
    <span class="c-footer__note" data-i18n="common.notAdvice">${tr('common.notAdvice')}</span>
    <a href="/aegis.html" data-i18n="nav.landing">${tr('nav.landing')}</a>
  </footer>

  <script type="application/json" id="app-config">${bootConfig}</script>
  <script${nonceAttr} src="${pageFileAddress('/start.js')}" data-app="${pageFileAddress('/app.js')}" data-en="${pageFileAddress('/texts.en.js')}" data-fr="${pageFileAddress('/texts.fr-FR.js')}" defer></script>
</body>
</html>`;
}
