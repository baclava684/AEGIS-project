-- Migration 025 : Exploitation temps réel (quotas fournisseurs, dépôts réglementaires EU/FR, webhooks d'alertes).
-- Zéro donnée fabriquée ; les URL de webhooks sont chiffrées AES-256-GCM via SecretBox (PROVIDER_SECRETS_KEY).

CREATE TABLE IF NOT EXISTS provider_usage (
  provider_id TEXT NOT NULL,
  bucket_kind TEXT NOT NULL CHECK (bucket_kind IN ('minute', 'day')),
  bucket_key TEXT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  quota_limit INTEGER CHECK (quota_limit IS NULL OR quota_limit >= 0),
  last_request_at TEXT NOT NULL,
  PRIMARY KEY (provider_id, bucket_kind, bucket_key)
);

CREATE INDEX IF NOT EXISTS idx_provider_usage_provider ON provider_usage(provider_id, last_request_at DESC);

-- Catalogue officiel de dépôts réglementaires hors SEC Form 4 (ex. AMF BDIF « DD » — MAR art. 19).
-- Les métadonnées de catalogue n'incluent pas le contenu PDF extrait : aucun prix ni montant n'est inventé.
CREATE TABLE IF NOT EXISTS regulatory_filings (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('amf_bdif')),
  source_id TEXT NOT NULL,
  issuer_name TEXT NOT NULL,
  issuer_token TEXT,
  ticker TEXT,
  document_type TEXT NOT NULL,
  publication_date TEXT,
  information_date TEXT,
  document_url TEXT NOT NULL,
  filename TEXT,
  language TEXT,
  raw_hash TEXT NOT NULL,
  retrieved_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (source, source_id)
);

CREATE INDEX IF NOT EXISTS idx_reg_filings_ticker ON regulatory_filings(ticker, publication_date DESC);
CREATE INDEX IF NOT EXISTS idx_reg_filings_pub ON regulatory_filings(publication_date DESC);

-- Canaux de notification externes pour les alertes de marché (Discord / Slack / webhook HTTPS générique).
-- L'URL cible contient souvent un jeton secret : toujours chiffrée via SecretBox, jamais stockée en clair.
CREATE TABLE IF NOT EXISTS alert_webhooks (
  id TEXT PRIMARY KEY,
  owner_key_id TEXT NOT NULL,
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  kind TEXT NOT NULL CHECK (kind IN ('discord', 'slack', 'generic')),
  key_version INTEGER NOT NULL CHECK (key_version >= 1),
  iv TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  auth_tag TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  last_sent_at TEXT,
  last_status TEXT CHECK (last_status IS NULL OR last_status IN ('ok', 'failed')),
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_alert_webhooks_owner ON alert_webhooks(owner_key_id, enabled);
