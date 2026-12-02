-- Migration 002 UP : workflow d'accès administrateur + synchronisation Discord incrémentale
PRAGMA foreign_keys = ON;

-- 1. Demandes d'accès : décision d'approbation et clé API délivrée
ALTER TABLE access_requests ADD COLUMN status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected'));
ALTER TABLE access_requests ADD COLUMN decided_at TEXT;
ALTER TABLE access_requests ADD COLUMN decided_by TEXT;
ALTER TABLE access_requests ADD COLUMN decision_note TEXT;
ALTER TABLE access_requests ADD COLUMN api_key_id TEXT REFERENCES api_keys(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_access_requests_status ON access_requests(status, created DESC);

-- 2. Sources Discord : canal réel (bot officiel) et curseur de synchronisation incrémentale
ALTER TABLE discord_sources ADD COLUMN channel_id TEXT;
ALTER TABLE discord_sources ADD COLUMN last_message_id TEXT;
ALTER TABLE discord_sources ADD COLUMN last_synced_at TEXT;

-- 3. Signaux Discord : idempotence de l'ingestion par identifiant de message source
ALTER TABLE discord_forecasts ADD COLUMN source_message_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_discord_forecasts_source_msg
  ON discord_forecasts(source_slug, source_message_id)
  WHERE source_message_id IS NOT NULL;

-- 4. Journal des jobs : détails structurés du dernier résultat (résumé Discord, sources HS, etc.)
ALTER TABLE job_runs ADD COLUMN details_json TEXT NOT NULL DEFAULT '{}';
