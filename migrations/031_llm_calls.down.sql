-- Rollback migration 031.
DROP INDEX IF EXISTS idx_llm_calls_model;
DROP INDEX IF EXISTS idx_llm_calls_called_at;
DROP TABLE IF EXISTS llm_calls;
