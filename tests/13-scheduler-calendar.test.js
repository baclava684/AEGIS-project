import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { nextRunAt, zonedParts, zonedTimeToUtc, describeSchedule } from '../src/scheduler/calendar.js';
import { JOB_SPECS, JobScheduler } from '../src/scheduler/scheduler.js';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';

const PARIS = 'Europe/Paris';
const at = (iso) => new Date(iso);
const hhmm = (date, tz = PARIS) => {
  const p = zonedParts(date, tz);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
};
const ymd = (date, tz = PARIS) => {
  const p = zonedParts(date, tz);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
};

test('Calendrier : conversions de fuseau (heure locale ↔ UTC, heure d’hiver et d’été)', () => {
  // 2026-12-02 est en heure d'hiver (UTC+1) : 09:00 Paris = 08:00 UTC
  assert.equal(zonedTimeToUtc({ year: 2026, month: 12, day: 2, hour: 9, minute: 0 }, PARIS).toISOString(), '2026-12-02T08:00:00.000Z');
  // 2026-07-15 est en heure d'été (UTC+2) : 09:00 Paris = 07:00 UTC
  assert.equal(zonedTimeToUtc({ year: 2026, month: 7, day: 15, hour: 9, minute: 0 }, PARIS).toISOString(), '2026-07-15T07:00:00.000Z');
  // Un autre fuseau est respecté
  assert.equal(zonedTimeToUtc({ year: 2026, month: 12, day: 2, hour: 9, minute: 0 }, 'America/New_York').toISOString(), '2026-12-02T14:00:00.000Z');
  const p = zonedParts(at('2026-12-02T08:30:00Z'), PARIS);
  assert.deepEqual([p.year, p.month, p.day, p.hour, p.minute, p.weekday], [2026, 12, 2, 9, 30, 3]); // mercredi
  assert.equal(zonedParts(at('2026-12-06T22:30:00Z'), PARIS).weekday, 0); // dimanche 23:30 à Paris (UTC+1)
});

test('Calendrier : les 30 jobs respectent leur fenêtre documentée', () => {
  const spec = (name) => JOB_SPECS.find((s) => s.name === name).schedule;

  // Mercredi 09:30 Paris : les cours passent, la prochaine exécution est une minute plus tard
  const wed = at('2026-12-02T08:30:00Z');
  assert.equal(hhmm(nextRunAt(spec('ingest_quotes'), wed)), '09:31');
  // Mercredi 18:00 Paris (marché fermé) : prochaine ouverture le jeudi à 09:00
  const wedEve = at('2026-12-02T17:00:00Z');
  const nextQuotes = nextRunAt(spec('ingest_quotes'), wedEve);
  assert.equal(hhmm(nextQuotes), '09:00');
  assert.equal(ymd(nextQuotes), '2026-12-03');
  // Vendredi 18:00 → lundi 09:00 (le week-end est ignoré)
  const friEve = at('2026-12-04T17:00:00Z');
  const monday = nextRunAt(spec('ingest_quotes'), friEve);
  assert.equal(ymd(monday), '2026-12-07');
  assert.equal(hhmm(monday), '09:00');
  // Une fenêtre qui vient de s'ouvrir ne renvoie pas l'heure passée
  assert.equal(ymd(nextRunAt(spec('ingest_quotes'), at('2026-12-02T07:59:00Z'))), '2026-12-02');

  // Information réglementée AMF : horaire 06:00–22:00 Paris, tous les jours ; 22:30 → lendemain 06:00.
  assert.equal(hhmm(nextRunAt(spec('ingest_regulatory'), wed)), '10:30');
  const lateReg = nextRunAt(spec('ingest_regulatory'), at('2026-12-02T21:30:00Z'));
  assert.equal(ymd(lateReg), '2026-12-03');
  assert.equal(hhmm(lateReg), '06:00');

  // 24/7 : simple intervalle
  assert.equal(nextRunAt(spec('ingest_news'), wed).getTime() - wed.getTime(), 15 * 60_000);
  assert.equal(nextRunAt(spec('vault_sync'), wed).getTime() - wed.getTime(), 5 * 60_000);
  assert.equal(nextRunAt(spec('healthcheck'), wed).getTime() - wed.getTime(), 60_000);
  // Alertes : toutes les 5 min, 07:00–23:00, tous les jours.
  assert.equal(hhmm(nextRunAt(spec('evaluate_alerts'), wed)), '09:35');
  const saturday = nextRunAt(spec('evaluate_alerts'), at('2026-12-05T22:00:00Z'));
  assert.equal(ymd(saturday), '2026-12-06');
  assert.equal(hhmm(saturday), '07:00');

  // Discord : 07:00–23:00 ; à 23:30 on attend le lendemain 07:00
  const late = at('2026-12-02T22:30:00Z');
  assert.equal(hhmm(nextRunAt(spec('discord_ingest'), late)), '07:00');
  assert.equal(ymd(nextRunAt(spec('discord_ingest'), late)), '2026-12-03');
  // 06:10 Paris (fenêtre fermée) → ouverture 07:00 ; 07:10 Paris (fenêtre ouverte) → tick suivant
  assert.equal(hhmm(nextRunAt(spec('discord_ingest'), at('2026-12-02T05:10:00Z'))), '07:00');
  assert.equal(hhmm(nextRunAt(spec('discord_ingest'), at('2026-12-02T06:10:00Z'))), '07:40');

  // Quotidiens : avant l'heure → le jour même ; après → le lendemain
  assert.equal(ymd(nextRunAt(spec('ingest_dividends'), at('2026-12-02T05:00:00Z'))), '2026-12-02');
  assert.equal(hhmm(nextRunAt(spec('ingest_dividends'), at('2026-12-02T05:00:00Z'))), '06:10');
  assert.equal(ymd(nextRunAt(spec('ingest_dividends'), at('2026-12-02T05:30:00Z'))), '2026-12-03');
  assert.equal(hhmm(nextRunAt(spec('ingest_earnings'), at('2026-12-02T05:00:00Z'))), '06:20');
  assert.equal(hhmm(nextRunAt(spec('resolve_forecasts'), at('2026-12-02T08:00:00Z'))), '19:00');
  assert.equal(hhmm(nextRunAt(spec('vault_backup'), at('2026-12-02T08:00:00Z'))), '03:00');
  assert.equal(ymd(nextRunAt(spec('vault_backup'), at('2026-12-02T08:00:00Z'))), '2026-12-03');

  // Hebdomadaires : dimanche 18:00 / 04:00, lundi 05:30 / 07:00 (heure de Paris)
  const sunday = nextRunAt(spec('forecast_run'), at('2026-12-02T08:00:00Z')); // mercredi
  assert.equal(ymd(sunday), '2026-12-06');
  assert.equal(hhmm(sunday), '18:00');
  const sunday2 = nextRunAt(spec('forecast_run'), at('2026-12-06T16:00:00Z')); // dimanche 17:00 Paris
  assert.equal(ymd(sunday2), '2026-12-06');
  assert.equal(hhmm(sunday2), '18:00');
  const sunday3 = nextRunAt(spec('forecast_run'), at('2026-12-06T17:30:00Z')); // dimanche 18:30 Paris → semaine suivante
  assert.equal(ymd(sunday3), '2026-12-13');
  assert.equal(hhmm(nextRunAt(spec('integrity_check'), at('2026-12-02T08:00:00Z'))), '04:00');
  const mondayReport = nextRunAt(spec('weekly_report'), at('2026-12-02T08:00:00Z'));
  assert.equal(ymd(mondayReport), '2026-12-07');
  assert.equal(hhmm(mondayReport), '07:00');
  assert.equal(hhmm(nextRunAt(spec('score_and_learn'), at('2026-12-07T04:00:00Z'))), '05:30');

  // Tous les jobs produisent une date future, et le libellé est lisible
  for (const s of JOB_SPECS) {
    const next = nextRunAt(s.schedule, wed);
    assert.ok(next.getTime() > wed.getTime(), `${s.name} doit être planifié dans le futur`);
    assert.ok(next.getTime() - wed.getTime() <= 8 * 24 * 3600_000, `${s.name} doit être planifié sous 8 jours`);
    assert.ok(describeSchedule(s.schedule).length > 3);
  }
  assert.throws(() => nextRunAt({}, wed), /Invalid schedule/);
});

