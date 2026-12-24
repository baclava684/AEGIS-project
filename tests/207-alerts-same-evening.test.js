import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlertRule, evaluateAlerts } from '../src/engine/alerts.js';
import { marketDate } from '../src/engine/marketQuotes.js';
import { attestClose } from '../src/ingestion/quoteHistory.js';
import { nextRunAt } from '../src/scheduler/calendar.js';
import { JOB_SPECS } from '../src/scheduler/scheduler.js';
import { addBar, addCompany, freshDb } from './helpers/market-fixture.js';

const scheduleOf = (name) => JOB_SPECS.find((job) => job.name === name).schedule;

/** The first evaluation that finds the fall of a session, from the evening collection on. */
function delayAfterCollection(session, previous) {
  const db = freshDb();
  addCompany(db, 'MC.PA');
  createAlertRule(db, 'local-demo', { name: 'Falls', kind: 'price_change_pct', params: { threshold_pct: 3, direction: 'down' } }, { now: new Date(`${previous}T08:00:00Z`) });
  const collectedAt = new Date(nextRunAt(scheduleOf('ingest_quote_history'), new Date(`${session}T10:00:00Z`)).getTime() + 60_000);
  for (const [date, close] of [[previous, 100], [session, 95]]) {
    addBar(db, 'MC.PA', date, { close, source: 'quotes_history:yahoo-chart' });
    const attested = attestClose({ ticker: 'MC.PA', date, close, source: 'quotes_history:yahoo-chart' }, { now: collectedAt });
    db.prepare('UPDATE quotes_daily SET close_verified_at = ?, close_verification = ? WHERE date = ?').run(attested.close_verified_at, attested.close_verification, date);
  }
  let at = collectedAt;
  for (let i = 0; i < 2_000; i += 1) {
    at = nextRunAt(scheduleOf('evaluate_alerts'), at);
    const report = evaluateAlerts(db, { asOf: marketDate(at), now: at, allowDemoOwner: true });
    if (report.triggered) return { minutes: (at - collectedAt) / 60_000, event: report.new_events[0] };
  }
  return null;
}

test('An alert on the session of the day arrives the same evening, on a Friday too', () => {
  const wednesday = delayAfterCollection('2026-12-16', '2026-12-15');
  assert.equal(wednesday.minutes, 5);
  assert.equal(wednesday.event.date, '2026-12-16');
  assert.equal(delayAfterCollection('2026-12-18', '2026-12-17').minutes, 5);
});

test('The evaluation goes on after the last collection of prices and of publications', () => {
  const minutes = (time) => { const [h, m] = time.split(':').map(Number); return h * 60 + m; };
  const alerts = scheduleOf('evaluate_alerts');
  assert.ok(minutes(alerts.to) > minutes(scheduleOf('ingest_quote_history').dailyAt) + 15);
  assert.ok(minutes(alerts.to) > minutes(scheduleOf('ingest_regulatory').to));
  assert.equal(alerts.days, undefined, 'a collection caught up on a Saturday is evaluated on Saturday');
});
