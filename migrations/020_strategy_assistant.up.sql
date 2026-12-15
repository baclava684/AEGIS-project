-- Assistant de stratégie (§5.7) : conversations persistantes par clé, messages et actions proposées.
-- Une action (sauvegarde de stratégie, expérience de recherche) n'est exécutée qu'après confirmation explicite.
CREATE TABLE assistant_conversations (
  id TEXT PRIMARY KEY,
  owner_key_id TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_assistant_conversations_owner ON assistant_conversations(owner_key_id, updated_at);

CREATE TABLE assistant_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  structured_json TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_assistant_messages_conversation ON assistant_messages(conversation_id, created_at);

CREATE TABLE assistant_actions (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES assistant_messages(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('save_strategy', 'run_experiment')),
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('proposed', 'running', 'executed', 'rejected', 'failed')),
  result_json TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  decided_by TEXT
);
CREATE INDEX idx_assistant_actions_conversation ON assistant_actions(conversation_id, status);
