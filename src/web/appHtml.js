/**
 * Shell HTML du terminal web : structure, styles et configuration injectée.
 * Le comportement vit dans `src/web/appClient.js` (servi sous /app.js) : aucun script inline,
 * ce qui permet une CSP stricte `script-src 'self' 'nonce-…'`.
 */
import { DEFAULT_LOCALE, I18N_CATALOG, normalizeLocale, translate } from './i18n.js';
import { BRAND_COLORS, BRAND_NAME, markSvg } from './brand.js';
import { APP_CSS } from './styles.js';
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

export function renderLiveAppHtml({ brandName = BRAND_NAME, initialRoute = '/', nonce = '', themeDefault = 'dark', locale = DEFAULT_LOCALE, translations = I18N_CATALOG, siteUrl = '' } = {}) {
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
  <link rel="icon" href="/favicon.svg?v=3" type="image/svg+xml">
  <link rel="icon" href="/favicon.ico?v=3" sizes="any">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png?v=3">
  <link rel="manifest" href="/manifest.webmanifest?v=3">
  <meta name="theme-color" content="${BRAND_COLORS.dark.bg}" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="${BRAND_COLORS.light.bg}" media="(prefers-color-scheme: light)">
  <meta property="og:image" content="/icon-512.png?v=3">
  <style${nonceAttr}>${APP_CSS}  </style>
</head>
<body>
  <a href="#app-main" class="u-skip" data-i18n="common.skip">${tr('common.skip')}</a>

  <header class="c-header">
    <div class="l-wrap c-header__inner">
      <a href="/" class="c-brand" data-link>
        ${markSvg({ className: 'c-brand__logo' })}
        <span>${safeBrand}</span>
      </a>
      <div class="c-header__tools">
        <span class="c-mode"><span class="c-kind c-kind--simulated" data-i18n="common.simulationOnly">${tr('common.simulationOnly')}</span></span>
        <span class="c-chip c-chip--fait" id="session-badge">${tr('common.loading')}</span>
        <a href="/aegis.html" class="c-btn c-btn--ghost c-btn--sm" data-i18n="nav.landing">${tr('nav.landing')}</a>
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
        <section class="c-nav__group" id="nav-menu-pilotage" aria-labelledby="nav-h-pilotage">
          <h2 class="c-nav__heading" id="nav-h-pilotage" data-i18n="nav.pilot">${tr('nav.pilot')}</h2>
          <a href="/" data-link data-i18n="nav.dashboard">${tr('nav.dashboard')}</a>
          <a href="/marche" data-link data-i18n="nav.market">${tr('nav.market')}</a>
          <a href="/decisions" data-link data-i18n="nav.decisions">${tr('nav.decisions')}</a>
        </section>
        <section class="c-nav__group" id="nav-menu-analyses" aria-labelledby="nav-h-analyses">
          <h2 class="c-nav__heading" id="nav-h-analyses" data-i18n="nav.analyses">${tr('nav.analyses')}</h2>
          <a href="/analyses" data-link data-i18n="nav.companies">${tr('nav.companies')}</a>
          <a href="/previsions" data-link data-i18n="nav.forecasts">${tr('nav.forecasts')}</a>
          <a href="/registre" data-link data-i18n="nav.trackRecord" class="c-nav__sub">${tr('nav.trackRecord')}</a>
          <a href="/recommandations" data-link data-i18n="nav.recommendations">${tr('nav.recommendations')}</a>
          <a href="/strategies" data-link data-i18n="nav.strategies">${tr('nav.strategies')}</a>
          <a href="/calendrier" data-link data-i18n="nav.calendar">${tr('nav.calendar')}</a>
          <a href="/assistant" data-link data-i18n="nav.assistantSub">${tr('nav.assistantSub')}</a>
          <a href="/discord" data-link data-i18n="nav.discordSub">${tr('nav.discordSub')}</a>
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
        <section class="c-nav__group" id="nav-menu-simulation" aria-labelledby="nav-h-simulation">
          <h2 class="c-nav__heading" id="nav-h-simulation" data-i18n="nav.simRisk">${tr('nav.simRisk')}</h2>
          <a href="/simulation" data-link data-i18n="nav.simulation">${tr('nav.simulation')}</a>
          <a href="/risque" data-link data-i18n="nav.risk">${tr('nav.risk')}</a>
        </section>
        <section class="c-nav__group" id="nav-menu-recherche" aria-labelledby="nav-h-recherche">
          <h2 class="c-nav__heading" id="nav-h-recherche" data-i18n="nav.research">${tr('nav.research')}</h2>
          <a href="/modeles" data-link data-i18n="nav.models">${tr('nav.models')}</a>
          <a href="/recherche" data-link data-i18n="nav.researchLab">${tr('nav.researchLab')}</a>
          <a href="/rapports" data-link data-i18n="nav.reports">${tr('nav.reports')}</a>
          <a href="/journal" data-link data-i18n="nav.journal">${tr('nav.journal')}</a>
          <a href="/methode" data-link data-i18n="nav.method">${tr('nav.method')}</a>
        </section>
        <section class="c-nav__group" id="nav-menu-admin" aria-labelledby="nav-h-admin">
          <h2 class="c-nav__heading" id="nav-h-admin" data-i18n="nav.system">${tr('nav.system')}</h2>
          <a href="/status" data-link data-i18n="nav.status">${tr('nav.status')}</a>
          <a href="/donnees" data-link data-i18n="nav.data">${tr('nav.data')}</a>
          <a href="/operations" data-link data-i18n="nav.operations">${tr('nav.operations')}</a>
          <a href="/admin" data-link data-i18n="nav.adminConsole">${tr('nav.adminConsole')}</a>
          <a href="/acces" data-link data-i18n="nav.access">${tr('nav.access')}</a>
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
      ${markSvg({ className: 'c-splash__mark' })}
      <div class="c-splash__text">
        <div class="c-splash__brand">${safeBrand}</div>
        <div class="c-splash__msg">${tr('common.loadingTerminal')}</div>
      </div>
    </div>
  </div>

  <footer class="c-footer">
    <div class="l-wrap c-footer__inner">
      <div id="footer-health" class="c-status c-status--ok"><span class="c-status__dot"></span>${tr('common.healthChecking')}</div>
      <span data-i18n="common.notAdvice">${tr('common.notAdvice')}</span>
    </div>
  </footer>
    </div>
  </div>

  <script type="application/json" id="app-config">${bootConfig}</script>
  <script${nonceAttr} src="/app.js" defer></script>
</body>
</html>`;
}
