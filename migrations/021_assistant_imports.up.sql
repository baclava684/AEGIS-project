-- Import de messages Discord collés dans l'assistant (§5.8) : texte original et métadonnées conservés,
-- extraction structurée ; une conversation porte au plus un import. Aucun message n'est réputé valide.
CREATE TABLE assistant_imports (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL UNIQUE REFERENCES assistant_conversations(id) ON DELETE CASCADE,
  owner_key_id TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('discord_paste')),
  original_text TEXT NOT NULL CHECK (length(original_text) BETWEEN 1 AND 4000),
  message_url TEXT,
  server_label TEXT CHECK (server_label IS NULL OR length(server_label) <= 120),
  author_label TEXT CHECK (author_label IS NULL OR length(author_label) <= 120),
  posted_at TEXT,
  imported_at TEXT NOT NULL,
  imported_by TEXT NOT NULL,
  extraction_json TEXT NOT NULL
);
CREATE INDEX idx_assistant_imports_owner ON assistant_imports(owner_key_id, imported_at);
