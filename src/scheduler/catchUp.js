/**
 * Jobs missed while AEGIS was off (ADR-042). Without this, a computer switched off every evening never gets a forecast: they are computed at 19:05.
 */
import { nextRunAt, previousRunAt } from './calendar.js';

/** What feeds the others comes first; the long checks come last. A job that is not listed comes at the end. */
const ORDER = ['vault_backup', 'ingest_universe', 'ingest_reference', 'ingest_quote_history', 'ingest_dividends', 'ingest_earnings', 'ingest_fundamentals', 'ingest_insider', 'ingest_political',
  'resolve_forecasts', 'score_and_learn', 'forecast_daily', 'forecast_run', 'paper_process', 'intelligence_refresh', 'weekly_report', 'integrity_check', 'model_validation', 'strategy_validation'];
/** The daily and the weekly forecasts are the same work. */
const SAME_WORK = [['forecast_daily', 'forecast_run']];
/** Due so soon that the ordinary schedule will do it. */
const SOON_MS = 10 * 60_000;

const rank = (name) => (ORDER.includes(name) ? ORDER.indexOf(name) : ORDER.length);

/**
 * Jobs with a fixed time whose last time went by without a run, in the order in which to run them. Each one once, however long AEGIS was off: they all work on
 * everything that is new. Jobs repeated every few minutes need nothing.
 * @param {{ db: any, specs: Array<{ name: string, schedule: any, paused?: boolean }>, handlers: Record<string, any>, timezone: string }} scheduler
 * @param {Date} [now]
 * @returns {string[]}
 */
export function missedJobs({ db, specs, handlers, timezone }, now = new Date()) {
  const lastStart = db.prepare('SELECT MAX(started_at) AS at FROM job_runs WHERE job = ?');
  const missed = specs.filter((spec) => {
    if (spec.paused || !handlers[spec.name] || !(spec.schedule.dailyAt || spec.schedule.weeklyAt)) return false;
    if (nextRunAt(spec.schedule, now, timezone).getTime() - now.getTime() < SOON_MS) return false;
    const due = previousRunAt(spec.schedule, now, timezone).toISOString();
    const names = SAME_WORK.find((group) => group.includes(spec.name)) ?? [spec.name];
    return !names.some((name) => (lastStart.get(name).at ?? '') >= due);
  }).map((spec) => spec.name).sort((a, b) => rank(a) - rank(b));
  return missed.filter((name, i) => !SAME_WORK.some((group) => group.includes(name) && missed.slice(0, i).some((earlier) => group.includes(earlier))));
}
