# ADR-006 : Sécurité, scopes API et interfaces IA transmissibles

- **Statut** : Accepté
- **Date** : 2026-12-01

## Contexte
D'autres IA autorisées doivent pouvoir consulter le vault, lancer une prévision ou résoudre un forecast sans accéder à des privilèges excessifs ni compromettre la traçabilité.

## Décision
- Authentification des appels IA via clés Bearer hashées SHA-256 à scopes granulaires (`read:data`, `read:vault`, `write:vault`, `write:analyses`, `admin:jobs`).
- Exposition d'un serveur MCP stdio JSON-RPC 2.0 (`src/mcp/server.js`) et d'un point HTTP (`/api/v1/mcp/call`) partageant exactement les mêmes contrôleurs (`src/mcp/tools.js`), le même contrôle de scopes et le même journal `audit_log`.
- Spécification complète dans `openapi.yaml`, `MCP.md`, `AGENTS.md` et `RUNBOOK.md`.
