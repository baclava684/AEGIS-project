/** Stable key of a macro series: the observation id without its period suffix (`ecb_yield_10y_2026-12-18` → `ecb_yield_10y`). */
export const macroSeriesKey = (id) => String(id).replace(/_\d{4}(?:-[A-Z]?\d{1,2})*$/i, '');

/**
 * The IMF publishes its figures with several years of projections, and AEGIS once stored the last one as the latest observation. SQL condition, with the
 * current year as its parameter: these rows stay in the database and are no longer read.
 */
export const NOT_A_PROJECTION = "NOT (id LIKE 'imf!_%' ESCAPE '!' AND substr(period, 1, 4) > ?)";

function latestBy(rows, keyOf) {
  const latest = new Map();
  for (const r of rows) {
    const previous = latest.get(keyOf(r));
    if (!previous || String(r.period) > String(previous.period)) latest.set(keyOf(r), r);
  }
  return rows.filter((r) => latest.get(keyOf(r)) === r);
}

/** Latest observation of each series: a series whose label changed must not appear twice. */
export const latestBySeries = (rows) => latestBy(rows, (r) => macroSeriesKey(r.id));

/**
 * The macro figures known at a moment: the latest observation of each series. Every collection adds one row per period, every working day for interest rates: all the rows
 * together describe the past months, not the situation.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} nowIso nothing recorded later is read
 * @returns {any[]} rows of `macro_signals`, in the order of their arrival
 */
export function latestMacros(db, nowIso) {
  const rows = db.prepare(`SELECT * FROM macro_signals WHERE ${NOT_A_PROJECTION} AND julianday(created) <= julianday(?) ORDER BY rowid`).all(nowIso.slice(0, 4), nowIso);
  return latestBy(latestBySeries(rows), (r) => r.indicator);
}

/** The most severe first; the label decides between equals, so that the order does not depend on the arrival. */
export const bySeverity = (a, b) => b.severity - a.severity || a.indicator.localeCompare(b.indicator);

/**
 * Synthèse des derniers signaux macroéconomiques stockés localement (`macro_signals`).
 * Distingue explicitement les valeurs observées publiées (BCE, Frankfurter) et les
 * grandeurs calculées localement (ex. pente 10 ans − 2 ans).
 */
