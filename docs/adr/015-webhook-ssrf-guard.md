# ADR-015 — Alert webhooks: block list and filtered DNS resolution

- **Date**: 2026-12-21
- **Status**: accepted
- **Scope**: `src/engine/alertNotify.js`

## Context

Generic webhooks accept a URL supplied by an authenticated user. The SSRF
guard was lexical: it let through `https://[::ffff:7f00:1]/` (127.0.0.1),
`https://[::ffff:a9fe:a9fe]/` (cloud metadata), NAT64, multicast, `localhost.` and any
public name resolving to a private address (`127.0.0.1.nip.io`, DNS rebinding).

## Decision

- `net.BlockList` block list (RFC 6890 IPv4/IPv6 ranges); IPv4 extracted from mapped
  IPv6; local names (`.localhost`, `.local`, `.lan`, `.internal`, `.home.arpa`, without a dot)
  rejected.
- Sending via `https.request` with a filtered `lookup`: resolved addresses are checked at
  the very moment of connection, which removes the window between validation and sending. No
  redirect is followed; the response body is bounded to 64 KiB.
- An injected `fetchImpl` implementation remains possible for tests.

## Consequences

- A webhook to an internal target fails (`WEBHOOK_FORBIDDEN_ADDRESS`), with no TCP connection.
- NAT64 prefixes are rejected wholesale, including toward a public IPv4: accepted limit.
- Behind a mandatory outbound HTTP proxy, direct sending fails (as native `fetch` did
  before): configure a direct egress for webhook hosts.
