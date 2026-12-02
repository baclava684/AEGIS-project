# DEPENDENCIES.md — Inventaire et justifications

**Budget contractuel (§11.2)** : ≤ 25 paquets runtime externes.
**État réel** : **0 paquet runtime externe** (`dependencies: {}`, `devDependencies: {}`).

## Modules natifs Node.js 22 utilisés

| Module natif | Rôle | Alternative tierce écartée et pourquoi |
|---|---|---|
| `node:sqlite` (`DatabaseSync`) | Stockage SQLite transactionnel (WAL, migrations, verrous distribués) | `better-sqlite3` / `prisma` — compilation native C++ fragile, surface supply-chain inutile. |
| `node:http` | Serveur HTTP, API REST, `/health`, en-têtes de sécurité | `express` / `fastify` — surcouche superflue pour ~20 routes typées. |
| `node:crypto` | SHA-256 (hashes vault & clés API), HMAC-SHA256 (sessions), nonces CSP | `bcryptjs` / `jsonwebtoken` — inutile pour des clés aléatoires 192 bits. |
| `node:test` + `node:assert` | Tests unitaires, d'intégration et de résilience | `jest` / `vitest` — 200+ sous-dépendances pour le même résultat. |
| `node:fs` / `node:child_process` | Accès direct vault Obsidian (Mode 1) + commits Git locaux |
| `fetch` (runtime) | Connecteurs live et synchronisation bot Discord, uniquement si activés | `axios` / `undici` — `fetch` est natif et suffisant. | Librairies wrapper inutiles. |
| SVG + CSS + JS vanilla | Dataviz (bande P10–P90, calibration, courbes stratégies, graphe Obsidian) et animations | `chart.js` / `d3` / `gsap` — 100–300 Ko évités, budget JS gzip divisé par 5. |
