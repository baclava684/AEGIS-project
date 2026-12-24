-- Migration 042: local AI foundation (ADR-046). Nothing is written here while ENABLE_LOCAL_AI=false.
-- The search index is not here: it can be rebuilt, and has its own file next to the database.

-- Work that must survive a restart. One row per subject (kind, key): a newer version replaces the one that waits.
CREATE TABLE IF NOT EXISTS work_items (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (length(kind) BETWEEN 1 AND 40),
  key TEXT NOT NULL CHECK (length(key) BETWEEN 1 AND 200),
  version TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  priority INTEGER NOT NULL DEFAULT 50 CHECK (priority BETWEEN 0 AND 100),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'dead')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 4 CHECK (max_attempts BETWEEN 1 AND 20),
  run_after TEXT NOT NULL,
  claim_token TEXT,
  lease_expires_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (kind, key)
);
CREATE INDEX IF NOT EXISTS idx_work_items_next ON work_items(status, priority, run_after);

-- Models seen on the local server. An empty digest means that the server gives none.
CREATE TABLE IF NOT EXISTS ai_models (
  provider TEXT NOT NULL,
  name TEXT NOT NULL,
  digest TEXT NOT NULL DEFAULT '',
  family TEXT,
  parameter_size TEXT,
  quantization TEXT,
  context_length INTEGER,
  size_bytes INTEGER,
  capabilities_json TEXT,
  remote INTEGER NOT NULL DEFAULT 0 CHECK (remote IN (0, 1)),
  available INTEGER NOT NULL DEFAULT 1 CHECK (available IN (0, 1)),
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (provider, name, digest)
);

-- Generated texts, always with their model and their sources. Never read by the forecasts, the decisions or the risk engine.
CREATE TABLE IF NOT EXISTS ai_outputs (
  id TEXT PRIMARY KEY,
  task TEXT NOT NULL,
  subject TEXT NOT NULL,
  input_version TEXT NOT NULL,
  content_json TEXT NOT NULL,
  sources_json TEXT NOT NULL,
  refused_json TEXT NOT NULL DEFAULT '[]',
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  digest TEXT,
  prompt_version TEXT NOT NULL,
  generated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_outputs_subject ON ai_outputs(task, subject, generated_at DESC);
