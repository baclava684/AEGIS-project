-- Documents publics : ne pas confondre patrimoine, intérêts et opérations.
CREATE TABLE political_disclosures (
  id TEXT PRIMARY KEY,
  is_current INTEGER NOT NULL DEFAULT 1 CHECK(is_current IN (0,1)),
  source TEXT NOT NULL CHECK(source IN ('hatvp','house_clerk','senate_efd')),
  source_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  person_name TEXT NOT NULL,
  country TEXT NOT NULL CHECK(country IN ('FR','US')),
  role TEXT,
  document_type TEXT NOT NULL,
  record_kind TEXT NOT NULL CHECK(record_kind IN ('document','transaction')),
  ticker TEXT,
  asset_name TEXT,
  transaction_type TEXT,
  transaction_date TEXT,
  filing_date TEXT,
  publication_date TEXT,
  amount_min REAL,
  amount_max REAL,
  currency TEXT,
  source_url TEXT NOT NULL,
  verification_status TEXT NOT NULL CHECK(verification_status IN ('official_catalog','human_reviewed')),
  provenance_hash TEXT NOT NULL,
  retrieved_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(source, source_id)
);
CREATE INDEX idx_political_person ON political_disclosures(person_id, publication_date DESC);
CREATE INDEX idx_political_ticker ON political_disclosures(ticker, transaction_date DESC);
