# Index des livrables « Reality Engine »

Le cahier demande 18 documents. La plupart de ces sujets sont déjà couverts par la documentation du
dépôt ; ils ne sont pas dupliqués. Ce tableau renvoie vers le document qui fait foi.

| Livrable demandé | Document de référence |
|---|---|
| PROJECT_BASELINE | `PROJECT_AUDIT.md`, `IMPLEMENTATION_STATUS.md` |
| ARCHITECTURE_CURRENT | `ARCHITECTURE.md`, `ARCHITECTURE_MAP.md` |
| ARCHITECTURE_TARGET | `docs/TARGET-ARCHITECTURE.md`, `docs/V8-ARCHITECTURE-DESIGN.md` |
| IMPLEMENTATION_PLAN | `docs/PLAN-PRIORISE.md`, `TASK_BACKLOG.md`, `NEXT_ACTIONS.md` |
| Plan d’approvisionnement en données | **`docs/DATA-SOURCING-PLAN.md`** (nouveau) |
| FEATURE_TRUTH_TABLE | **`docs/FEATURE_TRUTH_TABLE.md`** (nouveau) |
| DATA_PROVIDER_MATRIX | **`docs/DATA_PROVIDER_MATRIX.md`** (nouveau), `docs/PROVIDER-REGISTRY.md` |
| DATA_SCHEMA | `migrations/*.up.sql` (source de vérité), `openapi.yaml` |
| DATA_QUALITY_AND_PROVENANCE | `docs/SOURCE-PROVENANCE-POLICY.md`, `docs/CROSSREF-PROVENANCE.md` |
| REPOSITORY_EVALUATION | `REPOSITORY_INTELLIGENCE.md`, `docs/REPO-EVALUATION-MATRIX.md`, `docs/oss/` |
| SECURITY_REVIEW | `SECURITY_AUDIT.md`, `docs/oss/SECURITY-SCAN.md` |
| THREAT_MODEL | `SECURITY.md`, `docs/PERMISSIONS.md` |
| OBSIDIAN_INTEGRATION | `docs/OBSIDIAN-ORGANISATION.md` |
| ENVIRONMENT_SETUP | `README.md`, `.env.example`, `CONTRIBUTING.md` |
| DEPLOYMENT | `RUNBOOK.md`, `docs/READINESS.md` |
| TEST_STRATEGY | `TESTS.md` |
| KNOWN_LIMITATIONS | `docs/LIMITATIONS-ROADMAP.md`, `TECH_DEBT.md` |
| OPERATIONS_RUNBOOK | `RUNBOOK.md`, `docs/MAINTENANCE.md` |
| CHANGELOG_IMPLEMENTATION | `EXECUTION_LOG.md`, historique git |

Statut machine des fournisseurs, sans secret : `GET /health` (sources et santé des disjoncteurs) et
Admin › Fournisseurs (`/api/v1/admin/providers`, authentifié).
