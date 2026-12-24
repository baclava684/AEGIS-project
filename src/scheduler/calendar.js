/**
 * Planification calendaire des jobs (ADR-004) — fonctions pures, sans dépendance.
 *
 * Une `schedule` décrit l'une des trois cadences :
 * - `{ everyMs, days?, from?, to? }` : intervalle, éventuellement restreint à une fenêtre locale ;
 * - `{ dailyAt: 'HH:MM', days? }`    : une fois par jour à l'heure locale ;
 * - `{ weeklyAt: { weekday, at } }`  : une fois par semaine (`weekday` 0 = dimanche … 6 = samedi).
 *
 * Les heures sont interprétées dans le fuseau configuré (`TIMEZONE`, défaut `Europe/Paris`),
 * ce qui inclut les changements d'heure.
 */

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function toMinutes(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
}

/** Décompose un instant en heure locale du fuseau donné. */
// Un formateur Intl par fuseau : sa construction coûte ~2 ms et dominait les calculs de séance
// (96 % du temps d'un walk-forward). Les formateurs sont immuables, le cache est sûr.
const FORMATTERS = new Map();
function formatterFor(timeZone) {
  let fmt = FORMATTERS.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    FORMATTERS.set(timeZone, fmt);
  }
  return fmt;
}

export function zonedParts(date, timeZone = 'Europe/Paris') {
  const fmt = formatterFor(timeZone);
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  let hour = Number(parts.hour);
  if (hour === 24) hour = 0; // certaines implémentations rendent « 24 » pour minuit
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour,
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: WEEKDAYS.indexOf(parts.weekday),
  };
}

/** Convertit une heure locale (fuseau donné) en instant UTC. */
// Fonction pure appelée pour chaque clôture vérifiée : mémoïsation bornée.
const UTC_MEMO = new Map();
const UTC_MEMO_MAX = 100_000;
export function zonedTimeToUtc({ year, month, day, hour = 0, minute = 0 }, timeZone = 'Europe/Paris') {
  const key = `${timeZone}|${year}|${month}|${day}|${hour}|${minute}`;
  const cached = UTC_MEMO.get(key);
  if (cached !== undefined) return new Date(cached);
  const result = zonedTimeToUtcUncached({ year, month, day, hour, minute }, timeZone);
  if (UTC_MEMO.size >= UTC_MEMO_MAX) UTC_MEMO.clear();
  UTC_MEMO.set(key, result.getTime());
  return result;
}

function zonedTimeToUtcUncached({ year, month, day, hour = 0, minute = 0 }, timeZone = 'Europe/Paris') {
  const target = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let guess = target;
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(new Date(guess), timeZone);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    guess += target - asUtc;
  }
  return new Date(guess);
}

function inWindow(parts, schedule) {
  if (Array.isArray(schedule.days) && !schedule.days.includes(parts.weekday)) return false;
  const minutes = parts.hour * 60 + parts.minute;
  if (schedule.from && minutes < toMinutes(schedule.from)) return false;
  if (schedule.to && minutes > toMinutes(schedule.to)) return false;
  return true;
}

function addDays({ year, month, day }, n) {
  const next = new Date(Date.UTC(year, month - 1, day + n));
  return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() };
}

/** Prochaine ouverture de fenêtre strictement après `afterMs`. */
function nextWindowStart(afterMs, schedule, timeZone) {
  const [fh, fm] = String(schedule.from || '00:00').split(':').map(Number);
  let cursor = zonedParts(new Date(afterMs), timeZone);
  for (let i = 0; i < 8; i++) {
    const candidate = zonedTimeToUtc({ year: cursor.year, month: cursor.month, day: cursor.day, hour: fh, minute: fm }, timeZone);
    const parts = zonedParts(candidate, timeZone);
    const dayAllowed = !Array.isArray(schedule.days) || schedule.days.includes(parts.weekday);
    if (dayAllowed && candidate.getTime() > afterMs) return candidate;
    cursor = addDays(cursor, 1);
  }
  throw new Error('No scheduling window found in the next 8 days.');
}

