-- Information réglementée des émetteurs (AMF, flux Info-financière diffusé par la DILA, Licence Ouverte 2.0).
-- Métadonnées seulement : le document reste chez l'éditeur (lien `document_url`). Clé = identifiant DILA
-- `uin_idt_uin` : relire la même publication met la ligne à jour, sans doublon. `published_at_raw` garde
-- l'horodatage tel que publié (fuseau déclaré ambigu, voir docs/DATA_PROVIDER_MATRIX.md).
CREATE TABLE IF NOT EXISTS regulatory_publications (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  source TEXT NOT NULL CHECK (source IN ('amf_info_financiere')),
  ticker TEXT,
  issuer_name TEXT NOT NULL CHECK (length(issuer_name) <= 200),
  isin TEXT CHECK (isin IS NULL OR length(isin) = 12),
  lei TEXT CHECK (lei IS NULL OR length(lei) = 20),
  issuer_country TEXT CHECK (issuer_country IS NULL OR length(issuer_country) <= 3),
  title TEXT NOT NULL CHECK (length(title) <= 500),
  type_code TEXT CHECK (type_code IS NULL OR length(type_code) <= 12),
  subtype_codes_json TEXT NOT NULL DEFAULT '[]',
  type_label_fr TEXT,
  subtype_label_fr TEXT,
  type_label_en TEXT,
  subtype_label_en TEXT,
  published_date TEXT NOT NULL CHECK (published_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  published_at_raw TEXT NOT NULL,
  language TEXT,
  update_status TEXT,
  related_id TEXT,
  document_url TEXT CHECK (document_url IS NULL OR document_url LIKE 'https://%'),
  licence TEXT NOT NULL DEFAULT 'Licence Ouverte 2.0 (Etalab)',
  retrieved_at TEXT NOT NULL,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_regulatory_publications_ticker_date ON regulatory_publications (ticker, published_date DESC);
CREATE INDEX IF NOT EXISTS idx_regulatory_publications_isin_date ON regulatory_publications (isin, published_date DESC);
CREATE INDEX IF NOT EXISTS idx_regulatory_publications_date ON regulatory_publications (published_date DESC);
