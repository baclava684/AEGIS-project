-- Retire uniquement la métadonnée de modèle ; aucune prévision n'est supprimée.
ALTER TABLE forecasts DROP COLUMN model_json;
