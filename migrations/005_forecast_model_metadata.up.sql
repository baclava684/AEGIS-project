-- Traçabilité du modèle : chaque prévision conserve la version, la distribution,
-- les degrés de liberté, l'échelle, la qualité des données, la portée de
-- calibration et le régime descriptif utilisés au moment de l'émission.
-- Les prévisions historiques restent avec '{}' : aucune métadonnée n'est inventée.
ALTER TABLE forecasts ADD COLUMN model_json TEXT NOT NULL DEFAULT '{}';
