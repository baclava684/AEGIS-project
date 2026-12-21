-- Migration 037 : décisions traçables, politique de risque indépendante, portefeuille simulé et registre de modèles.
-- SIMULATION UNIQUEMENT : aucune table ne décrit un compte, un courtier ou un ordre réel, et la contrainte
-- `mode = 'simulation'` interdit d'en enregistrer un sans une nouvelle migration (ADR-020).

CREATE TABLE IF NOT EXISTS market_regimes (
  as_of TEXT PRIMARY KEY CHECK (as_of GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  engine_version TEXT NOT NULL,
  regime TEXT NOT NULL CHECK (regime IN ('bullish', 'bearish', 'sideways', 'stress', 'undetermined')),
  volatility_state TEXT NOT NULL CHECK (volatility_state IN ('low', 'normal', 'high', 'unknown')),
  liquidity_state TEXT NOT NULL CHECK (liquidity_state IN ('normal', 'unusual', 'unknown')),
  uncertainty REAL CHECK (uncertainty IS NULL OR uncertainty BETWEEN 0 AND 1),
  details_json TEXT NOT NULL,
  created TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS decision_records (
  id TEXT PRIMARY KEY,
  ticker TEXT NOT NULL REFERENCES companies(ticker) ON DELETE CASCADE,
  as_of TEXT NOT NULL,
  engine_version TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('no_actionable_conclusion', 'insufficient_information', 'elevated_uncertainty',
    'simulation_candidate', 'opportunity_rejected', 'risk_restriction')),
  score REAL,
  confidence REAL,
  uncertainty REAL,
  net_edge_pct REAL,
  input_hash TEXT NOT NULL,
  record_json TEXT NOT NULL,
  created TEXT NOT NULL,
  UNIQUE (ticker, as_of, input_hash)
);
CREATE INDEX IF NOT EXISTS idx_decision_records_ticker ON decision_records (ticker, created DESC);

-- Politique de risque : versions successives, jamais modifiées sur place (la dernière fait foi).
CREATE TABLE IF NOT EXISTS risk_policies (
  version INTEGER PRIMARY KEY AUTOINCREMENT,
  policy_json TEXT NOT NULL,
  actor TEXT NOT NULL,
  reason TEXT NOT NULL,
  created TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS paper_portfolios (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'simulation' CHECK (mode = 'simulation'),
  currency TEXT NOT NULL DEFAULT 'EUR',
  initial_cash REAL NOT NULL CHECK (initial_cash > 0),
  cash REAL NOT NULL CHECK (cash >= -0.005),
  peak_equity REAL NOT NULL CHECK (peak_equity > 0),
  protection TEXT NOT NULL DEFAULT 'active' CHECK (protection IN ('active', 'suspended', 'shutdown')),
  protection_reason TEXT,
  protection_since TEXT,
  start_date TEXT NOT NULL,
  last_session TEXT NOT NULL,
  archived_at TEXT,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);
-- Un seul portefeuille simulé ouvert à la fois ; les précédents restent consultables.
CREATE UNIQUE INDEX IF NOT EXISTS idx_paper_portfolio_open ON paper_portfolios ((1)) WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS paper_orders (
  id TEXT PRIMARY KEY,
  portfolio_id TEXT NOT NULL REFERENCES paper_portfolios(id),
  client_order_id TEXT NOT NULL CHECK (length(client_order_id) BETWEEN 1 AND 64),
  request_hash TEXT NOT NULL,
  ticker TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
  type TEXT NOT NULL CHECK (type IN ('market', 'limit', 'stop')),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  filled_quantity INTEGER NOT NULL DEFAULT 0 CHECK (filled_quantity >= 0 AND filled_quantity <= quantity),
  limit_price REAL,
  stop_price REAL,
  time_in_force TEXT NOT NULL CHECK (time_in_force IN ('day', 'gtc')),
  status TEXT NOT NULL CHECK (status IN ('created', 'validated', 'submitted', 'accepted', 'partially_filled', 'filled',
    'rejected', 'cancelled', 'expired', 'error')),
  decision_date TEXT NOT NULL,
  expires_on TEXT,
  last_session TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  origin TEXT NOT NULL DEFAULT 'manual',
  risk_json TEXT,
  actor TEXT NOT NULL,
  created TEXT NOT NULL,
  updated TEXT NOT NULL,
  UNIQUE (portfolio_id, client_order_id)
);
CREATE INDEX IF NOT EXISTS idx_paper_orders_open ON paper_orders (portfolio_id, status, created);

-- Journal des transitions : ajout seul (toute modification ou suppression est refusée par la base).
CREATE TABLE IF NOT EXISTS paper_order_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL REFERENCES paper_orders(id),
  from_status TEXT,
  to_status TEXT NOT NULL,
  session_date TEXT,
  detail TEXT,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_paper_order_events ON paper_order_events (order_id, seq);
CREATE TRIGGER IF NOT EXISTS paper_order_events_no_update BEFORE UPDATE ON paper_order_events
BEGIN SELECT RAISE(ABORT, 'paper_order_events est en ajout seul'); END;
CREATE TRIGGER IF NOT EXISTS paper_order_events_no_delete BEFORE DELETE ON paper_order_events
BEGIN SELECT RAISE(ABORT, 'paper_order_events est en ajout seul'); END;

-- Une exécution au plus par ordre et par séance : la reprise après interruption ne peut pas exécuter deux fois.
CREATE TABLE IF NOT EXISTS paper_fills (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES paper_orders(id),
  portfolio_id TEXT NOT NULL REFERENCES paper_portfolios(id),
  ticker TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
  session_date TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  price REAL NOT NULL CHECK (price > 0),
  fee REAL NOT NULL CHECK (fee >= 0),
  slippage REAL NOT NULL CHECK (slippage >= 0),
  bar_close REAL NOT NULL CHECK (bar_close > 0),
  bar_source TEXT NOT NULL,
  created TEXT NOT NULL,
  UNIQUE (order_id, session_date)
);
CREATE INDEX IF NOT EXISTS idx_paper_fills_portfolio ON paper_fills (portfolio_id, session_date);

CREATE TABLE IF NOT EXISTS paper_positions (
  portfolio_id TEXT NOT NULL REFERENCES paper_portfolios(id),
  ticker TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  cost_basis REAL NOT NULL CHECK (cost_basis >= 0),
  updated TEXT NOT NULL,
  PRIMARY KEY (portfolio_id, ticker)
);

CREATE TABLE IF NOT EXISTS paper_dividends (
  portfolio_id TEXT NOT NULL REFERENCES paper_portfolios(id),
  dividend_id TEXT NOT NULL,
  ticker TEXT NOT NULL,
  ex_date TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  amount REAL NOT NULL,
  PRIMARY KEY (portfolio_id, dividend_id)
);

CREATE TABLE IF NOT EXISTS paper_equity (
  portfolio_id TEXT NOT NULL REFERENCES paper_portfolios(id),
  date TEXT NOT NULL,
  cash REAL NOT NULL,
  equity REAL NOT NULL,
  gross_exposure REAL NOT NULL,
  drawdown_pct REAL NOT NULL,
  stale_marks INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (portfolio_id, date)
);

CREATE TABLE IF NOT EXISTS risk_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  portfolio_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('suspended', 'shutdown', 'resumed', 'policy_changed', 'order_blocked', 'reconciliation_failed')),
  actor TEXT NOT NULL,
  detail TEXT NOT NULL,
  at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS model_registry (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('forecast', 'regime', 'decision', 'strategy')),
  status TEXT NOT NULL CHECK (status IN ('candidate', 'validated', 'rejected', 'simulation_active', 'retired')),
  training_start TEXT,
  training_end TEXT,
  data_sources_json TEXT NOT NULL,
  parameters_json TEXT NOT NULL,
  validation_json TEXT NOT NULL,
  gate_json TEXT NOT NULL,
  limitations_json TEXT NOT NULL,
  created TEXT NOT NULL,
  updated TEXT NOT NULL,
  UNIQUE (name, version)
);