/** Last time of a daily or weekly `schedule`, at `from` or before. */
export function previousRunAt(schedule, from = new Date(), timeZone = 'Europe/Paris') {
  const at = schedule.dailyAt ?? schedule.weeklyAt?.at;
  if (!at) throw new Error('Invalid schedule: dailyAt or weeklyAt expected.');
  const days = schedule.dailyAt ? schedule.days : [schedule.weeklyAt.weekday];
  const [hour, minute] = String(at).split(':').map(Number);
  const { year, month, day } = zonedParts(from, timeZone);
  for (let i = 0; i < 8; i++) {
    const candidate = zonedTimeToUtc({ ...addDays({ year, month, day }, -i), hour, minute }, timeZone);
    if (candidate.getTime() <= from.getTime() && (!Array.isArray(days) || days.includes(zonedParts(candidate, timeZone).weekday))) return candidate;
  }
  throw new Error('No scheduling day found in the last 8 days.');
}

/** Prochain instant d'exécution d'une `schedule`, strictement après `from`. */
export function nextRunAt(schedule, from = new Date(), timeZone = 'Europe/Paris') {
  const fromDate = from instanceof Date ? from : new Date(from);
  const fromMs = fromDate.getTime();

  if (schedule.everyMs) {
    const candidate = new Date(fromMs + schedule.everyMs);
    const hasWindow = Array.isArray(schedule.days) || schedule.from || schedule.to;
    if (!hasWindow || inWindow(zonedParts(candidate, timeZone), schedule)) return candidate;
    return nextWindowStart(candidate.getTime(), schedule, timeZone);
  }

  const parts = zonedParts(fromDate, timeZone);
  if (schedule.dailyAt) {
    const [h, m] = String(schedule.dailyAt).split(':').map(Number);
    let cursor = { year: parts.year, month: parts.month, day: parts.day };
    for (let i = 0; i < 8; i++) {
      const candidate = zonedTimeToUtc({ ...cursor, hour: h, minute: m }, timeZone);
      const dayAllowed = !Array.isArray(schedule.days) || schedule.days.includes(zonedParts(candidate, timeZone).weekday);
      if (dayAllowed && candidate.getTime() > fromMs) return candidate;
      cursor = addDays(cursor, 1);
    }
    throw new Error('No scheduling day found in the next 8 days.');
  }

  if (schedule.weeklyAt) {
    const [h, m] = String(schedule.weeklyAt.at).split(':').map(Number);
    let cursor = { year: parts.year, month: parts.month, day: parts.day };
    for (let i = 0; i < 8; i++) {
      const candidate = zonedTimeToUtc({ ...cursor, hour: h, minute: m }, timeZone);
      const dayAllowed = zonedParts(candidate, timeZone).weekday === schedule.weeklyAt.weekday;
      if (dayAllowed && candidate.getTime() > fromMs) return candidate;
      cursor = addDays(cursor, 1);
    }
    throw new Error('No scheduling day found in the next 8 days.');
  }

  throw new Error('Invalid schedule: everyMs, dailyAt or weeklyAt expected.');
}

/** Libellé lisible d'une `schedule` (pour l'API d'administration). */
export function describeSchedule(schedule) {
  if (schedule.everyMs) {
    const base = `every ${Math.round(schedule.everyMs / 1000)} s`;
    const win = [schedule.from, schedule.to].filter(Boolean).join('–');
    return win ? `${base} (${win})` : base;
  }
  if (schedule.dailyAt) return `daily ${schedule.dailyAt}`;
  if (schedule.weeklyAt) return `weekly ${WEEKDAYS[schedule.weeklyAt.weekday]} ${schedule.weeklyAt.at}`;
  return 'unknown';
}
