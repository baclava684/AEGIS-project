import { latestDividend } from '../dividends.js';
import { isDemoSource, isUntrustedSource } from '../marketQuotes.js';
import { latestMacros } from '../macroSnapshot.js';
import { LATEST_PERIOD_FIRST } from '../yearBefore.js';

/** ÉTAGE 3, lecture : données de support connues à l'instant de l'analyse (jamais une ligne créée ou publiée après). */
export function loadInputs(db, run, { reference, quotes }) {
  const { ticker, company, today, nowIso, regime } = run;
  const weightRows = db.prepare('SELECT * FROM layer_weights WHERE regime = ?').all(regime);
  // Huit dernières publications point-in-time
  // (mêmes prédicats d'attestation) : la plus récente pilote la couche, le
  // reste alimente le diagnostic de tendance fondamentale (ADR-010).
  const earningsHistory = db.prepare(`SELECT * FROM earnings WHERE ticker = ? AND date_publication <= ? AND julianday(created) <= julianday(?) ${LATEST_PERIOD_FIRST} LIMIT 8`).all(ticker, today, nowIso);
  const latestEarn = earningsHistory[0] ?? null;
  const latestDiv = latestDividend(db, ticker, run);
  const allMacros = latestMacros(db, nowIso);
  // Filtre société/secteur AVANT la limite : sinon, avec un volume réel d'actualités, les dépêches
  // d'autres titres évinçaient celles du titre analysé.
  const recentNews = db.prepare(`SELECT * FROM news WHERE date <= ? AND julianday(created) <= julianday(?)
      AND (EXISTS (SELECT 1 FROM json_each(news.tickers_json) WHERE value = ?) OR EXISTS (SELECT 1 FROM json_each(news.sectors_json) WHERE value = ?))
      ORDER BY date DESC LIMIT 40`).all(today, nowIso, ticker, company.sector).filter((n) => {
    const ts = JSON.parse(n.tickers_json || '[]');
    const ss = JSON.parse(n.sectors_json || '[]');
    return ts.includes(ticker) || ss.includes(company.sector);
  });
  // Comptage de métadonnées de comparaison uniquement : aucun score sectoriel
  // n'est calculé à partir de cette liste (ADR-013).
  const sectorPeers = db.prepare('SELECT ticker FROM companies WHERE sector = ?').all(company.sector);
  const discordFcs = db.prepare(`
      SELECT df.*, c.shrunk_score, c.reliability_tier, c.layer_weight, c.n_resolved
      FROM discord_forecasts df
      LEFT JOIN contributors c ON c.handle = df.author
      WHERE df.ticker = ? AND df.status = 'open'
    `).all(ticker);
  const rows = [company, reference, latestEarn, latestDiv, ...weightRows, ...allMacros, ...recentNews, ...quotes].filter(Boolean);
  return {
    weightRows, earningsHistory, latestEarn, latestDiv, allMacros, recentNews, sectorPeers, discordFcs,
    demoInputs: rows.some((row) => isDemoSource(row.source)),
    untrustedInputs: rows.some((row) => isUntrustedSource(row.source) && !isDemoSource(row.source)),
  };
}

/** Among what is missing, what makes the prices or their history unreliable, as opposed to a layer of information that no source gave. */
export const UNRELIABLE_DATA = new Set(['volatilite', 'cours_reference_non_atteste', 'historique_insuffisant', 'donnees_demo', 'provenance_a_verifier']);

/** Ce qui manque avant même d'évaluer les couches ; chaque manque reste écrit dans la prévision. */
export function initialMissingLayers(forceDegradedLayers, { marketFeatures, referenceVerified }, { demoInputs, untrustedInputs }) {
  const missing = [...forceDegradedLayers];
  const absent = [
    [!marketFeatures.volatility.measured, 'volatilite'],
    [!referenceVerified, 'cours_reference_non_atteste'],
    [marketFeatures.quality.status === 'insufficient', 'historique_insuffisant'],
    [demoInputs, 'donnees_demo'],
    [untrustedInputs, 'provenance_a_verifier'],
  ];
  for (const [applies, layer] of absent) if (applies && !missing.includes(layer)) missing.push(layer);
  return missing;
}
