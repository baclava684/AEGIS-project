import { isValidCivilDate } from '../engine/marketQuotes.js';
import { normalizeSecTimestamp, normalizeSecForm } from './secMetadata.js';
import { rollBack } from '../db/transaction.js';

const journalError=()=>Object.assign(new Error('SEC durable journal unavailable.'),{code:'SEC_JOURNAL_FAILED'});
function durable(db,fn) {
  // RELEASE imbriqué ne rend pas durable : refuser une transaction appelante pendant le réseau.
  if(db.isTransaction)throw journalError();
  try {return fn();} catch {throw journalError();}
}
export function queueSecFilings(db,cik,ticker,filings) {
  return durable(db,()=>{
    if(!/^\d{1,10}$/.test(String(cik)) || !/^[A-Za-z0-9.^_-]{1,24}$/.test(ticker) || !Array.isArray(filings) || filings.length>5)throw journalError();
    const stmt=db.prepare(`INSERT INTO sec_filing_queue (cik,accession_number,ticker,filing_date,form_type,accepted_at,primary_document,queued_at)
      VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(cik,accession_number) DO NOTHING`);
    db.exec('BEGIN IMMEDIATE');
    try {
      for(const row of filings) {
        if(!/^\d{10}-\d{2}-\d{6}$/.test(row.accessionNumber) || !isValidCivilDate(row.filingDate) || !row.formType
          || (row.primaryDocument!==null && row.primaryDocument!==undefined && (typeof row.primaryDocument!=='string' || row.primaryDocument.length>512)))throw journalError();
        stmt.run(String(cik).padStart(10,'0'),row.accessionNumber,ticker,row.filingDate,normalizeSecForm(row.formType),normalizeSecTimestamp(row.acceptedAt),row.primaryDocument??null,new Date().toISOString());
      }
      db.exec('COMMIT');
    } catch(err) {rollBack(db);throw err;}
  });
}
export function pendingSecFilings(db,ticker) {
  return durable(db,()=>db.prepare(`SELECT * FROM sec_filing_queue WHERE ticker=? AND state='pending' ORDER BY queued_at,cik,accession_number LIMIT 5`).all(ticker));
}
export function secQueueNeedsReview(db,ticker) {
  return durable(db,()=>Boolean(db.prepare("SELECT 1 FROM sec_filing_queue WHERE ticker=? AND state='needs_review' LIMIT 1").get(ticker)));
}
export function startSecAttempt(db,row,attemptId) {
  durable(db,()=>{
    const result=db.prepare(`UPDATE sec_filing_queue SET attempt_count=attempt_count+1,last_attempt_id=?,last_attempt_at=?
      WHERE cik=? AND accession_number=? AND state='pending'`).run(attemptId,new Date().toISOString(),row.cik,row.accession_number);
    if(result.changes!==1)throw journalError();
  });
}
export function failSecAttempt(db,row,attemptId,errorCode) {
  durable(db,()=>{
    const result=db.prepare(`UPDATE sec_filing_queue SET failure_count=failure_count+1,last_error_code=?,
      state=CASE WHEN failure_count+1>=3 THEN 'needs_review' ELSE 'pending' END
      WHERE cik=? AND accession_number=? AND last_attempt_id=?`).run(errorCode,row.cik,row.accession_number,attemptId);
    if(result.changes!==1)throw journalError();
  });
}
/** Appelé SOUS le SAVEPOINT qui stocke les transactions et observations. */
export function acknowledgeSecFilings(db,observations,items) {
  const stmt=db.prepare(`DELETE FROM sec_filing_queue WHERE cik=? AND accession_number=? AND last_attempt_id=?`);
  const pending=db.prepare('SELECT 1 FROM sec_filing_queue WHERE cik=? AND accession_number=? AND last_attempt_id=?');
  const stored=db.prepare('SELECT 1 FROM insider_transactions WHERE accession_number=? AND reporting_owner_cik=? AND transaction_index=?');
  for(const row of observations) {
    if(!['parsed','no_usable_rows'].includes(row.status) || !pending.get(row.cik,row.accession_number,row.attempt_id))continue;
    if(row.status==='parsed') {
      const matching=(items||[]).filter((item)=>item.accession_number===row.accession_number && Number(item.cik)===Number(row.cik));
      if(matching.length!==row.row_count || matching.some((item)=>!stored.get(item.accession_number,item.reporting_owner_cik,item.transaction_index)))throw journalError();
    }
    stmt.run(row.cik,row.accession_number,row.attempt_id);
  }
}
