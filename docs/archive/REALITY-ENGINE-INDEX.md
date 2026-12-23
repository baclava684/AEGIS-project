# "Reality Engine" deliverables index

The specification asks for 18 documents. Most of these topics are already covered by the repository
documentation; they are not duplicated. This table points to the authoritative document.

| Requested deliverable | Reference document |
|---|---|
| PROJECT_BASELINE | `PROJECT_AUDIT.md`, `IMPLEMENTATION_STATUS.md` |
| ARCHITECTURE_CURRENT | `ARCHITECTURE.md`, `ARCHITECTURE_MAP.md` |
| ARCHITECTURE_TARGET | `docs/TARGET-ARCHITECTURE.md`, `docs/V8-ARCHITECTURE-DESIGN.md` |
| IMPLEMENTATION_PLAN | `docs/PLAN-PRIORISE.md`, `TASK_BACKLOG.md`, `NEXT_ACTIONS.md` |
| Data sourcing plan | **`docs/DATA-SOURCING-PLAN.md`** (new) |
| FEATURE_TRUTH_TABLE | **`docs/FEATURE_TRUTH_TABLE.md`** (new) |
| DATA_PROVIDER_MATRIX | **`docs/DATA_PROVIDER_MATRIX.md`** (new), `docs/PROVIDER-REGISTRY.md` |
| DATA_SCHEMA | `migrations/*.up.sql` (source of truth), `openapi.yaml` |
| DATA_QUALITY_AND_PROVENANCE | `docs/SOURCE-PROVENANCE-POLICY.md`, `docs/CROSSREF-PROVENANCE.md` |
| REPOSITORY_EVALUATION | `REPOSITORY_INTELLIGENCE.md`, `docs/REPO-EVALUATION-MATRIX.md`, `docs/oss/` |
| SECURITY_REVIEW | `SECURITY_AUDIT.md`, `docs/oss/SECURITY-SCAN.md` |
| THREAT_MODEL | `SECURITY.md`, `docs/SECURITY-OPERATIONS.md`, `docs/PERMISSIONS.md` |
| OBSIDIAN_INTEGRATION | `docs/OBSIDIAN-ORGANISATION.md` |
| ENVIRONMENT_SETUP | `README.md`, `docs/GETTING-STARTED.md`, `.env.example`, `CONTRIBUTING.md` |
| DEPLOYMENT | `RUNBOOK.md`, `docs/READINESS.md` |
| TEST_STRATEGY | `TESTS.md` |
| KNOWN_LIMITATIONS | `docs/LIMITATIONS-ROADMAP.md`, `TECH_DEBT.md` |
| OPERATIONS_RUNBOOK | `RUNBOOK.md`, `docs/MAINTENANCE.md` |
| CHANGELOG_IMPLEMENTATION | `EXECUTION_LOG.md`, git history |

Machine status of providers (never exposes a secret), from `GET /health` (sources and circuit breaker health) and
Admin › Providers (`/api/v1/admin/providers`, authenticated).
