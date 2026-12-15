-- Une autorisation de départ, commune aux adaptateurs utilisant la même base.
CREATE TABLE sec_request_quota (
  id INTEGER PRIMARY KEY CHECK (id=1),
  next_allowed_ms INTEGER NOT NULL CHECK (next_allowed_ms>=0)
);
