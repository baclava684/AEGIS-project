import { registerSourcePolicy } from './sourcePolicy.js';
import { isDemoSource } from './marketQuotes.js';

/**
 * Qualité et provenance des données locales (cahier des charges §5.1, « Données et intégrations »).
 * Compte, par jeu de données, les lignes éligibles et exclues (démonstration, « unverified: », source vide),
 * la date la plus récente des lignes éligibles et les principales sources. Lecture seule ; aucune donnée
 * personnelle (noms de déclarants) n'est exposée, seulement des comptes et des noms de source.
 */
const DATASETS = Object.freeze([
  { id: 'quotes', table: 'quotes_daily', date: 'date', label: 'Cours quotidiens' },
  { id: 'dividends', table: 'dividends', date: 'ex_date', label: 'Dividendes' },
  { id: 'earnings', table: 'earnings', date: 'date_publication', label: 'Résultats' },
  { id: 'news', table: 'news', date: 'date', label: 'Actualités' },
  { id: 'insider', table: 'insider_transactions', date: 'filing_date', label: 'Initiés (SEC Form 4)' },
  { id: 'amf_bdif', table: 'regulatory_filings', date: 'COALESCE(publication_date, information_date)', label: 'Initiés FR (AMF BDIF)' },
  { id: 'political', table: 'political_disclosures', date: 'COALESCE(publication_date, filing_date)', label: 'Déclarations politiques' },
]);

export function summarizeDataQuality(db) {
  registerSourcePolicy(db);
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
  const datasets = DATASETS.filter((d) => tables.has(d.table)).map((d) => {
    const totals = db.prepare(`SELECT COUNT(*) AS total, SUM(meridien_source_eligible(source)) AS eligible,
      MAX(CASE WHEN meridien_source_eligible(source) = 1 THEN ${d.date} END) AS latest_eligible FROM ${d.table}`).get();
    const sources = db.prepare(`SELECT source, COUNT(*) AS n, meridien_source_eligible(source) AS eligible FROM ${d.table}
      GROUP BY source ORDER BY n DESC, source LIMIT 6`).all();
    const excluded = db.prepare(`SELECT source, COUNT(*) AS n FROM ${d.table} WHERE meridien_source_eligible(source) = 0 GROUP BY source`).all();
    let demo = 0;
    let unverified = 0;
    let blank = 0;
    for (const r of excluded) {
      if (isDemoSource(r.source)) demo += r.n;
      else if (/^unverified:/i.test(String(r.source || '').trim())) unverified += r.n;
      else blank += r.n;
    }
    return {
      id: d.id, label: d.label, total: totals.total, eligible: totals.eligible ?? 0,
      excluded: { demo, unverified, blank_or_other: blank },
      latest_eligible_date: totals.latest_eligible ?? null,
      top_sources: sources.map((s) => ({ source: s.source, rows: s.n, eligible: s.eligible === 1 })),
    };
  });
  return {
    generated_at: new Date().toISOString(),
    datasets,
    policy: 'exclude_marked_demo_unverified_or_blank_v1',
    notes: [
      'Éligible signifie « sans marqueur d’exclusion », pas « certifié » : la provenance reste à vérifier source par source.',
      'Les dates sont celles des données (cours, ex-date, publication, dépôt), pas des dates de collecte.',
    ],
  };
}
