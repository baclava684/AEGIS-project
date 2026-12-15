-- Travail durable avant requête XML ; aucun état ici ne certifie une transaction.
CREATE TABLE sec_filing_queue (
  cik TEXT NOT NULL,
  accession_number TEXT NOT NULL,
  ticker TEXT NOT NULL,
  filing_date TEXT NOT NULL,
  form_type TEXT NOT NULL CHECK(form_type IN ('4','4/A')),
  accepted_at TEXT,
  primary_document TEXT,
  queued_at TEXT NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count>=0),
  failure_count INTEGER NOT NULL DEFAULT 0 CHECK(failure_count>=0),
  last_attempt_id TEXT,
  last_attempt_at TEXT,
  last_error_code TEXT CHECK(last_error_code IN ('SEC_FETCH_FAILED','SEC_PARSE_FAILED','SEC_BUDGET_EXHAUSTED')),
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','needs_review')),
  PRIMARY KEY(cik,accession_number)
);
CREATE INDEX idx_sec_queue_ticker ON sec_filing_queue(ticker,state,queued_at);
