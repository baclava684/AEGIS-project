-- Migration 008: Insider transactions (SEC Form 4)
-- Source: SEC EDGAR (free, official, no API key)
-- Stores corporate insider transactions (officers, directors, 10% owners)

CREATE TABLE IF NOT EXISTS insider_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transaction_index TEXT NOT NULL,
  instrument_type TEXT NOT NULL,
  cik TEXT NOT NULL,
  ticker TEXT,
  issuer_name TEXT NOT NULL,
  reporting_owner_cik TEXT NOT NULL,
  reporting_owner_name TEXT NOT NULL,
  officer_title TEXT,
  is_director INTEGER NOT NULL DEFAULT 0,
  is_officer INTEGER NOT NULL DEFAULT 0,
  is_ten_percent_owner INTEGER NOT NULL DEFAULT 0,
  transaction_date TEXT NOT NULL,
  filing_date TEXT NOT NULL,
  transaction_code TEXT NOT NULL,
  shares REAL,
  price_per_share REAL,
  total_value REAL,
  shares_owned_after REAL,
  ownership_nature TEXT,
  is_10b5_plan INTEGER,
  accession_number TEXT NOT NULL,
  filing_url TEXT,
  source TEXT NOT NULL DEFAULT 'sec_edgar',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_insider_ticker ON insider_transactions(ticker);
CREATE INDEX IF NOT EXISTS idx_insider_transaction_date ON insider_transactions(transaction_date);
CREATE INDEX IF NOT EXISTS idx_insider_filing_date ON insider_transactions(filing_date);
CREATE INDEX IF NOT EXISTS idx_insider_owner ON insider_transactions(reporting_owner_cik);
CREATE INDEX IF NOT EXISTS idx_insider_cik ON insider_transactions(cik);

-- Identité d’une ligne du dépôt, indépendante de ses montants (y compris NULL).
CREATE UNIQUE INDEX IF NOT EXISTS idx_insider_unique
  ON insider_transactions(accession_number, reporting_owner_cik, transaction_index);
