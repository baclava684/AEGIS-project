-- Migration 033 : historique des opérations d'exploitation lancées depuis l'application (page Opérations).
-- L'index partiel garantit qu'une même opération n'est jamais en cours deux fois.
CREATE TABLE IF NOT EXISTS operation_runs (
  id TEXT PRIMARY KEY,
  operation TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed', 'interrupted')),
  actor TEXT NOT NULL,
  params_json TEXT NOT NULL,
  progress_json TEXT,
  result_json TEXT,
  error TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_operation_runs_operation ON operation_runs(operation, started_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_operation_runs_active ON operation_runs(operation) WHERE status = 'running';
