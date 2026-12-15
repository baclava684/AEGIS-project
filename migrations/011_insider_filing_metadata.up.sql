-- Métadonnées connues seulement : aucun backfill à partir de created_at.
ALTER TABLE insider_transactions ADD COLUMN form_type TEXT CHECK(form_type IN ('4','4/A'));
ALTER TABLE insider_transactions ADD COLUMN accepted_at TEXT;
ALTER TABLE insider_transactions ADD COLUMN retrieved_at TEXT;
