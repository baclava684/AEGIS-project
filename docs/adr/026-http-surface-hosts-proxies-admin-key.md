# ADR-026 — Hosts, proxies, administrator key and private reads

- **Date**: 2026-12-23
- **Status**: accepted
- **Completes**: ADR-006, ADR-007

## Context

Four weaknesses, each reproduced on a demo server before the change:

- `GET /api/v1/paper` and `GET /api/v1/companies/AIR.PA` answered 200 with `Host: evil.example`. A web page can point its own name to
  `127.0.0.1` (DNS rebinding), then read the simulated portfolio and the `HUMAN` notes from the browser of the user.
- The administrator key published in this repository opened the administration of every installation where nobody had chosen another one.
- Behind a proxy, the client address was the first value of `X-Forwarded-For`, which the client writes. Thirteen sign-in attempts with
  thirteen invented addresses were never limited; the limit is ten.
- Reads are public by design (ADR-006). There was no way to close the private ones.

## Decision

1. **Known names only.** `localhost`, the names in `SITE_URL`, `HOST` and `ALLOWED_HOSTS`. Any other name receives 421 on every route.
   - IP addresses are accepted: rebinding needs a name, and Docker or a local network are often opened by address.
   - A request without `Host` is accepted: a browser always sends it, an HTTP/1.0 health check may not.
   - Exact names, no wildcard.
2. **Read `X-Forwarded-For` from the right.** `TRUST_PROXY` is the number of trusted proxies; `true` still works and means one. If the header is
   shorter than declared, or unreadable, the address of the connection is used.
3. **No published key.** It no longer opens anything, even in a database that contains it.
   - Without `DEFAULT_ADMIN_API_KEY`, the first start draws a random key.
   - In an existing database, the published key is replaced at startup. The key keeps its identifier, because alerts and conversations belong to
     it. Its sessions are closed.
   - Keys revoked on purpose are not created again.
4. **Given once, never logged.** On a terminal, the key is displayed. Without one, the output is a log (container, service, desktop
   application): the key goes to `admin-key.txt`, next to the database, readable by its owner only. The desktop application shows a window.
5. **A lost key can be replaced** with `npm run admin:key`, on the computer that holds the database.
6. **Private reads can be closed** with `REQUIRE_AUTH_FOR_PRIVATE_READS=true`. Off by default. The portfolio, the risk page and the journal then
   ask for `read:data`, the text of the notes for `read:vault`. A test reads every route of `openapi.yaml` without a session and looks for
   private data.

## Rejected alternatives

- **Refuse IP addresses too.** Stricter on paper, no protection gained, and it breaks `http://192.168.1.20:3000`.
- **A new variable for the number of proxies.** Two variables could contradict each other.
- **Only warn about the published key.** The owner decided to replace it: a warning leaves the door open.
- **Print the key in the logs of a container**, as some projects do. Logs are copied, sent elsewhere and kept.
- **Close private reads by default.** It would ask every user of a local installation to sign in. The owner asked for an option.

## Consequences

- An installation opened by a name that is neither `localhost` nor `SITE_URL` (`http://nas.local:3000`) must list it in `ALLOWED_HOSTS`. The answer and the
  log say so.
- Behind **two** proxies, `TRUST_PROXY=true` now gives the address of the first proxy: all visitors share its limits. Set `TRUST_PROXY=2`.
- Scripts and MCP clients that used the published key must receive a new one.
- `Host` does not protect against a program that runs on the same computer: it can send any name. Use the option of decision 6.
