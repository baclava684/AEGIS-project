-- Stock splits (ADR-041). The provider divides the past prices after a split; what AEGIS recorded in shares and in prices must follow.
CREATE TABLE IF NOT EXISTS stock_splits (
  ticker TEXT NOT NULL,
  ex_date TEXT NOT NULL,
  ratio REAL NOT NULL CHECK (ratio > 0 AND ratio <> 1),
  source TEXT NOT NULL,
  detected_at TEXT NOT NULL,
  PRIMARY KEY (ticker, ex_date)
);

-- Effect of a split on a simulated position. The fills keep their own quantity and price: they are never rewritten.
CREATE TABLE IF NOT EXISTS paper_splits (
  portfolio_id TEXT NOT NULL REFERENCES paper_portfolios(id),
  ticker TEXT NOT NULL,
  ex_date TEXT NOT NULL,
  ratio REAL NOT NULL CHECK (ratio > 0),
  quantity_before INTEGER NOT NULL CHECK (quantity_before > 0),
  quantity_after INTEGER NOT NULL CHECK (quantity_after >= 0),
  cash REAL NOT NULL CHECK (cash >= 0),
  applied_at TEXT NOT NULL,
  PRIMARY KEY (portfolio_id, ticker, ex_date)
);
