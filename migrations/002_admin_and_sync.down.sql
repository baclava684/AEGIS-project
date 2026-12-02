-- Migration 002 DOWN : retour à l'état 001 (les index partiels doivent tomber avant leurs colonnes)
PRAGMA foreign_keys = OFF;

DROP INDEX IF EXISTS idx_discord_forecasts_source_msg;
ALTER TABLE discord_forecasts DROP COLUMN source_message_id;

ALTER TABLE discord_sources DROP COLUMN last_synced_at;
ALTER TABLE discord_sources DROP COLUMN last_message_id;
ALTER TABLE discord_sources DROP COLUMN channel_id;

DROP INDEX IF EXISTS idx_access_requests_status;
ALTER TABLE access_requests DROP COLUMN api_key_id;
ALTER TABLE access_requests DROP COLUMN decision_note;
ALTER TABLE access_requests DROP COLUMN decided_by;
ALTER TABLE access_requests DROP COLUMN decided_at;
ALTER TABLE access_requests DROP COLUMN status;

ALTER TABLE job_runs DROP COLUMN details_json;

PRAGMA foreign_keys = ON;
