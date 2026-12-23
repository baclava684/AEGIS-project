// Tables contenant des données ou paramètres issus du jeu de démonstration.
const DEMO_TABLES = [
  'companies', 'quotes_daily', 'earnings', 'dividends', 'forecasts', 'recommendations',
  'strategies', 'strategy_runs', 'strategy_backtests', 'news', 'macro_signals',
  'discord_sources', 'contributors', 'discord_forecasts', 'weekly_reports', 'lessons', 'layer_weights', 'journal_posts',
];

/** Un inventaire conservateur : ne tente jamais d'effacer ou de convertir des données. */
export function countDemoRows(db) {
  return DEMO_TABLES.reduce((total, table) => total + db.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE source LIKE 'seed:%'`).get().c, 0);
}

/** Provenance incertaine après correction d'un ancien marquage trop large : revue humaine requise. */
export function countUnverifiedLegacyRows(db) {
  return DEMO_TABLES.reduce((total, table) => total + db.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE source LIKE 'unverified:legacy%'`).get().c, 0);
}

export const DEMO_PORTFOLIO_ID = 'ppf_demo';

/**
 * True while the database only holds the demo snapshot. Its decisions, portfolio and models describe a fixed past date:
 * recomputing them would replace them with refusals, because the engines never use demo prices.
 */
export function isDemoSnapshot(db) {
  return Boolean(db.prepare('SELECT 1 FROM paper_portfolios WHERE id = ?').get(DEMO_PORTFOLIO_ID))
    && !db.prepare("SELECT 1 FROM quotes_daily WHERE source NOT LIKE 'seed:%' LIMIT 1").get();
}
