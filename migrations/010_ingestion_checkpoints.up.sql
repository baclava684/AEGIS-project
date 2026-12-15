-- Priorité de parcours uniquement : ce curseur n’atteste aucune complétude financière.
CREATE TABLE ingestion_checkpoints (
  source TEXT PRIMARY KEY NOT NULL,
  next_ticker TEXT,
  updated_at TEXT NOT NULL
);
