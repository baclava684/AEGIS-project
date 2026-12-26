/**
 * Jobs missed while AEGIS was off (ADR-042). Without this, a computer switched off every evening never gets a forecast: they are computed at 19:05.
 */
import { nextRunAt, previousRunAt } from './calendar.js';

/** What feeds the others comes first; the long checks come last. A job that is not listed comes at the end. */
const ORDER = ['vault_backup', 'ingest_universe', 'ingest_reference', 'ingest_quote_history', 'ingest_dividends', 'ingest_earnings', 'ingest_fundamentals', 'ingest_macro_series', 'ingest_regulatory', 'ingest_insider', 'ingest_political', 'ingest_news_gdelt',
  'resolve_forecasts', 'score_and_learn', 'forecast_daily', 'forecast_run', 'paper_process', 'intelligence_refresh', 'weekly_report', 'integrity_check', 'model_validation', 'strategy_validation'];
/** The daily and the weekly forecasts are the same work. */
const SAME_WORK = [['forecast_daily', 'forecast_run']];
/** The job, and the others that do the same work. @param {string} name */
export const sameWork = (name) => SAME_WORK.find((group) => group.includes(name)) ?? [name];
/** Repeated so rarely that a short use of AEGIS never reaches the first time: the count starts again at each start. */
const LONG_INTERVAL_MS = 60 * 60_000;
/** Due so soon that the ordinary schedule will do it. */
const SOON_MS = 10 * 60_000;

export const hasFixedTime = (schedule) => Boolean(schedule.dailyAt || schedule.weeklyAt);
const rank = (name) => (ORDER.includes(name) ? ORDER.indexOf(name) : ORDER.length);

/**
 * Jobs whose last time went by without a run, in the order in which to run them: those with a fixed time, and those repeated every hour or more. Each one once,
 * however long AEGIS was off: they all work on everything that is new. Jobs repeated every few minutes need nothing.
 * @param {{ db: any, specs: Array<{ name: string, schedule: any, paused?: boolean }>, handlers: Record<string, any>, timezone: string }} scheduler
 * @param {Date} [now]
 * @returns {string[]}
 */
export function missedJobs({ db, specs, handlers, timezone }, now = new Date()) {
  const lastStart = db.prepare('SELECT MAX(started_at) AS at FROM job_runs WHERE job = ?');
  const missed = specs.filter(({ name, schedule, paused }) => {
    if (paused || !handlers[name] || !(hasFixedTime(schedule) || schedule.everyMs >= LONG_INTERVAL_MS)) return false;
    return hasFixedTime(schedule) ? nextRunAt(schedule, now, timezone).getTime() - now.getTime() >= SOON_MS : true;
  }).filter((spec) => {
    const due = (hasFixedTime(spec.schedule) ? previousRunAt(spec.schedule, now, timezone) : new Date(now.getTime() - spec.schedule.everyMs)).toISOString();
    return !sameWork(spec.name).some((name) => (lastStart.get(name).at ?? '') >= due);
  }).map((spec) => spec.name).sort((a, b) => rank(a) - rank(b));
  return missed.filter((name, i) => !SAME_WORK.some((group) => group.includes(name) && missed.slice(0, i).some((earlier) => group.includes(earlier))));
}
