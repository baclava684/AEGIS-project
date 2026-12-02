import { hasVerifiedClose, marketDate, addCalendarDays } from './marketQuotes.js';

const DAY_MS = 86400000;

function round(value, digits = 2) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}

/**
 * Valorise une allocation fixe sur les dates communes des clôtures disponibles.
 * Ce calcul rétrospectif ne reconstitue pas les signaux connus à l'époque : il subit
 * donc un biais d'anticipation. Aucun dividende, frais, fiscalité ou taux sans risque
 * n'est imputé ; aucune donnée manquante n'est remplacée par une valeur fictive.
 */
export function historicalBacktest(db, allocations, { now = new Date(), years = 3, reinvestDividends = true, timezone = 'Europe/Paris' } = {}) {
  if (!Array.isArray(allocations) || !allocations.length || allocations.some((a) => !a.ticker || !Number.isFinite(a.weight) || a.weight <= 0) ||
      new Set(allocations.map((a) => a.ticker)).size !== allocations.length || Math.abs(allocations.reduce((sum, a) => sum + a.weight, 0) - 1) > 0.001) {
    throw new Error('Allocation invalide : les poids positifs doivent totaliser 1 et les tickers être uniques.');
  }
  const end = addCalendarDays(marketDate(now, timezone), -1); // exclut la séance en cours
  const startDate = new Date(`${end}T00:00:00Z`);
  startDate.setUTCFullYear(startDate.getUTCFullYear() - years);
  const start = startDate.toISOString().slice(0, 10);
  const query = db.prepare('SELECT ticker, date, close, source, close_verified_at, close_verification FROM quotes_daily WHERE ticker = ? AND date BETWEEN ? AND ? ORDER BY date ASC');
  const companyQuery = db.prepare('SELECT currency FROM companies WHERE ticker = ?');
  const currencies = [...new Set(allocations.map((a) => companyQuery.get(a.ticker)?.currency || null))];
  const comparableCurrency = currencies.length === 1 && currencies[0] !== null;
  const series = allocations.map((a) => {
    const rows = query.all(a.ticker, start, end).filter((r) => Number.isFinite(r.close) && r.close > 0 && hasVerifiedClose(r, { now, timezone }));
    return { ticker: a.ticker, weight: a.weight, rows, byDate: new Map(rows.map((r) => [r.date, r])) };
  });
  const dates = series.length ? series[0].rows.map((r) => r.date).filter((date) => series.every((s) => s.byDate.has(date))) : [];
  const sourceNames = [...new Set(series.flatMap((s) => s.rows.map((r) => r.source)).filter(Boolean))].sort();
  const demo = sourceNames.some((s) => /seed:|demo|démonstration/i.test(s));
  const methodology = {
    kind: 'historical_price_only',
    label: 'Reconstitution historique des cours — allocation actuelle',
    status: !comparableCurrency ? 'incompatible_currencies' : (dates.length >= 2 ? 'calculated' : 'insufficient_data'),
    requested_start: start,
    requested_end: end,
    currency: comparableCurrency ? currencies[0] : null,
    sources: sourceNames,
    demo_data: demo,
    dates,
    limitations: [
      'Allocation actuelle appliquée rétrospectivement : biais d’anticipation et de sélection.',
      'Clôtures brutes, sans dividendes, frais, impôts, change ni rééquilibrage ; aucune performance totale.',
      'Seules les clôtures attestées et les dates communes aux valeurs sont retenues ; les séances absentes ne sont pas inventées.',
      'CAGR fourni uniquement sur au moins 365 jours ; volatilité annualisée approximative sur au moins 20 rendements et une série suffisamment régulière.',
      ...(!comparableCurrency ? ['Devises différentes ou inconnues : aucune agrégation sans taux de change vérifiés.'] : []),
      'Sharpe et comparaison à un indice non calculés sans taux et historique de référence vérifiés.',
      ...(reinvestDividends ? ['Le réinvestissement des dividendes demandé n’est pas modélisé dans ce calcul.'] : []),
      ...(demo ? ['Des cours proviennent du jeu de démonstration : les résultats ne décrivent pas le marché réel.'] : []),
    ],
  };
  if (dates.length < 2 || !comparableCurrency) {
    return { period: comparableCurrency ? 'Historique attesté insuffisant' : 'Devises incompatibles', start_date: dates[0] || null, end_date: dates.at(-1) || null, observations: dates.length,
      total_return: null, cagr: null, volatility: null, sharpe: null, max_drawdown: null, dividend_yield: null,
      vs_benchmark: null, benchmark_name: null, curve: [], methodology };
  }
  const initial = dates[0];
  const values = dates.map((date) => 100 * series.reduce((sum, s) => sum + s.weight * s.byDate.get(date).close / s.byDate.get(initial).close, 0));
  const curve = values.map((value) => round(value, 4));
  const returns = values.slice(1).map((value, i) => value / values[i] - 1);
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance = returns.reduce((a, r) => a + (r - mean) ** 2, 0) / returns.length;
  let peak = values[0];
  let maxDrawdown = 0;
  for (const value of values) {
    peak = Math.max(peak, value);
    maxDrawdown = Math.min(maxDrawdown, value / peak - 1);
  }
  const days = Math.round((Date.parse(`${dates.at(-1)}T00:00:00Z`) - Date.parse(`${initial}T00:00:00Z`)) / DAY_MS);
  const ratio = values.at(-1) / values[0];
  const gaps = dates.slice(1).map((date, i) => (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${dates[i]}T00:00:00Z`)) / DAY_MS);
  const regularEnough = days > 0 && returns.length / days * 365.25 >= 200 && gaps.every((gap) => gap <= 7);
  return {
    period: `${initial} au ${dates.at(-1)}`,
    start_date: initial,
    end_date: dates.at(-1),
    observations: dates.length,
    total_return: round((ratio - 1) * 100),
    cagr: days >= 365 ? round((ratio ** (365.25 / days) - 1) * 100) : null,
    volatility: returns.length >= 20 && regularEnough ? round(Math.sqrt(variance * 252) * 100) : null,
    sharpe: null,
    max_drawdown: round(maxDrawdown * 100),
    dividend_yield: null,
    vs_benchmark: null,
    benchmark_name: null,
    curve,
    methodology,
  };
}
