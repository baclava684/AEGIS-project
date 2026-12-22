# LLM router — resilience and telemetry

Module: `src/engine/llm.js` (`createLlmRouter`). Tests: `tests/104-llm-router.test.js`.
The LLM only enriches the narrative and a bounded `tilt`; in case of total unavailability the layer
keeps its deterministic signal (`degraded: true`, no invented value).

## Behavior

1. **Provider order**: explicit priority first (`priority`). At equal priority, increasing
   mean latency (last 10 successful measurements); a provider without a measurement is explored
   first. Unknown latency = `null`, never `0`.
2. **Local `rpm` quota**: 60 s sliding window per provider (every request sent counts,
   retries included). A provider at its quota is skipped, **with no failure counted**; it appears in
   `sources_skipped` if everyone is saturated.
3. **Retry**: at most **1** retry on the same provider, only for `timeout`, `network`
   and 502/503/504. Delay `min(0.5·2^n; 8) s + 0.75·random s`, or `Retry-After` if it is ≤ 60 s.
   A 500 is counted but not replayed (often deterministic). A 429 triggers a wait only
   if no other provider is available and `Retry-After` ≤ 60 s; otherwise we move to the next one.
4. **Circuit breaker**: threshold of 4 consecutive failures, open for 5 min (unchanged) but only
   `rate_limit`, `timeout`, `server`, `network` and `invalid_response` (unusable 200 response) count.
5. **Router-specific cooldown** (distinct from the circuit breaker):
   - 429: `Retry-After` (capped at 10 min), otherwise 30 s — not the 5 min of an outage;
   - 401/402/403/404: 6 h, with a `warning` in health, without a new attempt;
   - other 4xx (400, 422…): no cooldown and not counted (e.g. unsupported `response_format`).

## Error classes (`err.kind`, `err.status`, `err.retryAfterMs`)

| kind | origin | counts toward the breaker | cooldown |
|---|---|---|---|
| `rate_limit` | 429 | yes | Retry-After or 30 s |
| `auth` | 401/402/403 | no | 6 h + warning |
| `not_found` | 404 | no | 6 h + warning |
| `timeout` | 408, abort/timeout | yes | circuit breaker |
| `server` | 5xx | yes | circuit breaker |
| `client` | other 4xx | no | none |
| `network` | fetch failure | yes | circuit breaker |
| `invalid_response` | non-JSON 200 | yes | circuit breaker |

`Retry-After` accepts seconds or an HTTP date (`retry-after-ms` too); invalid → `null`.
Error messages are generic (`HTTP 429`, `Network error.`): no URL, no key, no body.

## Health (`getHealth()`)

Historical fields kept. Additions per provider: `last_error_kind`, `last_error_status`,
`cooldown_kind`, `cooldown_until`, `cooldown_remaining_ms`, `cooldown_ms` (duration of the active
cooldown), `warning`, and `telemetry`: `success_count`, `failure_count`, `latencies_ms` (≤ 10),
`mean_latency_ms`, `prompt_tokens`, `completion_tokens`, `total_tokens` (from `usage`, `null` while
unknown), `rpm_limit`, `requests_last_minute`, `rpm_skips`. Root: `warnings[]`.

## Taken from litellm (ideas, MIT license, no code copied)

- `_is_cooldown_required`: 429/401/402/404/408 cool down, the other 4xx do not.
- Retry delay computation: `Retry-After` (≤ 60 s) + 0.75 jitter, otherwise exponential backoff capped at 8 s.
- `lowest_latency`: window of the last 10 latencies per deployment, negative/NaN values ignored.
- `DEFAULT_COOLDOWN_TIME_SECONDS`: short default cooldown (here 30 s for a 429).

## Limitations

- State in memory: lost on restart (no persistence of cooldowns).
- The `rpm` quota is local to the process; it does not reflect the actual quota on the provider side.
- `maxRetries` is 1 (litellm: 2) because multi-provider fallback already exists.
- Tokens are those declared by the provider; no monetary cost is computed.
- No retry without `response_format` on 400 (litellm's `drop_params` idea not adopted).
- A retry's wait time adds to the latency of `analyzeLayer` (up to ~1.25 s; 60 s for a 429 on the last provider).
