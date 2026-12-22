/**
 * Architecture de navigation du terminal : sept catégories, une seule liste.
 * La coque (`appHtml.js`) en déduit la barre latérale ; chaque page réelle y figure une fois et une seule.
 * Tracés d'icônes : grille de 20, trait de 1,5, sans remplissage, dérivés de la géométrie du symbole.
 */
export const NAV_GROUPS = Object.freeze([
  { id: 'centre', label: 'nav.g.command', icon: 'M3 3.5H9V9.5H3ZM11.5 3.5H17V7H11.5ZM11.5 9.5H17V16.5H11.5ZM3 12H9V16.5H3Z',
    items: [['/', 'nav.dashboard'], ['/status', 'nav.status'], ['/alertes', 'nav.alerts', 'nav-alerts-link']] },
  { id: 'intelligence', label: 'nav.g.intelligence', icon: 'M3 10C5.2 6.2 7.5 4.5 10 4.5S14.8 6.2 17 10C14.8 13.8 12.5 15.5 10 15.5S5.2 13.8 3 10ZM10 7.5V12.5M7.5 10H12.5',
    items: [['/analyses', 'nav.companies'], ['/calendrier', 'nav.calendar'], ['/dividendes', 'nav.dividends'], ['/insider', 'nav.insider'], ['/politique', 'nav.political'],
      ['/cross-ref', 'nav.crossref'], ['/discord', 'nav.discordSub'], ['/rapports', 'nav.reports'], ['/journal', 'nav.journal'], ['/assistant', 'nav.assistantSub']] },
  { id: 'recherche', label: 'nav.g.quant', icon: 'M3 16.5H17M4.5 13L8 9L11 11.5L16 5M16 5H12.8M16 5V8.2',
    items: [['/marche', 'nav.market'], ['/movers', 'nav.movers'], ['/previsions', 'nav.forecasts'], ['/registre', 'nav.trackRecord'], ['/modeles', 'nav.models'], ['/recherche', 'nav.researchLab'], ['/methode', 'nav.method']] },
  { id: 'portefeuille', label: 'nav.g.portfolio', icon: 'M10 3V10H17A7 7 0 1 1 10 3ZM12.5 3.4A7 7 0 0 1 16.6 7.5H12.5Z',
    items: [['/portefeuille', 'nav.portfolio'], ['/portefeuille/exposition', 'nav.exposure']] },
  { id: 'laboratoire', label: 'nav.g.trading', icon: 'M6 3V5.5M6 12.5V17M4 5.5H8V12.5H4ZM14 3V8M14 14.5V17M12 8H16V14.5H12Z',
    items: [['/decisions', 'nav.decisions'], ['/recommandations', 'nav.recommendations'], ['/strategies', 'nav.strategies'], ['/simulation', 'nav.simulation']] },
  { id: 'risque', label: 'nav.g.risk', icon: 'M10 2.8L16.5 5.2V10C16.5 13.6 14 16 10 17.4C6 16 3.5 13.6 3.5 10V5.2ZM10 7V10.5M10 13V13.2',
    items: [['/risque', 'nav.risk'], ['/risque/resistance', 'nav.stress'], ['/risque/politique', 'nav.policy']] },
  { id: 'systeme', label: 'nav.g.system', icon: 'M3 5.5H11M14.5 5.5H17M3 10H5.5M9 10H17M3 14.5H11M14.5 14.5H17M11 3.8V7.2H14.5V3.8ZM5.5 8.3V11.7H9V8.3ZM11 12.8V16.2H14.5V12.8Z',
    items: [['/donnees', 'nav.data'], ['/operations', 'nav.operations'], ['/admin', 'nav.adminConsole'], ['/acces', 'nav.access'], ['/settings', 'nav.settings'], ['/styleguide', 'nav.styleguide']] },
]);

const icon = (d) => `<svg class="c-nav__icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="${d}"/></svg>`;

/** Barre latérale : seules les catégories sont visibles, la catégorie de la page demandée est dépliée dès le HTML. */
export function renderNavigation(tr, initialRoute = '/') {
  const owner = initialRoute === '/' ? null : NAV_GROUPS.flatMap((g) => g.items.map(([href]) => [href, g.id]))
    .filter(([href]) => href !== '/' && (initialRoute === href || initialRoute.startsWith(`${href}/`))).sort((a, b) => b[0].length - a[0].length)[0]?.[1];
  return NAV_GROUPS.map((g) => {
    const open = g.id === owner;
    return `<section class="c-nav__group${open ? ' is-open' : ''}" id="nav-menu-${g.id}">
          <button type="button" class="c-nav__toggle" id="nav-h-${g.id}" aria-expanded="${open}" aria-controls="nav-items-${g.id}">${icon(g.icon)}<span data-i18n="${g.label}">${tr(g.label)}</span></button>
          <div class="c-nav__items" id="nav-items-${g.id}" role="group" aria-labelledby="nav-h-${g.id}"><div>
            ${g.items.map(([href, key, id]) => `<a href="${href}" data-link data-i18n="${key}"${id ? ` id="${id}"` : ''}>${tr(key)}</a>`).join('\n            ')}
          </div></div>
        </section>`;
  }).join('\n        ');
}
