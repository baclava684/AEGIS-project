/**
 * Calendrier des séances des places suivies (TD-018) — jours fériés et séances écourtées, zéro dépendance.
 *
 * Règles publiées par les opérateurs (calendriers annuels Euronext, Deutsche Börse Xetra, Borsa Italiana,
 * London Stock Exchange), calculées pour toute année grégorienne : jours fixes, Vendredi saint et lundi de
 * Pâques (comput grégorien), jours fériés britanniques « premier/dernier lundi » et jours de substitution.
 * Les fermetures exceptionnelles connues sont listées explicitement (`EXCEPTIONAL_CLOSURES`) ; une fermeture
 * exceptionnelle future ne peut pas être devinée : elle doit être ajoutée ici.
 *
 * Vérification empirique (tests 111) : sur 10 ans de cours Euronext Paris en base, aucune séance n'est
 * enregistrée un jour férié calculé, et chaque jour ouvré sans aucune cotation est un jour férié calculé.
 */

/** Dimanche de Pâques grégorien (algorithme anonyme de Meeus/Jones/Butcher). */
export function easterSunday(year) {
  if (!Number.isInteger(year) || year < 1583 || year > 9999) throw new RangeError(`Année hors calendrier grégorien : ${year}`);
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

/**
 * Fermetures exceptionnelles connues (au-delà des règles annuelles).
 * LSE : jours fériés britanniques déplacés ou ajoutés par proclamation royale.
 */
export const EXCEPTIONAL_CLOSURES = Object.freeze({
  L: Object.freeze({
    '2002-06-03': 'Jubilé d’or (jour férié déplacé)',
    '2002-06-04': 'Jubilé d’or',
    '2011-04-29': 'Mariage royal',
    '2012-06-04': 'Jubilé de diamant (jour férié déplacé)',
    '2012-06-05': 'Jubilé de diamant',
    '2020-05-08': 'Jour de la Victoire (jour férié de mai déplacé)',
    '2022-06-02': 'Jubilé de platine (jour férié déplacé)',
    '2022-06-03': 'Jubilé de platine',
    '2022-09-19': 'Funérailles nationales de la reine Elizabeth II',
    '2023-05-08': 'Couronnement du roi Charles III',
  }),
});

/** Jours fériés britanniques normaux déplacés les années d'exception (ils ne s'appliquent pas ces années-là). */
const LSE_MOVED = Object.freeze({
  2002: ['spring'], 2012: ['spring'], 2020: ['early_may'], 2022: ['spring'],
});

function euronextHolidays(year) {
  const easter = easterSunday(year);
  return {
    [iso(year, 1, 1)]: 'Jour de l’an',
    [shift(easter, -2)]: 'Vendredi saint',
    [shift(easter, 1)]: 'Lundi de Pâques',
    [iso(year, 5, 1)]: 'Fête du travail',
    [iso(year, 12, 25)]: 'Noël',
    [iso(year, 12, 26)]: 'Lendemain de Noël',
  };
}

function xetraHolidays(year) {
  return {
    ...euronextHolidays(year),
    [iso(year, 12, 24)]: 'Veille de Noël',
    [iso(year, 12, 31)]: 'Saint-Sylvestre',
  };
}

function borsaItalianaHolidays(year) {
  return {
    ...xetraHolidays(year),
    [iso(year, 8, 15)]: 'Ferragosto',
  };
}

/** Report au lundi (ou mardi) des jours fériés britanniques tombant le week-end. */
function lseHolidays(year) {
  const easter = easterSunday(year);
  const out = {};
  const add = (date, label) => { out[date] = label; };
  const newYear = iso(year, 1, 1);
  add(weekday(newYear) === 6 ? shift(newYear, 2) : weekday(newYear) === 0 ? shift(newYear, 1) : newYear, 'Jour de l’an');
  add(shift(easter, -2), 'Vendredi saint');
  add(shift(easter, 1), 'Lundi de Pâques');
  const moved = LSE_MOVED[year] || [];
  if (!moved.includes('early_may')) add(monday(year, 5, 1), 'Jour férié de début mai');
  if (!moved.includes('spring')) add(monday(year, 5, -1), 'Jour férié de printemps');
  add(monday(year, 8, -1), 'Jour férié d’été');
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

const MARKETS = Object.freeze({
  PA: { holidays: euronextHolidays, earlyClose: { '12-24': [14, 5], '12-31': [14, 5] } },
  AS: { holidays: euronextHolidays, earlyClose: { '12-24': [14, 5], '12-31': [14, 5] } },
  DE: { holidays: xetraHolidays, earlyClose: {} },
  MI: { holidays: borsaItalianaHolidays, earlyClose: {} },
  L: { holidays: lseHolidays, earlyClose: { '12-24': [12, 30], '12-31': [12, 30] } },
});

export const SUPPORTED_EXCHANGES = Object.freeze(Object.keys(MARKETS));

const cache = new Map();

/** Jours fériés (date → libellé) d'une place pour une année ; seuls les jours ouvrés (lundi-vendredi) sont retenus. */
export function exchangeHolidays(market, year) {
  const spec = MARKETS[market];
  if (!spec) throw new RangeError(`Place non prise en charge : ${String(market)} (attendu : ${SUPPORTED_EXCHANGES.join(', ')}).`);
  const key = `${market}:${year}`;
  if (!cache.has(key)) {
    const all = spec.holidays(year);
    cache.set(key, Object.freeze(Object.fromEntries(Object.entries(all).filter(([date]) => ![0, 6].includes(weekday(date))).sort())));
  }
  return cache.get(key);
}

function assertDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) {
    throw new RangeError(`Date civile invalide : ${String(date)}`);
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
  throw new RangeError(`Aucune séance dans les 15 jours suivant ${date} (${market}).`);
}

/** Dernière séance ≤ `date`. */
export function previousTradingDay(market, date) {
  assertDate(date);
  let current = date;
  for (let i = 0; i < 15; i += 1) {
    if (isTradingDay(market, current)) return current;
    current = shift(current, -1);
  }
  throw new RangeError(`Aucune séance dans les 15 jours précédant ${date} (${market}).`);
}

/** Heure de clôture d'une séance écourtée (heure locale) ou null pour une séance normale. */
export function earlyCloseTime(market, date) {
  assertDate(date);
  const spec = MARKETS[market];
  if (!spec) throw new RangeError(`Place non prise en charge : ${String(market)}.`);
  if (!isTradingDay(market, date)) return null;
  const close = spec.earlyClose[date.slice(5)];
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
