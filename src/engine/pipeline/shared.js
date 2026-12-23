import { addCalendarDays, marketDate } from '../marketQuotes.js';

export function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function daysBetween(dateStr, nowMs) {
  const t = Date.parse(dateStr);
  if (Number.isNaN(t)) return 30;
  return Math.max(0, (nowMs - t) / 86400000);
}

export function addDaysIso(days, fromDate = new Date(), timezone = 'Europe/Paris') {
  return addCalendarDays(marketDate(fromDate, timezone), days);
}
