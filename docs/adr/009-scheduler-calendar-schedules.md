# ADR-009 : Cadences calendaires des jobs dans un fuseau explicite

- **Statut** : Accepté
- **Date** : 2026-12-02

## Contexte
Les 13 jobs déclaraient une fenêtre lisible (« Dimanche 18:00 CET », « 09:00-17:35 CET ouvrés ») mais étaient tous programmés par un `setInterval` sur un `intervalMs` : le rapport hebdomadaire partait 7 jours après le démarrage du processus, les cours étaient récupérés la nuit et le week-end, et un redémarrage décalait toutes les cadences. L'en-tête de `/admin/jobs` ne pouvait donc pas exposer une prochaine échéance fiable.

## Décision
- Chaque `JOB_SPECS` porte une `schedule` explicite, de trois formes : `{ everyMs, days?, from?, to? }`, `{ dailyAt: 'HH:MM' }`, `{ weeklyAt: { weekday, at } }` (0 = dimanche).
- La résolution est faite par `src/scheduler/calendar.js` — fonctions pures, sans dépendance, testées sur les changements d'heure (UTC+1 / UTC+2) : conversion heure locale → UTC par itération (`Intl.DateTimeFormat`), fenêtre ouvrée, jours autorisés, passage au jour suivant.
- Le fuseau est configurable (`TIMEZONE`, défaut `Europe/Paris`) et transmis de `src/config.js` → `src/app.js` → `JobScheduler({ timezone })`.
- Chaque job est armé par un `setTimeout` sur sa prochaine échéance puis réarmé après exécution ; `start()` arme les 13 jobs, `stop()` les désarme. `runJob()` (déclenchement manuel, API d'administration) ignore volontairement les fenêtres.
- `GET /api/v1/admin/jobs` expose `schedule` (libellé), `next_run_at` par job et `next_runs` global.

## Conséquences
- Le comportement est déterministe et vérifiable hors horloge réelle (`tests/13-scheduler-calendar.test.js`), y compris l'heure d'été.
- Les fenêtres documentées sont désormais appliquées ; un job manqué pendant l'arrêt du processus ne rattrape pas les occurrences passées (il repart de la prochaine), ce qui est le comportement attendu pour les cours et les news.