export function buildMacroSnapshot(db) {
  const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='macro_signals'").get();
  if (!hasTable) {
    return { generated_at: new Date().toISOString(), policy_rates: [], yields: [], inflation: [], stress: [], labor: [], fx_rates: [], other: [], derived: [], total_series: 0 };
  }
  // Dernière observation par indicateur (ordre période décroissant).
  const rows = db.prepare(`
    SELECT m.id, m.theme, m.indicator, m.value, m.unit, m.period, m.direction, m.severity, m.source, m.updated
    FROM macro_signals m
    INNER JOIN (
      SELECT indicator, MAX(period) AS max_period
      FROM macro_signals WHERE ${NOT_A_PROJECTION}
      GROUP BY indicator
    ) latest ON latest.indicator = m.indicator AND latest.max_period = m.period
    ORDER BY m.theme ASC, m.indicator ASC
  `).all(String(new Date().getUTCFullYear()));

  // Dédoublonnage strict si plusieurs sources partagent la même période la plus récente.
  const dedup = new Map();
  for (const r of rows) {
    if (!dedup.has(r.indicator)) dedup.set(r.indicator, r);
  }
  const latest = latestBySeries([...dedup.values()]);

  const policyRates = [];
  const yields = [];
  const inflation = [];
  const stress = [];
  const labor = [];
  const fxRates = [];
  const other = [];

  for (const r of latest) {
    if (/^ecb_deposit_rate_|^ecb_mrr_rate_|^fred_fedfunds_|^bis_cbp_|^nyfed_/i.test(r.id) || /deposit facility|refinancing rate|policy rate|fed funds|(sofr|effr|obfr) rate|taux.*(d[eé]p[oô]t|refinancement|directeur|fed funds|sofr|effr|obfr)/i.test(r.indicator)) {
      policyRates.push(r);
    } else if (/^ecb_yield_|^ust_yield_|^fred_dgs|^fred_dfii10_|^fred_t10y2y_/i.test(r.id) || /sovereign yield|rendement souverain|us treasury|tips dfii10/i.test(r.indicator)) {
      yields.push(r);
    } else if (/^ecb_hicp_|^eurostat_hicp_|^fred_cpiaucsl_|^fred_t10yie_|^bls_cpi|^bls_core_cpi|^insee_|^eia_/i.test(r.id) || /ipch|hicp|cpi|inflation|breakeven|crude oil|p[eé]trole/i.test(r.indicator)) {
      inflation.push(r);
    } else if (/^fred_vix_|^fred_hy_oas_|^fred_ig_oas_|^cg_|^oecd_cli_|^wb_gdp_|^imf_/i.test(r.id) || /\bVIX\b|credit spread|spread cr[eé]dit|oas|btc \/ usd|eth \/ usd|cli|real gdp|pib r[eé]el/i.test(r.indicator)) {
      stress.push(r);
    } else if (/^fred_unrate_|^eurostat_unrate_|^bls_unrate_|^bls_nfp_/i.test(r.id) || /unemployment|nonfarm|ch[oô]mage|emploi non agricole/i.test(r.indicator)) {
      labor.push(r);
    } else if (/^macro_fx_|^fred_dxy_broad_/i.test(r.id) || /^(?:Taux )?[A-Z]{3}\/[A-Z]{3}(?: rate)?$/.test(r.indicator) || /weighted us dollar|dollar us pond/i.test(r.indicator)) {
      fxRates.push(r);
    } else {
      other.push(r);
    }
  }

  // Grandeurs dérivées explicites : uniquement si les deux séries sources partagent la même devise/zone.
  const derived = [];
  const y10 = yields.find((r) => /^ecb_yield_10y_/i.test(r.id) || (/euro area|zone euro|aaa/i.test(r.indicator) && /10\s*ans|10Y/i.test(r.indicator)) || (!/us treasury|fred/i.test(r.indicator) && /10\s*ans|10Y/i.test(r.indicator) && /yield|rendement/i.test(r.indicator)));
  const y2 = yields.find((r) => /^ecb_yield_2y_/i.test(r.id) || (/euro area|zone euro|aaa/i.test(r.indicator) && /2\s*ans|2Y/i.test(r.indicator)) || (!/us treasury|fred/i.test(r.indicator) && /2\s*ans|2Y/i.test(r.indicator) && /yield|rendement/i.test(r.indicator)));
  if (y10 && y2 && Number.isFinite(y10.value) && Number.isFinite(y2.value) && y10.unit === '%' && y2.unit === '%') {
    const spreadPct = Number((y10.value - y2.value).toFixed(3));
    derived.push({
      id: 'derived_eur_aaa_spread_10y_2y',
      indicator: 'AAA sovereign slope 10Y − 2Y (euro area)',
      value: spreadPct,
      value_bps: Math.round(spreadPct * 100),
      unit: 'pp',
      period: y10.period <= y2.period ? y10.period : y2.period,
      kind: 'calculated',
      formula: `${y10.indicator} (${y10.value} %) − ${y2.indicator} (${y2.value} %)`,
      sources: [y10.source, y2.source],
    });
  }
  const us10 = yields.find((r) => /^ust_yield_10y_/i.test(r.id));
  const us2 = yields.find((r) => /^ust_yield_2y_/i.test(r.id));
  if (us10 && us2 && Number.isFinite(us10.value) && Number.isFinite(us2.value) && us10.unit === '%' && us2.unit === '%') {
    const spreadPct = Number((us10.value - us2.value).toFixed(3));
    derived.push({
      id: 'derived_us_treasury_spread_10y_2y',
      indicator: 'US Treasury slope 10Y − 2Y (CMT)',
      value: spreadPct,
      value_bps: Math.round(spreadPct * 100),
      unit: 'pp',
      period: us10.period <= us2.period ? us10.period : us2.period,
      kind: 'calculated',
      formula: `${us10.indicator} (${us10.value} %) − ${us2.indicator} (${us2.value} %)`,
      sources: [us10.source, us2.source],
    });
  }
  const us3m = yields.find((r) => /^ust_yield_3m_/i.test(r.id));
  if (us10 && us3m && Number.isFinite(us10.value) && Number.isFinite(us3m.value) && us10.unit === '%' && us3m.unit === '%') {
    const spreadPct = Number((us10.value - us3m.value).toFixed(3));
    derived.push({
      id: 'derived_us_treasury_spread_10y_3m',
      indicator: 'US Treasury slope 10Y − 3M (CMT)',
      value: spreadPct,
      value_bps: Math.round(spreadPct * 100),
      unit: 'pp',
      period: us10.period <= us3m.period ? us10.period : us3m.period,
      kind: 'calculated',
      formula: `${us10.indicator} (${us10.value} %) − ${us3m.indicator} (${us3m.value} %)`,
      sources: [us10.source, us3m.source],
    });
  }
  if (us10 && y10 && Number.isFinite(us10.value) && Number.isFinite(y10.value) && us10.unit === '%' && y10.unit === '%') {
    const spreadPct = Number((us10.value - y10.value).toFixed(3));
    derived.push({
      id: 'derived_spread_10y_usd_eur',
      indicator: '10-year sovereign spread USD − EUR AAA',
      value: spreadPct,
      value_bps: Math.round(spreadPct * 100),
      unit: 'pp',
      period: us10.period <= y10.period ? us10.period : y10.period,
      kind: 'calculated',
      formula: `${us10.indicator} (${us10.value} %) − ${y10.indicator} (${y10.value} %)`,
      sources: [us10.source, y10.source],
    });
  }
  const dfr = policyRates.find((r) => /^ecb_deposit_rate_/i.test(r.id));
  // Two sources give the same inflation: the most recent one.
  const hicp = inflation.filter((r) => /^ecb_hicp_headline_|^eurostat_hicp_rate_/i.test(r.id)).sort((a, b) => String(b.period).localeCompare(String(a.period)))[0];
  if (dfr && hicp && Number.isFinite(dfr.value) && Number.isFinite(hicp.value) && dfr.unit === '%' && hicp.unit === '%') {
    const realPct = Number((dfr.value - hicp.value).toFixed(2));
    derived.push({
      id: 'derived_real_policy_rate_eur',
      indicator: 'ECB real policy rate (DFR − HICP)',
      value: realPct,
      value_bps: Math.round(realPct * 100),
      unit: '%',
      period: dfr.period <= hicp.period ? dfr.period : hicp.period,
      kind: 'calculated',
      formula: `${dfr.indicator} (${dfr.value} %) − ${hicp.indicator} (${hicp.value} %)`,
      sources: [dfr.source, hicp.source],
    });
  }

  return {
    generated_at: new Date().toISOString(),
    total_series: latest.length,
    policy_rates: policyRates,
    yields,
    inflation,
    stress,
    labor,
    fx_rates: fxRates,
    other,
    derived,
  };
}
