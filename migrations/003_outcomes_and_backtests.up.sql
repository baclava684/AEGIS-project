-- Le ré-étiquetage des anciens exemples est effectué de manière ciblée par 004.
-- Provenance explicite : les cotations et résultats préexistants restent non vérifiés.
ALTER TABLE quotes_daily ADD COLUMN close_verified_at TEXT;
ALTER TABLE quotes_daily ADD COLUMN close_verification TEXT;
ALTER TABLE forecasts ADD COLUMN outcome_quote_date TEXT;
ALTER TABLE forecasts ADD COLUMN outcome_quote_source TEXT;
ALTER TABLE forecasts ADD COLUMN outcome_quote_verified_at TEXT;
ALTER TABLE forecasts ADD COLUMN outcome_quote_verification TEXT;
ALTER TABLE discord_forecasts ADD COLUMN outcome_quote_date TEXT;
ALTER TABLE discord_forecasts ADD COLUMN outcome_quote_source TEXT;
ALTER TABLE discord_forecasts ADD COLUMN outcome_quote_verified_at TEXT;
ALTER TABLE discord_forecasts ADD COLUMN outcome_quote_verification TEXT;

CREATE TABLE strategy_backtests (
  id TEXT PRIMARY KEY,
  strategy_slug TEXT NOT NULL REFERENCES strategies(slug) ON DELETE CASCADE,
  period TEXT NOT NULL,
  start_date TEXT,
  end_date TEXT,
  observations INTEGER NOT NULL DEFAULT 0,
  total_return REAL,
  cagr REAL,
  volatility REAL,
  sharpe REAL,
  max_drawdown REAL,
  dividend_yield REAL,
  vs_benchmark REAL,
  benchmark_name TEXT,
  holdings_json TEXT NOT NULL,
  curve_json TEXT NOT NULL,
  methodology_json TEXT NOT NULL,
  source TEXT NOT NULL,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);
CREATE INDEX idx_strategy_backtests_slug ON strategy_backtests(strategy_slug, created DESC);
