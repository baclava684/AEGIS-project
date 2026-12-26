/** Results of a job that say by themselves why it is incomplete. */
const STATUS_CODES = { insufficient_history: 'history_short', skipped_insufficient_verified_history: 'history_short', waiting_for_data: 'data_awaited' };

const countOf = (value) => (Array.isArray(value) ? value.length : Number(value) || 0);
const names = (value) => (Array.isArray(value) ? [...new Set(value.filter((item) => typeof item === 'string'))] : []);

/**
 * Why a job is "degraded", from what it recorded. `/health` is readable without signing in: a reason holds a code and a count. Names are given only for the
 * sources, already public there, and for the layers of a forecast, a fixed vocabulary; never the stocks that are followed, nor the text of an error.
 * @param {string|null} detailsJson as stored in `job_runs`
 * @returns {Array<{ code: string, count?: number, items?: string[] }>}
 */
export function degradedReasons(detailsJson) {
  let d = {};
  try { d = JSON.parse(detailsJson || '{}') || {}; } catch { /* unreadable: the reason is not known */ }
  const named = [['sources_down', names([...(d.sources_down || []), ...(d.sources_incomplete || [])])], ['layers_missing', names(d.missing_layers)]]
    .filter(([, items]) => items.length).map(([code, items]) => ({ code, items }));
  const counted = [
    ['stocks_failed', countOf(d.failed_tickers) + countOf(d.failed)],
    ['stocks_stopped', countOf(d.stopped_tickers)],
    ['prices_disputed', countOf(d.disputed)],
    ['series_failed', countOf(d.failed_series)],
    ['price_awaited', countOf(d.pending)],
    ['notes_waiting', countOf(d.pending_writes) + countOf(d.vault_pending)],
    ['notes_refused', countOf(d.notes_refused)],
    ['notes_to_check', countOf(d.notes_to_check)],
    ['report_gaps', countOf(d.report_gaps)],
  ].filter(([, count]) => count > 0).map(([code, count]) => ({ code, count }));
  const plain = [
    [STATUS_CODES[d.status] || (d.run_id && d.tickers === 0 && 'history_short'), true],
    ['accuracy_low', d.brier_alert_3w],
    ['notes_not_copied', d.vault?.created === false],
    ['discord_unreachable', d.export_error || d.bot_error || d.bot?.errors?.length],
  ].filter(([code, applies]) => code && applies).map(([code]) => ({ code }));
  const reasons = [...named, ...counted, ...plain];
  return reasons.length ? reasons : [{ code: 'not_recorded' }];
}