test('Scheduler : start() arme les 30 jobs sur leur prochaine échéance, exécute puis réarme ; runJob() ignore les fenêtres', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-cal-'));
  const db = openDatabase(path.join(tmp, 'cal.db'));
  migrateUp(db);
  const silent = { info() {}, warn() {}, error() {} };
  try {
    const scheduler = new JobScheduler({ db, vault: null, ingestion: null, pipeline: null, logger: silent, timezone: PARIS });
    scheduler.start();
    assert.equal(scheduler.timers.length, 30);
    assert.equal(Object.keys(scheduler.nextRuns).length, 30);
    for (const s of JOB_SPECS) {
      const next = new Date(scheduler.nextRuns[s.name]);
      assert.ok(next.getTime() > Date.now() - 1000, `${s.name} planifié`);
    }
    const status = scheduler.getJobsStatus();
    assert.ok(status.ingest_quotes.next_run_at, 'la prochaine exécution est exposée');
    assert.match(status.ingest_quotes.schedule, /every 60 s \(09:00–17:35\)/);
    scheduler.stop();
    assert.equal(scheduler.timers.length, 0);
    assert.deepEqual(scheduler.nextRuns, {});

    // Un job « dans 20 ms » s'exécute puis est réarmé
    const fast = new JobScheduler({
      db, vault: null, ingestion: null, pipeline: null, logger: silent, timezone: PARIS,
      specs: [{ name: 'healthcheck', schedule: { everyMs: 20 }, timeoutMs: 2_000, window: 'test', retries: 1 }],
    });
    fast.start();
    // As long as it takes on a busy computer: a fixed wait of 140 ms was not always enough for a second run.
    const count = (table) => db.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE job = 'healthcheck'`).get().c;
    const until = async (done) => { for (const end = Date.now() + 10_000; !done() && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 10)); };
    await until(() => count('job_runs') >= 2);
    assert.ok(fast.timers.length <= 1, 'les timers déclenchés ne s’accumulent pas');
    fast.stop();
    await until(() => count('job_locks') === 0); // a run may have been going on
    const runs = count('job_runs');
    assert.ok(runs >= 2, `le job doit s'être exécuté plusieurs fois (${runs})`);
    assert.equal(count('job_locks'), 0, 'verrou libéré');

    // runJob() fonctionne même hors fenêtre (déclenchement manuel)
    const manual = await scheduler.runJob('ingest_quotes');
    assert.equal(manual.status, 'ok');
  } finally {
    closeDatabase(db);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
