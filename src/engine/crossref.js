import { registerSourcePolicy } from './sourcePolicy.js';
import { isValidCivilDate } from './marketQuotes.js';

/** Co-occurrences documentées, sans causalité, sans score prédictif, sans modifier le pipeline. */
export function crossReference(db, ticker, { asOf = new Date().toISOString().slice(0, 10), days = 90, limit = 100 } = {}) {
  ticker = String(ticker).toUpperCase();
  if (!/^[A-Z0-9.^_-]{1,24}$/.test(ticker) || !isValidCivilDate(asOf) || !Number.isInteger(days) || days < 1 || days > 366 || !Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Paramètres de croisement invalides.');
  registerSourcePolicy(db);
  const from = new Date(`${asOf}T00:00:00Z`); from.setUTCDate(from.getUTCDate() - days);
  const fromDate = from.toISOString().slice(0,10);
  const insider = db.prepare(`SELECT * FROM insider_transactions WHERE ticker=? AND filing_date BETWEEN ? AND ? AND meridien_source_eligible(source)=1 ORDER BY filing_date DESC,id DESC LIMIT ?`).all(ticker, fromDate, asOf, limit + 1);
  // La disponibilité est basée sur publication/dépôt, jamais sur la date d’opération seule.
  const political = db.prepare(`SELECT * FROM political_disclosures WHERE ticker=? AND is_current=1 AND record_kind='transaction'
    AND COALESCE(publication_date,filing_date) BETWEEN ? AND ? ORDER BY COALESCE(publication_date,filing_date) DESC,id LIMIT ?`).all(ticker, fromDate, asOf, limit + 1);
  const news = db.prepare(`SELECT n.* FROM news n WHERE substr(n.date,1,10) BETWEEN ? AND ?
    AND json_valid(n.tickers_json) AND EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(n.tickers_json) THEN n.tickers_json ELSE '[]' END) j WHERE upper(j.value)=?)
    AND meridien_source_eligible(n.source)=1
    ORDER BY n.date DESC,n.id LIMIT ?`).all(fromDate, asOf, ticker, limit + 1);
  const hasRegTable = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='regulatory_filings'").get());
  const amf = hasRegTable
    ? db.prepare(`SELECT id, source, source_id, issuer_name, document_type, publication_date, information_date, document_url, language, retrieved_at, created_at
        FROM regulatory_filings WHERE ticker=? AND source='amf_bdif'
        AND COALESCE(publication_date, information_date) BETWEEN ? AND ?
        ORDER BY COALESCE(publication_date, information_date) DESC, id DESC LIMIT ?`).all(ticker, fromDate, asOf, limit + 1)
    : [];
  const entries = [
    ...insider.slice(0,limit).map((r) => ({ type: 'insider', id: String(r.id), label: `${r.reporting_owner_name} · ${r.transaction_code}`, event_date: r.transaction_date, disclosed_at: r.filing_date, retrieved_at: r.retrieved_at, stored_at: r.created_at, accepted_at: r.accepted_at, form_type: r.form_type, retrieval_basis: r.retrieved_at ? 'xml_retrieved_at' : 'unknown', source: r.source, source_url: r.filing_url, accession: r.accession_number, instrument_type: r.instrument_type })),
    ...amf.slice(0,limit).map((r) => ({ type: 'amf_bdif', id: r.id, label: `${r.issuer_name} · ${r.document_type}${r.language ? ` (${r.language})` : ''}`, event_date: r.information_date, disclosed_at: r.publication_date || r.information_date, retrieved_at: r.retrieved_at, stored_at: r.created_at, accepted_at: null, form_type: r.document_type, retrieval_basis: r.retrieved_at ? 'amf_api_retrieved_at' : 'unknown', source: r.source, source_url: r.document_url, accession: r.source_id })),
    ...political.slice(0,limit).map((r) => ({ type: 'political', id: r.id, label: `${r.person_name} · ${r.transaction_type}`, event_date: r.transaction_date, disclosed_at: r.publication_date || r.filing_date, retrieved_at: r.retrieved_at, stored_at: r.created_at, accepted_at: null, form_type: null, retrieval_basis: 'disclosure_retrieved_at', source: r.source, source_url: r.source_url, verification: r.verification_status })),
    ...news.slice(0,limit).map((r) => ({ type: 'news', id: r.id, label: r.title, event_date: null, disclosed_at: r.date, retrieved_at: null, stored_at: r.created, accepted_at: null, form_type: null, retrieval_basis: 'unknown', source: r.source, source_url: r.url })),
  ].sort((a,b) => b.disclosed_at.localeCompare(a.disclosed_at) || a.type.localeCompare(b.type));
  const types = new Set(entries.map((r) => r.type));
  // Un nombre de lignes n'est pas un nombre de sources indépendantes.
  return {
    ticker, from_date: fromDate, as_of: asOf, days, entries,
    coverage: { insider: Math.min(insider.length,limit), amf_bdif: Math.min(amf.length,limit), political: Math.min(political.length,limit), news: Math.min(news.length,limit), truncated: [insider, amf, political, news].some((rows) => rows.length > limit), matched_types: types.size, independent_sources_verified: false, source_policy:'exclude_marked_demo_unverified_or_blank_v1' },
    interpretation: { kind: 'descriptive_cooccurrence', predictive_score: null, causal_claim: false, ai_generated: false },
    warnings: ['Co-occurrence documentaire, pas confirmation indépendante ni conseil financier.', 'Une source sans marqueur de démonstration ou de rejet n’est pas pour autant certifiée ou validée indépendamment.', 'Le catalogue HATVP ne fournit aucune correspondance ticker ; il est exclu de ce rapprochement.', 'Dépôts amendés et co-déclarants non consolidés ; ne pas additionner les lignes.', 'Une date d’insertion locale ne remplace pas une heure de récupération ; les récupérations inconnues restent null.', 'L’acceptation SEC n’atteste pas une publication instantanée et ne remplace pas la date de dépôt utilisée pour cette chronologie.', 'Les données disponibles aujourd’hui ne constituent pas une base point-in-time historique : aucune utilisation en backtest.'],
  };
}
