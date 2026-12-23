import crypto from 'node:crypto';
import { etagOf } from '../http/body.js';
import { sendText } from '../http/responses.js';
import { renderLiveAppHtml } from '../web/appHtml.js';

const appCsp = (nonce) => `default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'`;

/** Routes servies par le shell SPA. Tout autre GET renvoie un vrai 404 (au lieu du tableau de bord). */
const SPA_ROUTES = [
  /^\/$/,
  /^\/marche$/,
  /^\/decisions$/,
  /^\/decisions\/[A-Za-z0-9._%^-]+$/,
  /^\/portefeuille(\/exposition)?$/,
  /^\/simulation$/,
  /^\/risque(\/(resistance|politique))?$/,
  /^\/modeles$/,
  /^\/analyses$/,
  /^\/analyses\/[A-Za-z0-9._%+-]+$/,
  /^\/previsions$/,
  /^\/registre$/,
  /^\/recommandations$/,
  /^\/strategies$/,
  /^\/calendrier$/,
  /^\/recherche$/,
  /^\/politique$/,
  /^\/politique\/person\/[A-Za-z0-9._%:-]+$/,
  /^\/cross-ref\/[A-Za-z0-9._%^-]+$/,
  /^\/insider\/[A-Za-z0-9._%^-]+$/,
  /^\/movers$/,
  /^\/dividendes$/,
  /^\/alertes$/,
  /^\/assistant$/,
  /^\/donnees$/,
  /^\/cross-ref$/,
  /^\/insider$/,
  /^\/discord$/,
  /^\/rapports$/,
  /^\/journal$/,
  /^\/journal\/[a-z0-9-]+$/,
  /^\/methode$/,
  /^\/acces$/,
  /^\/styleguide$/,
  /^\/status$/,
  /^\/admin$/,
  /^\/settings$/,
  /^\/operations$/,
  /^\/parametres$/,
];

const NOINDEX_ROUTES = new Set(['/styleguide', '/status', '/admin', '/operations']);

/** Shell SPA rendu côté serveur : routes connues, CSP à nonce, 404 non indexé. */
export async function handle(c) {
  const { res, method, pathname, config } = c;
  if (method === 'GET') {
    const known = SPA_ROUTES.some((re) => re.test(pathname));
    const nonce = crypto.randomBytes(16).toString('base64');
    const html = renderLiveAppHtml({
      brandName: config.brandName,
      initialRoute: known ? pathname : '/404',
      nonce,
      themeDefault: config.themeDefault,
      locale: config.primaryLocale,
      timezone: config.timezone,
      // canonical/og:url uniquement sur les routes publiques indexables (pas 404 ni noindex).
      siteUrl: known && !NOINDEX_ROUTES.has(pathname) ? config.siteUrl : '',
    });
    // Each answer has its own nonce, a 304 too: the ETag is therefore the one of the page without it. The browser then joins the page it kept
    // to a new policy, which works because no program is written inside the page (tests/153).
    const headers = { 'Content-Security-Policy': appCsp(nonce), 'Cache-Control': 'no-cache' };
    if (!known) headers['X-Robots-Tag'] = 'noindex, nofollow';
    else if (NOINDEX_ROUTES.has(pathname)) headers['X-Robots-Tag'] = 'noindex, nofollow';
    return sendText(res, known ? 200 : 404, html, 'text/html; charset=utf-8', headers, { etag: etagOf(html.replaceAll(nonce, '')) });
  }
  return false;
}
