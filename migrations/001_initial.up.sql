-- Migration 001 UP : Socle de données Méridien (§17)
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS companies (
  id TEXT PRIMARY KEY,
  ticker TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  sector TEXT NOT NULL,
  country TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'EUR',
  market_cap REAL,
  employees INTEGER,
  description TEXT,
  isin TEXT,
  watchlist INTEGER NOT NULL DEFAULT 1,
  aliases_json TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS quotes_daily (
  id TEXT PRIMARY KEY,
  ticker TEXT NOT NULL REFERENCES companies(ticker) ON DELETE CASCADE,
  date TEXT NOT NULL,
  open REAL,
  high REAL,
  low REAL,
  close REAL NOT NULL,
  volume INTEGER,
  adj_close REAL,
  source TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  updated TEXT NOT NULL,
  UNIQUE(ticker, date)
);
CREATE INDEX IF NOT EXISTS idx_quotes_ticker_date ON quotes_daily(ticker, date DESC);

CREATE TABLE IF NOT EXISTS earnings (
  id TEXT PRIMARY KEY,
  ticker TEXT NOT NULL REFERENCES companies(ticker) ON DELETE CASCADE,
  period TEXT NOT NULL,
  date_publication TEXT NOT NULL,
  revenue REAL,
  revenue_est REAL,
  eps REAL,
  eps_est REAL,
  guidance TEXT,
  fcf REAL,
  net_debt REAL,
  per REAL,
  ebit_margin_pct REAL,
  source TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  updated TEXT NOT NULL,
  UNIQUE(ticker, period)
);

CREATE TABLE IF NOT EXISTS dividends (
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
CREATE INDEX IF NOT EXISTS idx_dividends_dates ON dividends(ex_date, pay_date, announce_date);

CREATE TABLE IF NOT EXISTS forecasts (
  id TEXT PRIMARY KEY,
  ticker TEXT NOT NULL REFERENCES companies(ticker) ON DELETE CASCADE,
  issued_at TEXT NOT NULL,
  horizon TEXT NOT NULL,
  target_date TEXT NOT NULL,
  reference_price REAL NOT NULL,
  p10 REAL NOT NULL,
  p50 REAL NOT NULL,
  p90 REAL NOT NULL,
  expected_return_pct REAL NOT NULL,
  confidence REAL NOT NULL,
  scenarios_json TEXT NOT NULL,
  drivers_json TEXT NOT NULL,
  invalidation_json TEXT NOT NULL,
  epistemic_json TEXT NOT NULL,
  sources_json TEXT NOT NULL,
  regime TEXT NOT NULL DEFAULT 'neutre',
  degraded INTEGER NOT NULL DEFAULT 0,
  missing_layers_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'open',
  review_flagged INTEGER NOT NULL DEFAULT 0,
  resolved_at TEXT,
  outcome_price REAL,
  error_pct REAL,
  direction_correct INTEGER,
  in_band INTEGER,
  brier REAL,
  correlation_id TEXT,
  source TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_forecasts_ticker_status ON forecasts(ticker, status);

CREATE TABLE IF NOT EXISTS recommendations (
  id TEXT PRIMARY KEY,
  ticker TEXT NOT NULL REFERENCES companies(ticker) ON DELETE CASCADE,
  forecast_id TEXT NOT NULL REFERENCES forecasts(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('acheter', 'conserver', 'vendre', 'surveiller')),
  conviction REAL NOT NULL,
  thesis TEXT NOT NULL,
  arguments_json TEXT NOT NULL,
  risks_json TEXT NOT NULL,
  potential_json TEXT NOT NULL,
  expected_return REAL,
  volatility REAL,
  sector_comparison_json TEXT NOT NULL,
  invalidation_level TEXT NOT NULL,
  review_date TEXT NOT NULL,
  data_sources_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'en_cours',
  outcome TEXT,
  source TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reco_ticker ON recommendations(ticker, created DESC);

CREATE TABLE IF NOT EXISTS strategies (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  author TEXT NOT NULL CHECK (author IN ('user', 'engine')),
  thesis TEXT NOT NULL,
  horizon TEXT NOT NULL,
  risk_level TEXT NOT NULL,
  sectors_json TEXT NOT NULL,
  constraints_json TEXT NOT NULL,
  allocations_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposée' CHECK (status IN ('proposée', 'active', 'archivée')),
  source TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS strategy_runs (
  id TEXT PRIMARY KEY,
  strategy_slug TEXT NOT NULL REFERENCES strategies(slug) ON DELETE CASCADE,
  period TEXT NOT NULL,
  cagr REAL NOT NULL,
  volatility REAL NOT NULL,
  sharpe REAL NOT NULL,
  max_drawdown REAL NOT NULL,
  dividend_yield REAL,
  vs_benchmark REAL NOT NULL,
  benchmark_name TEXT NOT NULL DEFAULT 'CAC 40 GR',
  holdings_json TEXT NOT NULL,
  curve_json TEXT NOT NULL,
  source TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS news (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  title TEXT NOT NULL,
  source TEXT NOT NULL,
  url TEXT,
  summary TEXT NOT NULL,
  sentiment REAL NOT NULL,
  tickers_json TEXT NOT NULL,
  sectors_json TEXT NOT NULL,
  impact TEXT NOT NULL CHECK (impact IN ('fort', 'moyen', 'faible')),
  regulation INTEGER NOT NULL DEFAULT 0,
  schema_version INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_news_date ON news(date DESC);

CREATE TABLE IF NOT EXISTS macro_signals (
  id TEXT PRIMARY KEY,
  theme TEXT NOT NULL,
  indicator TEXT NOT NULL,
  value REAL,
  unit TEXT,
  period TEXT NOT NULL,
  direction REAL NOT NULL,
  impact_duration_days INTEGER NOT NULL,
  severity REAL NOT NULL,
  sectors_json TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS discord_sources (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  server TEXT NOT NULL,
  channel TEXT NOT NULL,
  access_mode TEXT NOT NULL CHECK (access_mode IN ('bot_official', 'authorized_export')),
  added_at TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contributors (
  id TEXT PRIMARY KEY,
  handle TEXT NOT NULL UNIQUE,
  server TEXT NOT NULL,
  n_forecasts INTEGER NOT NULL DEFAULT 0,
  n_resolved INTEGER NOT NULL DEFAULT 0,
  n_correct INTEGER NOT NULL DEFAULT 0,
  hit_rate REAL,
  brier REAL,
  bias REAL,
  shrunk_score REAL NOT NULL DEFAULT 0.5,
  reliability_tier TEXT NOT NULL DEFAULT 'insufficient_sample',
  layer_weight REAL NOT NULL DEFAULT 0,
  source TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS discord_forecasts (
  id TEXT PRIMARY KEY,
  source_slug TEXT REFERENCES discord_sources(slug) ON DELETE SET NULL,
  raw_text TEXT NOT NULL,
  author TEXT NOT NULL,
  posted_at TEXT NOT NULL,
  ticker TEXT,
  direction TEXT CHECK (direction IN ('bull', 'bear', 'neutral')),
  reference_price REAL,
  target_price REAL,
  deadline TEXT,
  extraction_confidence REAL NOT NULL,
  needs_human_review INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'réalisée', 'partiellement', 'non réalisée', 'non vérifiable', 'rejected')),
  resolved_price REAL,
  outcome TEXT,
  brier REAL,
  source TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS weekly_reports (
  id TEXT PRIMARY KEY,
  week_iso TEXT NOT NULL UNIQUE,
  published_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'incomplet', 'rejected')),
  word_count INTEGER NOT NULL,
  summary TEXT NOT NULL,
  decisions_json TEXT NOT NULL,
  deep_dives_json TEXT NOT NULL,
  calibration_json TEXT NOT NULL,
  risks_json TEXT NOT NULL,
  unknowns_json TEXT NOT NULL,
  markdown TEXT NOT NULL,
  validation_errors_json TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS lessons (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  ticker TEXT,
  trigger_forecast TEXT REFERENCES forecasts(id) ON DELETE SET NULL,
  responsible_layer TEXT NOT NULL,
  error_type TEXT NOT NULL,
  error_pct REAL,
  description TEXT NOT NULL,
  policy_change TEXT NOT NULL,
  applied INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS layer_weights (
  id TEXT PRIMARY KEY,
  layer TEXT NOT NULL,
  regime TEXT NOT NULL DEFAULT 'neutre',
  weight REAL NOT NULL,
  default_weight REAL NOT NULL,
  decay_days INTEGER NOT NULL,
  n_observations INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  justification TEXT NOT NULL,
  source TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  updated TEXT NOT NULL,
  UNIQUE(layer, regime)
);

CREATE TABLE IF NOT EXISTS job_runs (
  id TEXT PRIMARY KEY,
  job TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('running', 'ok', 'degraded', 'failed', 'recovered')),
  attempt INTEGER NOT NULL DEFAULT 1,
  rows INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  correlation_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_job_runs_job_started ON job_runs(job, started_at DESC);

CREATE TABLE IF NOT EXISTS job_locks (
  job TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  acquired_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS errors (
  id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  level TEXT NOT NULL,
  job TEXT NOT NULL,
  correlation_id TEXT,
  error_class TEXT NOT NULL CHECK (error_class IN ('transient', 'permanent')),
  message TEXT NOT NULL,
  context_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes_json TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  resource TEXT NOT NULL,
  correlation_id TEXT,
  details_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS access_requests (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  prenom TEXT NOT NULL,
  nom TEXT NOT NULL,
  email TEXT NOT NULL,
  telephone TEXT,
  profil TEXT NOT NULL,
  objectif TEXT NOT NULL,
  rgpd_consent INTEGER NOT NULL,
  created TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS vault_queue (
  id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL,
  folder TEXT NOT NULL,
  filename TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS journal_posts (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  excerpt TEXT NOT NULL,
  body_md TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  published_at TEXT NOT NULL,
  source TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);
