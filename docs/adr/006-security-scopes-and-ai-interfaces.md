# ADR-006: Security, API scopes and transferable AI interfaces

- **Status**: Accepted
- **Date**: 2026-12-01

## Context
Other authorized AIs must be able to read the vault, run a forecast or resolve a forecast without access to excessive privileges and without compromising traceability.

## Decision
- Authentication of AI calls via SHA-256 hashed Bearer keys with granular scopes (`read:data`, `read:vault`, `write:vault`, `write:analyses`, `admin:jobs`).
- Exposure of a stdio JSON-RPC 2.0 MCP server (`src/mcp/server.js`) and an HTTP endpoint (`/api/v1/mcp/call`) sharing exactly the same controllers (`src/mcp/tools.js`), the same scope checks and the same `audit_log`.
- Full specification in `openapi.yaml`, `MCP.md`, `AGENTS.md` and `RUNBOOK.md`.
