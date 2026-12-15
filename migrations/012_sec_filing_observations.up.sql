-- Observations par passage : un état n’atteste jamais la couverture du marché.
CREATE TABLE sec_filing_observations (
  attempt_id TEXT NOT NULL,
  accession_number TEXT NOT NULL,
  cik TEXT NOT NULL,
  ticker TEXT NOT NULL,
  form_type TEXT NOT NULL CHECK(form_type IN ('4','4/A')),
  filing_date TEXT NOT NULL,
  accepted_at TEXT,
  observed_at TEXT NOT NULL,
  retrieved_at TEXT,
  filing_url TEXT,
  status TEXT NOT NULL CHECK(status IN ('discovered','fetch_failed','parse_failed','no_usable_rows','parsed')),
  error_code TEXT CHECK(error_code IN ('SEC_FETCH_FAILED','SEC_PARSE_FAILED','SEC_BUDGET_EXHAUSTED')),
  row_count INTEGER CHECK(row_count >= 0),
  PRIMARY KEY(attempt_id,accession_number,cik),
  CHECK((status IN ('parsed','no_usable_rows','parse_failed') AND retrieved_at IS NOT NULL AND filing_url IS NOT NULL) OR (status IN ('discovered','fetch_failed') AND retrieved_at IS NULL AND filing_url IS NULL)),
  CHECK((status IN ('discovered','parsed','no_usable_rows') AND error_code IS NULL) OR (status = 'fetch_failed' AND error_code IN ('SEC_FETCH_FAILED','SEC_BUDGET_EXHAUSTED')) OR (status = 'parse_failed' AND error_code IN ('SEC_PARSE_FAILED','SEC_BUDGET_EXHAUSTED'))),
  CHECK(status NOT IN ('fetch_failed','parse_failed') OR error_code IS NOT NULL),
  CHECK(status NOT IN ('parsed','no_usable_rows') OR row_count IS NOT NULL),
  CHECK((status = 'parsed' AND row_count > 0) OR (status = 'no_usable_rows' AND row_count = 0) OR (status NOT IN ('parsed','no_usable_rows') AND row_count IS NULL))
);
CREATE INDEX idx_sec_observations_accession ON sec_filing_observations(accession_number,cik,observed_at);
