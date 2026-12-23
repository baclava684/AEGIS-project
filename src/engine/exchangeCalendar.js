/**
 * Calendrier des séances des places suivies (TD-018) — jours fériés et séances écourtées, zéro dépendance.
 *
 * Règles publiées par les opérateurs (calendriers annuels Euronext, Deutsche Börse Xetra, Borsa Italiana,
 * London Stock Exchange, New York Stock Exchange), calculées pour toute année grégorienne : jours fixes, Vendredi saint et lundi de
 * Pâques (comput grégorien), jours fériés britanniques et américains « n-ième lundi » et jours de substitution.
 * Les fermetures exceptionnelles connues sont listées explicitement (`EXCEPTIONAL_CLOSURES`) ; une fermeture
 * exceptionnelle future ne peut pas être devinée : elle doit être ajoutée ici.
 *
 * Vérification empirique (tests 111) : sur 10 ans de cours Euronext Paris en base, aucune séance n'est
 * enregistrée un jour férié calculé, et chaque jour ouvré sans aucune cotation est un jour férié calculé.
 * Vérification croisée (tests 160) : mêmes jours fermés et mêmes séances écourtées, de 2005 à 2027, que la
 * bibliothèque indépendante exchange_calendars. New York : aussi la liste officielle du NYSE, 2026 à 2028 (tests 165).
 */

/** Dimanche de Pâques grégorien (algorithme anonyme de Meeus/Jones/Butcher). */
export function easterSunday(year) {
  if (!Number.isInteger(year) || year < 1583 || year > 9999) throw new RangeError(`Year outside the Gregorian calendar: ${year}`);
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(year, month, day);
}

