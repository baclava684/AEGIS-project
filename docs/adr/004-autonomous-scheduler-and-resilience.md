# ADR-004 : Autonomie sans IA connectée, scheduler et reprise sur incident

- **Statut** : Accepté
- **Date** : 2026-12-01

## Contexte
L'application doit fonctionner en continu sans dépendre d'une session IA active, gérer les coupures de sources et reprendre proprement après arrêt brutal.

## Décision
- Un scheduler interne (`src/scheduler/scheduler.js`) gère les 13 tâches planifiées avec verrou distribué SQLite (`job_locks`), journal `job_runs` et backoff exponentiel (2/8/30 s).
- Au démarrage, `recoverInterruptedJobs()` détecte les exécutions restées en statut `running`, purge leurs verrous orphelins, rejoue `vault_queue` et relance les jobs interrompus de manière idempotente.
- Les sources externes sont isolées derrière des circuit breakers (5 échecs → OPEN 10 min → HALF_OPEN) et un cache SWR, avec bannière de mode dégradé visible dans l'UI.
