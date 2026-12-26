-- The last time a decision already recorded was found again after another one, on the same day. Empty for nearly all: `created` is then the date to sort by.
ALTER TABLE decision_records ADD COLUMN confirmed_at TEXT;