function iso(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function shift(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function weekday(date) {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** n-ième lundi (n ≥ 1) ou dernier lundi (n = -1) du mois. */
function monday(year, month, n) {
  if (n > 0) {
    const first = iso(year, month, 1);
    const offset = (8 - weekday(first)) % 7;
    return shift(first, offset + (n - 1) * 7);
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const last = iso(year, month, lastDay);
  return shift(last, -((weekday(last) + 6) % 7));
}

/** `date`, ou le dernier jour ouvré (lundi-vendredi) qui la précède si elle tombe un week-end. */
function weekdayOnOrBefore(date) {
  const day = weekday(date);
  return day === 6 ? shift(date, -1) : day === 0 ? shift(date, -2) : date;
}

/**
 * Fermetures exceptionnelles connues (au-delà des règles annuelles).
 * LSE : jours fériés britanniques déplacés ou ajoutés par proclamation royale.
 * US : attentats, ouragan et deuils nationaux (NYSE et Nasdaq ferment ensemble), depuis 2001.
 */
export const EXCEPTIONAL_CLOSURES = Object.freeze({
  L: Object.freeze({
    '2002-06-03': 'Golden Jubilee (moved public holiday)',
    '2002-06-04': 'Golden Jubilee',
    '2011-04-29': 'Mariage royal',
    '2012-06-04': 'Diamond Jubilee (moved public holiday)',
    '2012-06-05': 'Diamond Jubilee',
    '2020-05-08': 'Victory Day (moved May bank holiday)',
    '2022-06-02': 'Platinum Jubilee (moved public holiday)',
    '2022-06-03': 'Platinum Jubilee',
    '2022-09-19': 'State funeral of Queen Elizabeth II',
    '2023-05-08': 'Coronation of King Charles III',
  }),
  US: Object.freeze({
    '2001-09-11': 'September 11 attacks',
    '2001-09-12': 'September 11 attacks',
    '2001-09-13': 'September 11 attacks',
    '2001-09-14': 'September 11 attacks',
    '2004-06-11': 'National day of mourning (Ronald Reagan)',
    '2007-01-02': 'National day of mourning (Gerald Ford)',
    '2012-10-29': 'Hurricane Sandy',
    '2012-10-30': 'Hurricane Sandy',
    '2018-12-05': 'National day of mourning (George H. W. Bush)',
    '2025-01-09': 'National day of mourning (Jimmy Carter)',
  }),
});

/** Jours fériés britanniques normaux déplacés les années d'exception (ils ne s'appliquent pas ces années-là). */
const LSE_MOVED = Object.freeze({
  2002: ['spring'], 2012: ['spring'], 2020: ['early_may'], 2022: ['spring'],
});

function euronextHolidays(year) {
  const easter = easterSunday(year);
  return {
    [iso(year, 1, 1)]: 'New Year’s Day',
    [shift(easter, -2)]: 'Vendredi saint',
    [shift(easter, 1)]: 'Easter Monday',
    [iso(year, 5, 1)]: 'Labor Day',
    [iso(year, 12, 25)]: 'Noël',
    [iso(year, 12, 26)]: 'Day after Christmas',
  };
}

function yearEndClosures(year) {
  return {
    ...euronextHolidays(year),
    [iso(year, 12, 24)]: 'Veille de Noël',
    [iso(year, 12, 31)]: 'Saint-Sylvestre',
  };
}

/**
 * Xetra a fermé certains jours fériés allemands, sur décision annuelle de la Bourse de Francfort : lundi de
 * Pentecôte en 2007 puis de 2015 à 2021, 3 octobre de 2014 à 2021, 31 octobre 2017. Séances normales depuis 2022.
 */
function xetraHolidays(year) {
  const out = yearEndClosures(year);
  if (year === 2007 || (year >= 2015 && year <= 2021)) out[shift(easterSunday(year), 50)] = 'Whit Monday';
  if (year >= 2014 && year <= 2021) out[iso(year, 10, 3)] = 'German Unity Day';
  if (year === 2017) out[iso(year, 10, 31)] = 'Reformation Day (500th anniversary)';
  return out;
}

function borsaItalianaHolidays(year) {
  return {
    ...yearEndClosures(year),
    [iso(year, 8, 15)]: 'Ferragosto',
  };
}

/** Report au lundi (ou mardi) des jours fériés britanniques tombant le week-end. */
function lseHolidays(year) {
  const easter = easterSunday(year);
  const out = {};
  const add = (date, label) => { out[date] = label; };
  const newYear = iso(year, 1, 1);
  add(weekday(newYear) === 6 ? shift(newYear, 2) : weekday(newYear) === 0 ? shift(newYear, 1) : newYear, 'New Year’s Day');
  add(shift(easter, -2), 'Vendredi saint');
  add(shift(easter, 1), 'Easter Monday');
  const moved = LSE_MOVED[year] || [];
  if (!moved.includes('early_may')) add(monday(year, 5, 1), 'Early May bank holiday');
  if (!moved.includes('spring')) add(monday(year, 5, -1), 'Spring bank holiday');
  add(monday(year, 8, -1), 'Summer bank holiday');
  const christmas = iso(year, 12, 25);
  const boxing = iso(year, 12, 26);
  const dow = weekday(christmas);
  if (dow === 6) { add(shift(christmas, 2), 'Noël (substitution)'); add(shift(boxing, 2), 'Boxing Day (substitution)'); }
  else if (dow === 0) { add(shift(christmas, 2), 'Noël (substitution)'); add(boxing, 'Boxing Day'); }
  else if (dow === 5) { add(christmas, 'Noël'); add(shift(boxing, 2), 'Boxing Day (substitution)'); }
  else { add(christmas, 'Noël'); add(boxing, 'Boxing Day'); }
  for (const [date, label] of Object.entries(EXCEPTIONAL_CLOSURES.L)) if (date.startsWith(`${year}-`)) add(date, label);
  return out;
}

/** Jour férié américain observé : le vendredi s'il tombe un samedi, le lundi s'il tombe un dimanche. */
function observed(date) {
  const day = weekday(date);
  return day === 6 ? shift(date, -1) : day === 0 ? shift(date, 1) : date;
}

/** Quatrième jeudi de novembre (toujours du 22 au 28). */
function thanksgiving(year) {
  const from = iso(year, 11, 22);
  return shift(from, (11 - weekday(from)) % 7);
}

/** NYSE et Nasdaq. Le 1er janvier tombant un samedi n'est pas observé le vendredi ; Juneteenth est férié depuis 2022. */
function usHolidays(year) {
  const newYear = iso(year, 1, 1);
  const out = {
    [weekday(newYear) === 0 ? shift(newYear, 1) : newYear]: 'New Year’s Day',
    [monday(year, 1, 3)]: 'Martin Luther King Jr. Day',
    [monday(year, 2, 3)]: 'Washington’s Birthday',
    [shift(easterSunday(year), -2)]: 'Good Friday',
    [monday(year, 5, -1)]: 'Memorial Day',
    [observed(iso(year, 7, 4))]: 'Independence Day',
    [monday(year, 9, 1)]: 'Labor Day',
    [thanksgiving(year)]: 'Thanksgiving Day',
    [observed(iso(year, 12, 25))]: 'Christmas Day',
  };
  if (year >= 2022) out[observed(iso(year, 6, 19))] = 'Juneteenth';
  for (const [date, label] of Object.entries(EXCEPTIONAL_CLOSURES.US)) if (date.startsWith(`${year}-`)) out[date] = label;
  return out;
}

/** Euronext : séance écourtée les 24 et 31 décembre eux-mêmes ; aucun report s'ils tombent un week-end. */
const euronextEarlyClose = (date) => (['12-24', '12-31'].includes(date.slice(5)) ? [14, 5] : null);

/** Londres : dernier jour ouvré jusqu'au 24 et jusqu'au 31 décembre (le vendredi si la date tombe un week-end). */
const lseEarlyClose = (date) => (['12-24', '12-31'].some((day) => date === weekdayOnOrBefore(`${date.slice(0, 4)}-${day}`)) ? [12, 30] : null);

/** Xetra : dernière séance de l'année, écourtée depuis 2010 ; Deutsche Börse le confirme chaque année par circulaire. */
const xetraEarlyClose = (date) => (date >= '2010' && date === weekdayOnOrBefore(`${date.slice(0, 4)}-12-30`) ? [14, 0] : null);

/** New York : 13:00 le 3 juillet, le lendemain de Thanksgiving et le 24 décembre, s'il y a séance (règle vérifiée depuis 2005). */
const usEarlyClose = (date) => (['07-03', '12-24'].includes(date.slice(5)) || date === shift(thanksgiving(Number(date.slice(0, 4))), 1) ? [13, 0] : null);

const MARKETS = Object.freeze({
  PA: { holidays: euronextHolidays, earlyClose: euronextEarlyClose },
  AS: { holidays: euronextHolidays, earlyClose: euronextEarlyClose },
  DE: { holidays: xetraHolidays, earlyClose: xetraEarlyClose },
  MI: { holidays: borsaItalianaHolidays, earlyClose: () => null },
  L: { holidays: lseHolidays, earlyClose: lseEarlyClose },
  US: { holidays: usHolidays, earlyClose: usEarlyClose },
});

export const SUPPORTED_EXCHANGES = Object.freeze(Object.keys(MARKETS));

const cache = new Map();

/** Jours fériés (date → libellé) d'une place pour une année ; seuls les jours ouvrés (lundi-vendredi) sont retenus. */
export function exchangeHolidays(market, year) {
  const spec = MARKETS[market];
  if (!spec) throw new RangeError(`Unsupported exchange: ${String(market)} (expected: ${SUPPORTED_EXCHANGES.join(', ')}).`);
  const key = `${market}:${year}`;
  if (!cache.has(key)) {
    const all = spec.holidays(year);
    cache.set(key, Object.freeze(Object.fromEntries(Object.entries(all).filter(([date]) => ![0, 6].includes(weekday(date))).sort())));
  }
  return cache.get(key);
}

function assertDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) {
    throw new RangeError(`Invalid civil date: ${String(date)}`);
  }
}

/** Libellé du jour férié, ou null. */
export function holidayName(market, date) {
  assertDate(date);
  return exchangeHolidays(market, Number(date.slice(0, 4)))[date] ?? null;
}

/** Vrai si la place tient séance ce jour civil (hors week-end et jours fériés). */
export function isTradingDay(market, date) {
  assertDate(date);
  if ([0, 6].includes(weekday(date))) return false;
  return holidayName(market, date) === null;
}

/** Première séance ≥ `date` (la date elle-même si c'est une séance). */
export function nextTradingDay(market, date) {
  assertDate(date);
  let current = date;
  for (let i = 0; i < 15; i += 1) {
    if (isTradingDay(market, current)) return current;
    current = shift(current, 1);
  }
  throw new RangeError(`No trading session in the 15 days after ${date} (${market}).`);
}

/** Dernière séance ≤ `date`. */
export function previousTradingDay(market, date) {
  assertDate(date);
  let current = date;
  for (let i = 0; i < 15; i += 1) {
    if (isTradingDay(market, current)) return current;
    current = shift(current, -1);
  }
  throw new RangeError(`No trading session in the 15 days before ${date} (${market}).`);
}

/** Heure de clôture d'une séance écourtée (heure locale) ou null pour une séance normale. */
export function earlyCloseTime(market, date) {
  assertDate(date);
  const spec = MARKETS[market];
  if (!spec) throw new RangeError(`Place non prise en charge : ${String(market)}.`);
  if (!isTradingDay(market, date)) return null;
  const close = spec.earlyClose(date);
  return close ? { hour: close[0], minute: close[1] } : null;
}

/** Nombre de séances strictement après `from` et jusqu'à `to` inclus. */
export function tradingDaysBetween(market, from, to) {
  assertDate(from);
  assertDate(to);
  if (to <= from) return 0;
  let n = 0;
  for (let current = shift(from, 1); current <= to; current = shift(current, 1)) if (isTradingDay(market, current)) n += 1;
  return n;
}
