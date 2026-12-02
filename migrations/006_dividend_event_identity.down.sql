-- L'ancienne clé peut refuser plusieurs événements par libellé ; dans ce cas
-- la transaction échoue plutôt que de supprimer ou fusionner des données.
CREATE TABLE dividends_old (
  id TEXT PRIMARY KEY,
  ticker TEXT NOT NULL REFERENCES companies(ticker) ON DELETE CASCADE,
  fiscal_year INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT 'Annuel',
  amount REAL NOT NULL,
  yield_pct REAL,
  announce_date TEXT,
  ex_date TEXT,
  pay_date TEXT,
  currency TEXT NOT NULL DEFAULT 'EUR',
  status TEXT NOT NULL DEFAULT 'announced',
  source TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  updated TEXT NOT NULL,
  UNIQUE(ticker, fiscal_year, label)
);
INSERT INTO dividends_old SELECT * FROM dividends;
DROP TABLE dividends;
ALTER TABLE dividends_old RENAME TO dividends;
CREATE INDEX idx_dividends_dates ON dividends(ex_date, pay_date, announce_date);
