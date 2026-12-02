-- La clé historique ticker/exercice/libellé écrasait plusieurs versements.
-- Conserver chaque ligne existante ; distinguer les événements datés par ex-date.
CREATE TABLE dividends_new (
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
  updated TEXT NOT NULL
);
INSERT INTO dividends_new SELECT * FROM dividends;
DROP TABLE dividends;
ALTER TABLE dividends_new RENAME TO dividends;
CREATE INDEX idx_dividends_dates ON dividends(ex_date, pay_date, announce_date);
-- Les événements sans ex-date restent uniques par ticker/exercice/libellé.
CREATE UNIQUE INDEX idx_dividends_event ON dividends(ticker, fiscal_year, label, COALESCE(ex_date, ''));
