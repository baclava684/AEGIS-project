-- Alerts waiting to be sent to a webhook. A row leaves once the message is accepted, or after a day. claimed_until: a message that holds it is being sent.
CREATE TABLE IF NOT EXISTS alert_deliveries (
  id INTEGER PRIMARY KEY,
  webhook_id TEXT NOT NULL REFERENCES alert_webhooks(id) ON DELETE CASCADE,
  event_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_try_at TEXT NOT NULL,
  claimed_until TEXT
);
CREATE INDEX IF NOT EXISTS idx_alert_deliveries_due ON alert_deliveries(webhook_id, next_try_at, id);
