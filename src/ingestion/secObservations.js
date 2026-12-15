import { isValidCivilDate } from '../engine/marketQuotes.js';
import { normalizeSecTimestamp, normalizeSecForm } from './secMetadata.js';

/** Historique append-only de passages ; les relectures ne sautent jamais un dépôt. */
export function persistSecObservations(db, observations) {
  if (!Array.isArray(observations)) throw new Error('Invalid SEC observations.');
  const stmt=db.prepare(`INSERT INTO sec_filing_observations
    (attempt_id,accession_number,cik,ticker,form_type,filing_date,accepted_at,observed_at,retrieved_at,filing_url,status,error_code,row_count)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(attempt_id,accession_number,cik) DO NOTHING`);
  for (const row of observations) {
    if (!row || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(row.attempt_id) || !/^\d{10}-\d{2}-\d{6}$/.test(row.accession_number)
      || !/^\d{1,10}$/.test(row.cik) || typeof row.ticker !== 'string' || !/^[A-Za-z0-9.^_-]{1,24}$/.test(row.ticker)
      || !isValidCivilDate(row.filing_date) || !row.observed_at || !row.form_type) throw new Error('Invalid SEC observation.');
    if (row.filing_url !== null) {
      const url=new URL(row.filing_url);
      const prefix=`/Archives/edgar/data/${Number(row.cik)}/${row.accession_number.replace(/-/g,'')}/`;
      if (url.origin !== 'https://www.sec.gov' || url.username || url.password || url.search || url.hash || !url.pathname.startsWith(prefix) || !/^[\w.-]+\.xml$/i.test(url.pathname.slice(prefix.length))) throw new Error('Invalid SEC observation URL.');
    }
    stmt.run(row.attempt_id,row.accession_number,row.cik,row.ticker,normalizeSecForm(row.form_type),row.filing_date,
      normalizeSecTimestamp(row.accepted_at),normalizeSecTimestamp(row.observed_at),normalizeSecTimestamp(row.retrieved_at),row.filing_url,
      row.status,row.error_code,row.row_count);
  }
}
