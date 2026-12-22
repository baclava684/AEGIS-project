# ADR-005: Source selection, legal compliance and redundancy

- **Status**: Accepted
- **Date**: 2026-12-01

## Context
Financial and community data are subject to strict licences and terms of use.

## Decision
- Required redundancy: 2 price sources (`quotes_primary`, `quotes_fallback`) and 3 independent RSS news feeds (`news_rss_1..3`).
- No source protected by a paywall or captcha is circumvented: paid or authenticated connectors are declared in `.env.example` and enabled only when the user provides their legitimate access.
- Discord: only servers where the user is a member with authorized access (`bot_official` or `authorized_export`).
- Without live configuration (`ENABLE_LIVE_FETCH=false`), the application works deterministically on its local database and explicitly reports the provenance of each data item.
