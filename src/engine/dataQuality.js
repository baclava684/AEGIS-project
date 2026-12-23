import { isEligibleIntelligenceSource } from './sourcePolicy.js';
import { isDemoSource } from './marketQuotes.js';

/**
 * Qualité et provenance des données locales (cahier des charges §5.1, « Données et intégrations »).
 * Compte, par jeu de données, les lignes éligibles et exclues (démonstration, « unverified: », source vide),
 * la date la plus récente des lignes éligibles et les principales sources. Lecture seule ; aucune donnée
 * personnelle (noms de déclarants) n'est exposée, seulement des comptes et des noms de source.
 */
const DATASETS = Object.freeze([
  { id: 'quotes', table: 'quotes_daily', date: 'date', label: 'Daily prices' },
  { id: 'dividends', table: 'dividends', date: 'ex_date', label: 'Dividends' },
  { id: 'earnings', table: 'earnings', date: 'date_publication', label: 'Earnings' },
  { id: 'news', table: 'news', date: 'date', label: 'News' },
  { id: 'insider', table: 'insider_transactions', date: 'filing_date', label: 'Insiders (SEC Form 4)' },
  { id: 'amf_bdif', table: 'regulatory_filings', date: 'COALESCE(publication_date, information_date)', label: 'FR insiders (AMF BDIF)' },
  { id: 'political', table: 'political_disclosures', date: 'COALESCE(publication_date, filing_date)', label: 'Political disclosures' },
]);

export function summarizeDataQuality(db) {
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
  const datasets = DATASETS.filter((d) => tables.has(d.table)).map((d) => {
    // One pass over the table: whether a row is eligible depends on its source only, and there are few of them.
    const sources = db.prepare(`SELECT source, COUNT(*) AS n, MAX(${d.date}) AS latest FROM ${d.table} GROUP BY source ORDER BY n DESC, source`).all()
      .map((r) => ({ ...r, eligible: isEligibleIntelligenceSource(r.source) }));
    let total = 0;
    let eligible = 0;
    let latest = null;
    let demo = 0;
    let unverified = 0;
    let blank = 0;
    for (const r of sources) {
      total += r.n;
      if (r.eligible) {
        eligible += r.n;
        if (r.latest !== null && (latest === null || r.latest > latest)) latest = r.latest;
      } else if (isDemoSource(r.source)) demo += r.n;
      else if (/^unverified:/i.test(String(r.source || '').trim())) unverified += r.n;
      else blank += r.n;
    }
    return {
      id: d.id, label: d.label, total, eligible,
      excluded: { demo, unverified, blank_or_other: blank },
      latest_eligible_date: latest,
      top_sources: sources.slice(0, 6).map((s) => ({ source: s.source, rows: s.n, eligible: s.eligible })),
    };
  });
  return {
    generated_at: new Date().toISOString(),
    datasets,
    policy: 'exclude_marked_demo_unverified_or_blank_v1',
    notes: [
      'Eligible means “without an exclusion marker”, not “certified”: provenance still needs to be checked source by source.',
      'Dates are those of the data (price, ex-date, publication, filing), not collection dates.',
    ],
  };
}
