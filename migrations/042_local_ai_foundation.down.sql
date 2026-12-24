-- Rollback migration 042.
DROP INDEX IF EXISTS idx_ai_outputs_subject;
DROP TABLE IF EXISTS ai_outputs;
DROP TABLE IF EXISTS ai_models;
DROP INDEX IF EXISTS idx_work_items_next;
DROP TABLE IF EXISTS work_items;
