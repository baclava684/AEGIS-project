# Roles and permissions

Date: 15 December 2026 · migration `016_api_key_roles` · specification §5.9.

## Before / after

**Before**: five scopes (`read:data`, `read:vault`, `write:vault`, `write:analyses`, `admin:jobs`),
ticked one by one when creating a key. `admin:jobs` granted everything, including issuing
other `admin:jobs` keys. The quantitative lab and the audit were reserved for `admin:jobs`.
No role name, no last-used date, revocation without confirmation.

**After**:

- `src/security/roles.js`: 8 described scopes, 5 strictly increasing roles (`viewer`, `analyst`,
  `researcher`, `admin`, `owner`), a capability matrix whose "roles" column is **derived**
  from the scopes (never typed by hand, checked by a test).
- New scopes: `research:run` (quantitative lab, without administration) and `read:audit`.
  `admin:owner` reserves the management of administrator keys for the owner.
- `src/security/auth.js`: creation by role or by scopes (mutually exclusive), anti-escalation, role
  change, last-owner lockout protection, `last_used_at` (at most one write per minute).
- API: `POST /api/v1/admin/api-keys` (`role` field), `POST /api/v1/admin/api-keys/{id}/role`,
  `GET /api/v1/admin/permissions`; lab under `research:run`, audit under `read:audit`.
- `/admin`: role and last use per key, creation by role (free scopes via
  "Custom"), confirmed role change and revocation, matrix table.

## Matrix

| Capability | Scope | Viewer | Analyst | Researcher | Admin | Owner |
|---|---|:-:|:-:|:-:|:-:|:-:|
| Read data, analyses, signals | `read:data` | ✓ | ✓ | ✓ | ✓ | ✓ |
| Read the vault context | `read:vault` | ✓ | ✓ | ✓ | ✓ | ✓ |
| Run analyses, reports, journal | `write:analyses` | — | ✓ | ✓ | ✓ | ✓ |
| Write to the vault | `write:vault` | — | — | ✓ | ✓ | ✓ |
| Quantitative lab | `research:run` | — | — | ✓ | ✓ | ✓ |
| Consult the audit | `read:audit` | — | — | — | ✓ | ✓ |
| Operations (jobs, vault, SEC, providers, access) | `admin:jobs` | — | — | — | ✓ | ✓ |
| Non-administrator API keys | `admin:jobs` | — | — | — | ✓ | ✓ |
| Administrator API keys | `admin:owner` | — | — | — | — | ✓ |

Source of truth: `GET /api/v1/admin/permissions` (the table above is a readable copy of it).

## Rules enforced server-side

1. Every route checks its scope; a hidden button is never a boundary.
2. `admin:jobs` covers all business scopes; `admin:owner` is covered by no other scope.
3. Anti-escalation: only scopes you hold can be granted; creating, changing or revoking a key that carries
   `admin:jobs` or `admin:owner` requires `admin:owner`. Creation refusals are audited.
4. A key cannot change its own role or revoke itself.
5. The last active owner key can be neither revoked nor downgraded through the API. A local
   operations call (without an HTTP actor) remains possible to respond to an incident.
6. A public access request never obtains `admin:jobs` or `admin:owner`.
7. MCP HTTP bridge: API key mandatory (no session cookie) and a scope specific to each tool.

## Compatibility

Migration 016 adds `admin:owner` (`owner` role) to existing `admin:jobs` keys: they keep
exactly their previous power. Other keys keep their scopes; their role is deduced on
read (`custom` if there is no exact match). The rollback removes `admin:owner`,
`research:run` and `read:audit`, then drops the columns; a key that had only these scopes
then grants nothing (safe choice).

## Verification

- `node --test tests/57-roles.test.js`: definitions, derived matrix, up/down/up migration with an invalid
  JSON row left intact, 401/403/200 by role on 7 routes, business writes, MCP bridge,
  anti-escalation (creation, role, revocation), lockout protection, access request, `last_used_at`.
- `tests/browser/roles-admin.cjs` (optional, isolated instance): creation by role, lab access
  200 / audit 403 for the researcher, declined confirmations with no write, effective role change,
  revocation; axe WCAG 2.2 AA on the whole admin page, 1440/390 px, light and dark themes.

## Independent security review

No privilege escalation or XSS found. Findings fixed and tested:

1. A signed-in viewer/analyst/researcher stayed stuck on `/admin` (admin calls returning 403) and
   therefore could not reach the lab → "My session" page with no admin call, link to the
   lab if `research:run`; lab message fixed (real browser check).
2. Migration 016 on a row with non-array JSON scopes: `owner` label without the scope (up) and
   conversion into a valid array (rollback) → updates restricted to JSON arrays.
3. The lockout-protection counter counted an `['admin:owner']`-only key → now also requires `admin:jobs`;
   `admin:owner` without `admin:jobs` is refused at creation (400).
4. A custom key appeared as "Viewer" in the selector → "Custom" option
   disabled and selected, applying refused without an explicit choice.
5. Role change refusals not audited → `api_key_role_change_denied`.

Notes not fixed: the lockout protection is not reachable through the API today (a key cannot
act on itself) and remains defense in depth; several processes sharing the database
could revoke each other (single-instance deployment recommended); the
`last_used_at` write can wait up to `busy_timeout` if another writer holds the lock.
**After migration, reassign the `admin` role to automation keys that became `owner`.**

## Limitations

- Principals are still **API keys**: no named accounts with password, MFA or
  profiles. The "last sign-in" is the last use of the key (one-minute resolution).
- Provider keys (`docs/PROVIDER-REGISTRY.md`) are instance secrets managed by
  `admin:jobs`, not per user.
- No per-resource permission (per strategy, per portfolio): granularity is at route level.
