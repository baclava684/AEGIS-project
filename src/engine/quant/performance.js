/**
 * Performance pondérée par le temps et par l'argent : TWR enchaîné, Modified
 * Dietz, XIRR/taux pondéré par le cash.
 *
 * Port adaptatif de Vibe-Trading **MIT** `agent/src/quantlib/performance.py`
 * (« Copyright (c) 2026 Vibe-Trading Contributors »). Écarts d'adaptation
 * assumés :
 * - les entités `CashFlow`/`CashFlowSeries` du module amont deviennent des
 *   objets plats `{date, amount, kind, isValuation?}` (tableaux acceptés) ;
 * - `normalize_date` → chaînes ISO `YYYY-MM-DD` (ou `Date`), comparables
 *   lexicographiquement ; décompte de jours via `Date.UTC` ;
 * - `normalize_kind` → minuscules + soulignés ;
 * - `math.fsum` → somme standard (le bisection IRR n'utilise que les signes).
 *
 * Conventions reprises telles quelles : `DAYS_PER_YEAR = 365` (base XIRR/
 * Excel, jours calendaires), sens **portefeuille** des flux externes (une
 * contribution arrive : positif — `externalFlows` nie le sens détenteur),
 * `annualized_return = null` sous un an (pas d'extrapolation), wipeout →
 * −1.0, timing de flux `end`/`start` sur les dates de valorisation.
 */

const DAYS_PER_YEAR = 365.0;

const DEFAULT_EXTERNAL_KINDS = new Set([
  'contribution', 'capital_call', 'subscription', 'transfer_in',
  'distribution', 'redemption', 'withdrawal', 'transfer_out',
]);

const DEFAULT_INTERNAL_KINDS = new Set([
  'dividend', 'coupon', 'interest', 'principal', 'fee', 'expense',
  'purchase', 'proceeds',
]);

const FLOW_TIMING_END = 'end';
const FLOW_TIMING_START = 'start';
const FLOW_TIMINGS = new Set([FLOW_TIMING_END, FLOW_TIMING_START]);

const IRR_LOWER_BOUND = -0.999999;
const IRR_UPPER_LIMIT = 1e9;
const IRR_TOLERANCE = 1e-12;
const IRR_MAX_ITERATIONS = 400;
const NPV_DIVERGED_MAGNITUDE = 1e300;

/** Flux dont aucun taux interne unique n'explique le flux de trésorerie. */
export class UnsolvableRateError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UnsolvableRateError';
  }
}

function normalizeDate(value, fieldName = 'date') {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'string') {
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
    if (match) {
      const iso = match[1];
      const parsed = new Date(`${iso}T00:00:00Z`);
      if (!Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso) {
        return iso;
      }
    }
  }
  throw new RangeError(`${fieldName} invalide : ${String(value)} (ISO YYYY-MM-DD attendu)`);
}

function dayDiff(earlier, later) {
  return Math.round((Date.parse(`${later}T00:00:00Z`) - Date.parse(`${earlier}T00:00:00Z`)) / 86400000);
}

