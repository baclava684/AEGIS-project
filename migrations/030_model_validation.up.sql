-- Validation walk-forward du modèle de prévision sur l'historique réel (src/engine/walkForward.js).
-- Données DÉRIVÉES et recalculables : remplacées à chaque exécution pour une version de modèle.
CREATE TABLE IF NOT EXISTS model_validation_runs (
  id TEXT PRIMARY KEY,
  model_version TEXT NOT NULL,
  horizon TEXT NOT NULL,
  created TEXT NOT NULL,
  tickers INTEGER NOT NULL,
  n INTEGER NOT NULL,
  coverage_p10_p90 REAL,
  brier REAL,
  brier_skill_score REAL,
  pinball_mean REAL,
  interval_scale REAL,
  location_bias REAL,
  duration_ms INTEGER,
  details_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_model_validation_runs_created ON model_validation_runs (horizon, created DESC);

CREATE TABLE IF NOT EXISTS model_replay_forecasts (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  model_version TEXT NOT NULL,
  ticker TEXT NOT NULL,
  horizon TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  target_date TEXT NOT NULL,
  reference_price REAL NOT NULL CHECK (reference_price > 0),
  p10 REAL NOT NULL,
  p50 REAL NOT NULL,
  p90 REAL NOT NULL,
  confidence REAL NOT NULL,
  outcome_price REAL NOT NULL CHECK (outcome_price > 0),
  outcome_date TEXT NOT NULL,
  resolved_at TEXT NOT NULL,
  direction_correct INTEGER NOT NULL CHECK (direction_correct IN (0, 1)),
  in_band INTEGER NOT NULL CHECK (in_band IN (0, 1)),
  created TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_model_replay_ticker ON model_replay_forecasts (model_version, horizon, ticker, resolved_at);
CREATE INDEX IF NOT EXISTS idx_model_replay_resolved ON model_replay_forecasts (model_version, horizon, resolved_at);
