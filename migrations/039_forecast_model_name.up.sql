-- The forecast model is registered as `aegis-forecast`. Rows written under another name describe the same model:
-- rename them in place, otherwise the model page would list it twice. Status, gate and validation are untouched.
UPDATE model_registry SET id = 'aegis-forecast@' || version, name = 'aegis-forecast'
 WHERE kind = 'forecast' AND name <> 'aegis-forecast';
