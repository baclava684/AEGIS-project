-- Migration 027 : journal des appels LLM (usage par fournisseur/modèle, latence, jetons).
-- Zéro secret : aucun prompt, aucune clé, aucun message n'est stocké.
-- cost_eur reste à 0 pour les fournisseurs gratuits du catalogue ; aucun tarif inventé.

CREATE TABLE IF NOT EXISTS llm_calls (
  id TEXT PRIMARY KEY,
  called_at TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  purpose TEXT,
  status TEXT NOT NULL CHECK (status IN ('ok', 'error', 'degraded')),
  latency_ms INTEGER CHECK (latency_ms IS NULL OR latency_ms >= 0),
  tokens_prompt INTEGER CHECK (tokens_prompt IS NULL OR tokens_prompt >= 0),
  tokens_completion INTEGER CHECK (tokens_completion IS NULL OR tokens_completion >= 0),
  cost_eur REAL NOT NULL DEFAULT 0 CHECK (cost_eur >= 0),
  created TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_llm_calls_called_at ON llm_calls(called_at DESC);
CREATE INDEX IF NOT EXISTS idx_llm_calls_model ON llm_calls(model);
