-- Rôles nommés et dernière utilisation des clés API (cahier des charges §5.9).
-- Le rôle est un libellé d'administration ; l'autorisation reste portée par scopes_json.
ALTER TABLE api_keys ADD COLUMN role TEXT
  CHECK (role IS NULL OR role IN ('viewer', 'analyst', 'researcher', 'admin', 'owner', 'custom'));
ALTER TABLE api_keys ADD COLUMN last_used_at TEXT;

-- Compatibilité : avant 016, toute clé admin:jobs pouvait émettre des clés admin. Elle conserve
-- exactement ce pouvoir via le nouveau scope admin:owner ; les nouvelles clés « admin » ne l'auront pas.
UPDATE api_keys
SET scopes_json = json_insert(scopes_json, '$[#]', 'admin:owner'), role = 'owner'
WHERE json_valid(scopes_json) AND json_type(scopes_json) = 'array'
  AND EXISTS (SELECT 1 FROM json_each(api_keys.scopes_json) WHERE value = 'admin:jobs')
  AND NOT EXISTS (SELECT 1 FROM json_each(api_keys.scopes_json) WHERE value = 'admin:owner');
