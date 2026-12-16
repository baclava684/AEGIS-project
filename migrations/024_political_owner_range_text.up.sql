-- Déclarations d'élus : titulaire de l'actif (exigence V7 §5.2 : distinguer élu, conjoint, personne à charge,
-- propriété conjointe) et fourchette telle qu'imprimée sur le dépôt. Inspiré du schéma `congress-trade` de
-- LuxAlgo/market-trackers (MIT) : texte de fourchette conservé mot pour mot, borne haute nulle si ouverte, jamais
-- de point milieu. Colonnes additives : NULL = inconnu pour les lignes existantes.
ALTER TABLE political_disclosures ADD COLUMN owner_type TEXT CHECK (owner_type IS NULL OR owner_type IN ('self', 'spouse', 'joint', 'dependent'));
ALTER TABLE political_disclosures ADD COLUMN amount_range_text TEXT CHECK (amount_range_text IS NULL OR length(amount_range_text) <= 120);
