-- Identifiants de référence des sociétés : LEI (GLEIF, CC0) et FIGI (OpenFIGI). NULL = inconnu.
-- Le LEI rattache les publications AMF et les rapports ESEF (filings.xbrl.org) au bon émetteur.
ALTER TABLE companies ADD COLUMN lei TEXT CHECK (lei IS NULL OR length(lei) = 20);
ALTER TABLE companies ADD COLUMN figi TEXT CHECK (figi IS NULL OR length(figi) = 12);
ALTER TABLE companies ADD COLUMN composite_figi TEXT CHECK (composite_figi IS NULL OR length(composite_figi) = 12);
ALTER TABLE companies ADD COLUMN identifiers_checked_at TEXT;
