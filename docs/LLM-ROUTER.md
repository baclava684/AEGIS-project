# Router LLM — résilience et télémétrie

Module : `src/engine/llm.js` (`createLlmRouter`). Tests : `tests/104-llm-router.test.js`.
Le LLM n'enrichit que la narration et un `tilt` borné ; en cas d'indisponibilité totale la couche
garde son signal déterministe (`degraded: true`, aucune valeur inventée).

## Comportement

1. **Ordre des fournisseurs** : priorité explicite d'abord (`priority`). À priorité égale, la latence
   moyenne (10 dernières mesures réussies) croissante ; un fournisseur sans mesure est exploré en
   premier. Latence inconnue = `null`, jamais `0`.
2. **Quota local `rpm`** : fenêtre glissante de 60 s par fournisseur (chaque requête envoyée compte,
   retries inclus). Un fournisseur à son quota est sauté, **sans échec compté** ; il apparaît dans
   `sources_skipped` si tout le monde est saturé.
3. **Retry** : au plus **1** reprise sur le même fournisseur, uniquement pour `timeout`, `network`
   et 502/503/504. Délai `min(0,5·2^n ; 8) s + 0,75·aléa s`, ou `Retry-After` s'il est ≤ 60 s.
   Un 500 est compté mais n'est pas rejoué (souvent déterministe). Un 429 ne déclenche une attente
   que si aucun autre fournisseur n'est disponible et que `Retry-After` ≤ 60 s ; sinon on passe au suivant.
4. **Disjoncteur** : seuil 4 échecs consécutifs, ouverture 5 min (inchangé) mais seuls
   `rate_limit`, `timeout`, `server`, `network` et `invalid_response` (réponse 200 inexploitable) comptent.
5. **Refroidissement propre au router** (distinct du disjoncteur) :
   - 429 : `Retry-After` (plafonné à 10 min) sinon 30 s — pas les 5 min d'une panne ;
   - 401/402/403/404 : 6 h, avec `warning` dans la santé, sans nouvel essai ;
   - autres 4xx (400, 422…) : aucun refroidissement ni compte (ex. `response_format` non supporté).

## Classes d'erreur (`err.kind`, `err.status`, `err.retryAfterMs`)

| kind | origine | compte au disjoncteur | refroidissement |
|---|---|---|---|
| `rate_limit` | 429 | oui | Retry-After ou 30 s |
| `auth` | 401/402/403 | non | 6 h + avertissement |
| `not_found` | 404 | non | 6 h + avertissement |
| `timeout` | 408, abort/timeout | oui | disjoncteur |
| `server` | 5xx | oui | disjoncteur |
| `client` | autres 4xx | non | aucun |
| `network` | échec de fetch | oui | disjoncteur |
| `invalid_response` | 200 non JSON | oui | disjoncteur |

`Retry-After` accepte des secondes ou une date HTTP (`retry-after-ms` aussi) ; invalide → `null`.
Les messages d'erreur sont génériques (`HTTP 429`, `Erreur réseau.`) : ni URL, ni clé, ni corps.

## Santé (`getHealth()`)

Champs historiques conservés. Ajouts par fournisseur : `last_error_kind`, `last_error_status`,
`cooldown_kind`, `cooldown_until`, `cooldown_remaining_ms`, `cooldown_ms` (durée du refroidissement
actif), `warning`, et `telemetry` : `success_count`, `failure_count`, `latencies_ms` (≤ 10),
`mean_latency_ms`, `prompt_tokens`, `completion_tokens`, `total_tokens` (depuis `usage`, `null` tant
qu'inconnus), `rpm_limit`, `requests_last_minute`, `rpm_skips`. Racine : `warnings[]`.

## Repris de litellm (idées, licence MIT, aucun code copié)

- `_is_cooldown_required` : 429/401/402/404/408 refroidissent, les autres 4xx non.
- Calcul du délai de retry : `Retry-After` (≤ 60 s) + jitter 0,75, sinon backoff exponentiel plafonné à 8 s.
- `lowest_latency` : fenêtre des 10 dernières latences par déploiement, valeurs négatives/NaN ignorées.
- `DEFAULT_COOLDOWN_TIME_SECONDS` : cooldown court par défaut (ici 30 s pour un 429).

## Limites

- État en mémoire : perdu au redémarrage (aucune persistance des refroidissements).
- Le quota `rpm` est local au processus ; il ne reflète pas le quota réel côté fournisseur.
- `maxRetries` vaut 1 (litellm : 2) car le repli multi-fournisseurs existe déjà.
- Les tokens sont ceux déclarés par le fournisseur ; aucun coût monétaire n'est calculé.
- Pas de réessai sans `response_format` sur 400 (idée `drop_params` de litellm non reprise).
- Le temps d'attente d'un retry s'ajoute à la latence de `analyzeLayer` (jusqu'à ~1,25 s ; 60 s pour un 429 sur le dernier fournisseur).
