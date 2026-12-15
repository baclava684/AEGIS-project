-- Retire les scopes introduits par 016 ; une clé qui n'avait que ces scopes n'accorde plus rien.
UPDATE api_keys
SET scopes_json = (
  SELECT COALESCE(json_group_array(value), '[]') FROM json_each(api_keys.scopes_json)
  WHERE value NOT IN ('admin:owner', 'research:run', 'read:audit')
)
-- Lignes non-tableau laissées intactes : ne jamais transformer une valeur illisible en clé valide.
WHERE json_valid(scopes_json) AND json_type(scopes_json) = 'array';
ALTER TABLE api_keys DROP COLUMN last_used_at;
ALTER TABLE api_keys DROP COLUMN role;
