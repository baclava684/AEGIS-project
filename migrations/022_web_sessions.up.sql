-- Registre serveur des sessions web (cahier OSS §N « multi-PC ») : chaque cookie signé correspond à une ligne.
-- Permet de lister les appareils connectés et de révoquer une session précise, ou toutes les autres, sans révoquer
-- la clé API. Patron de référence : sessions serveur de Better Auth (MIT), réimplémenté sans dépendance.
CREATE TABLE web_sessions (
  id TEXT PRIMARY KEY CHECK (length(id) = 32),
  key_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT,
  revoked_at TEXT,
  revoked_reason TEXT CHECK (revoked_reason IS NULL OR revoked_reason IN ('logout', 'user_revoked', 'revoke_others', 'key_revoked')),
  user_agent TEXT CHECK (user_agent IS NULL OR length(user_agent) <= 200),
  ip_hash TEXT CHECK (ip_hash IS NULL OR length(ip_hash) = 16)
);
CREATE INDEX idx_web_sessions_key ON web_sessions(key_id, revoked_at, expires_at);
