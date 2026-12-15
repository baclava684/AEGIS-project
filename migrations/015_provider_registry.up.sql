-- Registre des fournisseurs de données : état d'activation et identifiants chiffrés.
-- Le secret n'est jamais stocké en clair : AES-256-GCM côté serveur (src/security/secretBox.js),
-- avec données associées liant chaque chiffré à son fournisseur et à son identifiant de ligne.

CREATE TABLE provider_settings (
  provider_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  -- Auteur et date du dernier changement d'activation ; NULL si jamais modifiée (ligne créée par un test).
  updated_at TEXT,
  updated_by TEXT,
  -- Dernier test d'un fournisseur sans clé stockée (sans clé ou clé .env) : origine conservée
  -- pour ne jamais attribuer un test .env à une clé enregistrée ensuite.
  last_test_at TEXT,
  last_test_origin TEXT CHECK (last_test_origin IS NULL OR last_test_origin IN ('env', 'none')),
  last_test_status TEXT CHECK (last_test_status IS NULL OR last_test_status IN ('ok', 'auth_failed', 'quota_exceeded', 'unreachable', 'unexpected_response', 'live_disabled', 'not_supported')),
  last_test_http_status INTEGER,
  last_test_message TEXT,
  CHECK ((updated_at IS NULL) = (updated_by IS NULL))
);

CREATE TABLE provider_credentials (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL,
  key_version INTEGER NOT NULL CHECK (key_version >= 1),
  iv TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  auth_tag TEXT NOT NULL,
  -- Empreinte non réversible (HMAC) pour reconnaître une clé sans la révéler.
  fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by TEXT,
  last_test_at TEXT,
  last_test_status TEXT CHECK (last_test_status IS NULL OR last_test_status IN ('ok', 'auth_failed', 'quota_exceeded', 'unreachable', 'unexpected_response', 'live_disabled', 'not_supported')),
  last_test_http_status INTEGER,
  last_test_message TEXT,
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);

-- Au plus un identifiant actif par fournisseur ; l'historique révoqué est conservé pour l'audit.
CREATE UNIQUE INDEX idx_provider_credentials_active
  ON provider_credentials(provider_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_provider_credentials_provider ON provider_credentials(provider_id, created_at);