function normalizeKind(kind) {
  return String(kind).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

/** Coerce une série de valorisations en paires `(date, valeur)` triées. */
function normalizeValuations(valuations) {
  let rawItems;
  if (valuations && typeof valuations === 'object' && !Array.isArray(valuations)) {
    rawItems = Object.entries(valuations);
  } else if (Array.isArray(valuations)) {
    rawItems = valuations.map((item, index) => {
      if (!Array.isArray(item) || item.length !== 2) {
        throw new RangeError(`valuations[${index}] doit être une paire (date, valeur)`);
      }
      return [item[0], item[1]];
    });
  } else {
    throw new RangeError('valuations doit être un objet {date: valeur} ou un tableau de paires');
  }
  if (rawItems.length < 2) {
    throw new RangeError(`un rendement a besoin d'une valorisation d'ouverture et de clôture ; obtenu ${rawItems.length}`);
  }
  const resolved = rawItems.map(([rawDate, rawValue]) => {
    const when = normalizeDate(rawDate, 'date de valorisation');
    const value = Number(rawValue);
    if (!Number.isFinite(value)) {
      throw new RangeError(`valorisation du ${when} doit être finie, obtenu ${String(rawValue)} ; une marque manquante se corrige à la source, pas en NaN`);
    }
    return [when, value];
  });
  resolved.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  for (let i = 1; i < resolved.length; i += 1) {
    if (resolved[i - 1][0] === resolved[i][0]) {
      throw new RangeError(`deux valorisations partagent la date ${resolved[i][0]} ; une seule marque par jour`);
    }
  }
  return resolved;
}

/**
 * Sélectionne les flux traversant la frontière du portefeuille et les restitue
 * côté portefeuille (**négation** du sens détenteur : une contribution est
 * négative chez le client, positive ici). Seul endroit du module où le flip a
 * lieu. Un kind non classé est refusé (jamais supposé interne).
 */
export function externalFlows(flows, { externalKinds = null, internalKinds = null } = {}) {
  if (flows === null || flows === undefined) return [];
  const external = externalKinds === null
    ? DEFAULT_EXTERNAL_KINDS
    : new Set(Array.from(externalKinds, normalizeKind));
  const internal = internalKinds === null
    ? DEFAULT_INTERNAL_KINDS
    : new Set(Array.from(internalKinds, normalizeKind));
  const overlap = [...external].filter((kind) => internal.has(kind));
  if (overlap.length) {
    throw new RangeError(`un kind ne peut pas être externe et interne ; chevauchement : ${overlap.sort().join(', ')}`);
  }
  const selected = [];
  for (const flow of flows) {
    if (flow.isValuation) continue;
    const kind = normalizeKind(flow.kind);
    const when = normalizeDate(flow.date, 'date de flux');
    if (external.has(kind)) {
      selected.push([when, -Number(flow.amount)]);
    } else if (!internal.has(kind)) {
      throw new RangeError(`kind de flux « ${kind} » le ${when} classé ni externe ni interne ; précisez externalKinds/internalKinds. Externes connus : ${[...external].sort().join(', ')}`);
    }
  }
  selected.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return selected;
}

/** Annualise un rendement de période, ou refuse sous un an (null). */
function annualize(totalReturn, days) {
  if (days < DAYS_PER_YEAR) return null;
  const growth = 1.0 + totalReturn;
  if (growth <= 0.0) return -1.0;
  const result = growth ** (DAYS_PER_YEAR / days) - 1.0;
  return Number.isFinite(result) ? result : null;
}

function assignFlowsToPeriods(dates, flows, flowTiming) {
  const first = dates[0];
  const last = dates[dates.length - 1];
  const buckets = new Array(dates.length - 1).fill(0.0);
  for (const [when, amount] of flows) {
    if (when < first || when > last) {
      throw new RangeError(`flux de trésorerie du ${when} hors de la fenêtre ${first}..${last} ; étendez les valorisations ou taillez les flux, sans jamais dropper un flux`);
    }
    if (flowTiming === FLOW_TIMING_END) {
      if (when === first) {
        throw new RangeError(`flux du ${when} coincident avec la valorisation d'ouverture et flowTiming='end' le placerait dans la valeur d'ouverture (double comptage). Utilisez flowTiming='start' ou commencez les valorisations une période plus tôt.`);
      }
      let index = -1;
      for (let k = 1; k < dates.length; k += 1) {
        if (dates[k] >= when) { index = k - 1; break; }
      }
      buckets[index] += amount;
    } else {
      if (when === last) {
        throw new RangeError(`flux du ${when} coincident avec la valorisation de clôture et flowTiming='start' le placerait après la fenêtre. Utilisez flowTiming='end' ou prolongez les valorisations.`);
      }
      let index = 0;
      for (let k = 0; k < dates.length - 1; k += 1) {
        if (dates[k] <= when) index = k;
      }
      buckets[index] += amount;
    }
  }
  return buckets;
}

/**
 * Rendement pondéré par le temps (TWR) vrai, enchaîné sur une série de
 * valorisations. Chaque intervalle retire son flux externe avant de diviser :
 * ni la taille ni la date d'une contribution ne peut bouger le résultat —
 * c'est *la* raison d'être de la mesure (et ce qui la distingue de Modified
 * Dietz).
 * - `flowTiming='end'` : r_k = (V_k − F_k)/V_{k−1} − 1 (le flux arrive après
 *   le mouvement de marché, il ne gagne rien sur l'intervalle) ;
 * - `flowTiming='start'` : r_k = V_k/(V_{k−1} + F_k) − 1 (investi tout
 *   l'intervalle).
 * Seuls les flux frontière sont retirés ; dividendes/coupons/frais sont
 * internes et déjà dans les valorisations.
 */
export function timeWeightedReturn(valuations, flows = null, { flowTiming = FLOW_TIMING_END, externalKinds = null, internalKinds = null } = {}) {
  if (!FLOW_TIMINGS.has(flowTiming)) {
    throw new RangeError(`flowTiming doit être l'un de ${[...FLOW_TIMINGS].join(', ')}, obtenu ${JSON.stringify(flowTiming)}`);
  }
  const marks = normalizeValuations(valuations);
  const dates = marks.map(([when]) => when);
  const values = marks.map(([, value]) => value);
  const selected = externalFlows(flows, { externalKinds, internalKinds });
  const buckets = assignFlowsToPeriods(dates, selected, flowTiming);

  const subPeriods = [];
  let growth = 1.0;
  for (let index = 0; index < buckets.length; index += 1) {
    const flowAmount = buckets[index];
    const opening = values[index];
    const closing = values[index + 1];
    let base; let numerator;
    if (flowTiming === FLOW_TIMING_END) {
      base = opening;
      numerator = closing - flowAmount;
    } else {
      base = opening + flowAmount;
      numerator = closing;
    }
    if (!(base > 0.0)) {
      throw new RangeError(`intervalle ${dates[index]}..${dates[index + 1]} a une base investie de ${base} ; un rendement est indéfini sur capital nul ou négatif`);
    }
    const periodReturn = numerator / base - 1.0;
    growth *= 1.0 + periodReturn;
    subPeriods.push({
      start: dates[index],
      end: dates[index + 1],
      startValue: opening,
      endValue: closing,
      externalFlow: flowAmount,
      periodReturn,
    });
  }
  const totalReturn = growth - 1.0;
  const netExternalFlow = buckets.reduce((sum, value) => sum + value, 0);
  return {
    totalReturn,
    subPeriods,
    startDate: dates[0],
    endDate: dates[dates.length - 1],
    startValue: values[0],
    endValue: values[values.length - 1],
    netExternalFlow,
    flowTiming,
    annualizedReturn: annualize(totalReturn, dayDiff(dates[0], dates[dates.length - 1])),
  };
}

/**
 * Modified Dietz : `R = (V1 − V0 − F) / (V0 + Σ w_i F_i)` avec
 * `w_i = (CD − D_i)/CD`. Mesure **pondérée par l'argent** (approxime l'IRR en
 * supposant un taux constant dans la période) : sensible au moment des flux —
 * la propriété opposée de `timeWeightedReturn`. N'utilise que les première et
 * dernière valorisations.
 */
export function modifiedDietzReturn(valuations, flows = null, { externalKinds = null, internalKinds = null } = {}) {
  const marks = normalizeValuations(valuations);
  const [startDate, startValue] = marks[0];
  const [endDate, endValue] = marks[marks.length - 1];
  const calendarDays = dayDiff(startDate, endDate);
  if (calendarDays <= 0) {
    throw new RangeError(`Modified Dietz exige une période d'au moins un jour, obtenu ${startDate}..${endDate}`);
  }
  const selected = externalFlows(flows, { externalKinds, internalKinds });
  const weights = [];
  for (const [when, amount] of selected) {
    if (when < startDate || when > endDate) {
      throw new RangeError(`flux du ${when} hors de la période ${startDate}..${endDate} ; taillez les flux ou élargissez la période`);
    }
    const weight = (calendarDays - dayDiff(startDate, when)) / calendarDays;
    weights.push([when, amount, weight]);
  }
  const netFlow = weights.reduce((sum, [, amount]) => sum + amount, 0);
  const weightedFlow = weights.reduce((sum, [, amount, weight]) => sum + amount * weight, 0);
  const averageCapital = startValue + weightedFlow;
  if (!(averageCapital > 0.0)) {
    throw new RangeError(`capital moyen = ${averageCapital} ; Modified Dietz est indéfini sur une base investie non positive`);
  }
  const totalReturn = (endValue - startValue - netFlow) / averageCapital;
  return {
    totalReturn,
    startDate,
    endDate,
    startValue,
    endValue,
    netExternalFlow: netFlow,
    weightedExternalFlow: weightedFlow,
    averageCapital,
    flowWeights: weights,
    annualizedReturn: annualize(totalReturn, calendarDays),
  };
}

/**
 * VAN d'un flux daté à un taux annuel. Un facteur qui déborde l'ordre de
 * grandeur flottant apporte 0.0 (sa limite) ; un facteur qui sous-flu → terme
 * divergent groupé par exposant, remplacé par un substitut de signe de
 * magnitude 1e300 qui domine tous les termes finis exactement comme la limite,
 * tout en gardant la somme finie.
 */
function npv(rate, years, amounts) {
  const base = 1.0 + rate;
  const terms = [];
  const diverged = new Map();
  for (let i = 0; i < years.length; i += 1) {
    const exponent = years[i];
    const amount = amounts[i];
    const factor = base ** exponent;
    if (factor === Infinity) { terms.push(0.0); continue; }
    if (factor === 0.0) {
      diverged.set(exponent, (diverged.get(exponent) ?? 0) + amount);
      continue;
    }
    const term = amount / factor;
    if (!Number.isFinite(term)) {
      diverged.set(exponent, (diverged.get(exponent) ?? 0) + amount);
      continue;
    }
    terms.push(term);
  }
  const sortedExponents = [...diverged.keys()].sort((a, b) => b - a);
  for (const exponent of sortedExponents) {
    const grouped = diverged.get(exponent);
    if (grouped !== 0.0) return Math.sign(grouped) * NPV_DIVERGED_MAGNITUDE;
  }
  return terms.reduce((sum, value) => sum + value, 0);
}

/** Bissection du taux annuel qui annule la VAN (jamais de Newton : pas de divergence, pas de guess). */
function solveIrr(years, amounts) {
  if (!amounts.some((amount) => amount > 0) || !amounts.some((amount) => amount < 0)) {
    throw new UnsolvableRateError('un taux de rendement interne a besoin d\'au moins un entrant et un sortant ; ce flux est unidirectionnel');
  }
  let low = IRR_LOWER_BOUND;
  let npvLow = npv(low, years, amounts);
  if (npvLow === 0.0) return { rate: low, iterations: 0 };
  let high = 1.0;
  let npvHigh = npv(high, years, amounts);
  let iterations = 0;
  while (npvLow * npvHigh > 0.0 && high < IRR_UPPER_LIMIT) {
    high *= 2.0;
    npvHigh = npv(high, years, amounts);
    iterations += 1;
  }
  if (npvLow * npvHigh > 0.0) {
    throw new UnsolvableRateError(`aucun taux entre ${IRR_LOWER_BOUND} et ${IRR_UPPER_LIMIT} n'explique ce flux ; la VAN ne change jamais de signe`);
  }
  while (iterations < IRR_MAX_ITERATIONS && high - low > IRR_TOLERANCE) {
    const middle = 0.5 * (low + high);
    const npvMiddle = npv(middle, years, amounts);
    if (npvMiddle === 0.0) return { rate: middle, iterations };
    if (npvLow * npvMiddle < 0.0) high = middle;
    else { low = middle; npvLow = npvMiddle; }
    iterations += 1;
  }
  return { rate: 0.5 * (low + high), iterations };
}

/**
 * Taux de rendement interne annuel de montants irrégulièrement datés (XIRR,
 * base 365 jours calendaires — convention Excel). Montants côté détenteur
 * (sortie négative, entrée positive) ; plusieurs montants la même date sont
 * sommés. Un flux à changements de signe multiples peut admettre plusieurs
 * racines : la bisection isole celle de son bracket initial, sans énumérer les
 * autres — vérifier le motif de signes avant de citer le chiffre.
 */
export function xirr(datedAmounts) {
  if (datedAmounts.length < 2) {
    throw new RangeError(`un IRR a besoin d'au moins deux montants datés, obtenu ${datedAmounts.length}`);
  }
  const totals = new Map();
  for (const [rawDate, rawAmount] of datedAmounts) {
    const when = normalizeDate(rawDate, 'date de flux');
    const amount = Number(rawAmount);
    if (!Number.isFinite(amount)) {
      throw new RangeError(`montant du ${when} doit être fini, obtenu ${String(rawAmount)}`);
    }
    totals.set(when, (totals.get(when) ?? 0) + amount);
  }
  const ordered = [...totals.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  if (ordered.length < 2) {
    throw new RangeError(`tous les montants tombent le ${ordered[0][0]} ; un IRR a besoin d'une fenêtre temporelle`);
  }
  const origin = ordered[0][0];
  const years = ordered.map(([when]) => dayDiff(origin, when) / DAYS_PER_YEAR);
  const amounts = ordered.map(([, amount]) => amount);
  return solveIrr(years, amounts).rate;
}

/**
 * Rendement pondéré par l'argent (XIRR) du client sur la fenêtre : valeur
 * d'ouverture payée, flux externes tels quels (sens détenteur déjà), valeur de
 * clôture récupérée. *Doit* bouger quand une grosse contribution tombe juste
 * avant un drawdown — contrairement à `timeWeightedReturn`. Les valorisations
 * intermédiaires sont ignorées : un IRR est déterminé par le cash.
 */
export function moneyWeightedReturn(valuations, flows = null, { externalKinds = null, internalKinds = null } = {}) {
  const marks = normalizeValuations(valuations);
  const [startDate, startValue] = marks[0];
  const [endDate, endValue] = marks[marks.length - 1];
  const windowDays = dayDiff(startDate, endDate);
  if (windowDays <= 0) {
    throw new RangeError(`un rendement pondéré par l'argent a besoin d'au moins un jour, obtenu ${startDate}..${endDate}`);
  }
  const selected = externalFlows(flows, { externalKinds, internalKinds });
  for (const [when] of selected) {
    if (when < startDate || when > endDate) {
      throw new RangeError(`flux du ${when} hors de la fenêtre ${startDate}..${endDate} ; taillez les flux ou élargissez la fenêtre`);
    }
  }
  // Flux portefeuille → sens détenteur (l'argent qui entre au portefeuille
  // est de l'argent que le client a sorti).
  const stream = [[startDate, -startValue], ...selected.map(([when, amount]) => [when, -amount]), [endDate, endValue]];
  const totals = new Map();
  for (const [when, amount] of stream) totals.set(when, (totals.get(when) ?? 0) + amount);
  const ordered = [...totals.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const origin = ordered[0][0];
  const years = ordered.map(([when]) => dayDiff(origin, when) / DAYS_PER_YEAR);
  const amounts = ordered.map(([, amount]) => amount);
  const { rate, iterations } = solveIrr(years, amounts);
  const windowYears = windowDays / DAYS_PER_YEAR;
  return {
    annualizedReturn: rate,
    periodReturn: (1.0 + rate) ** windowYears - 1.0,
    startDate,
    endDate,
    startValue,
    endValue,
    netExternalFlow: selected.reduce((sum, [, amount]) => sum + amount, 0),
    years: windowYears,
    iterations,
  };
}

export { DAYS_PER_YEAR, DEFAULT_EXTERNAL_KINDS, DEFAULT_INTERNAL_KINDS, FLOW_TIMING_END, FLOW_TIMING_START, annualize, normalizeDate, normalizeKind };
