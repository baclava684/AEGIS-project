-- Migration 034 : réglages du vault Obsidian modifiables depuis l'application (Paramètres).
-- Une seule ligne (id = 1). Une colonne NULL signifie « non surchargé » : la valeur vient alors de
-- la configuration serveur (.env), puis du défaut (priorité : réglage enregistré > .env > défaut).
-- La clé de l'API REST Obsidian n'est jamais stockée en clair : AES-256-GCM (src/security/secretBox.js,
-- clé maîtresse PROVIDER_SECRETS_KEY), données associées liées à `rest_key_id`.
CREATE TABLE IF NOT EXISTS vault_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  vault_mode TEXT CHECK (vault_mode IS NULL OR vault_mode IN ('auto', 'filesystem', 'rest')),
  vault_path TEXT CHECK (vault_path IS NULL OR length(vault_path) BETWEEN 1 AND 1024),
  rest_url TEXT CHECK (rest_url IS NULL OR length(rest_url) BETWEEN 1 AND 2048),
  rest_tls_verify INTEGER CHECK (rest_tls_verify IS NULL OR rest_tls_verify IN (0, 1)),
  sync_interval_minutes INTEGER CHECK (sync_interval_minutes IS NULL OR sync_interval_minutes BETWEEN 1 AND 1440),
  auto_sync INTEGER CHECK (auto_sync IS NULL OR auto_sync IN (0, 1)),
  watch_changes INTEGER CHECK (watch_changes IS NULL OR watch_changes IN (0, 1)),
  rest_key_id TEXT,
  rest_key_version INTEGER CHECK (rest_key_version IS NULL OR rest_key_version >= 1),
  rest_key_iv TEXT,
  rest_key_ciphertext TEXT,
  rest_key_auth_tag TEXT,
  rest_key_fingerprint TEXT,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  -- Clé chiffrée : tous les champs ou aucun.
  CHECK (
    (rest_key_id IS NULL AND rest_key_version IS NULL AND rest_key_iv IS NULL AND rest_key_ciphertext IS NULL AND rest_key_auth_tag IS NULL AND rest_key_fingerprint IS NULL)
    OR (rest_key_id IS NOT NULL AND rest_key_version IS NOT NULL AND rest_key_iv IS NOT NULL AND rest_key_ciphertext IS NOT NULL AND rest_key_auth_tag IS NOT NULL AND rest_key_fingerprint IS NOT NULL)
  )
);
