import { NOT_A_PROJECTION } from './macroSnapshot.js';

/**
 * Pack de 28 variables macroéconomiques normalisées pour l'algorithme (`pipeline`, `quant`, `/donnees`).
 *
 * Principes :
 * - Zéro valeur inventée : chaque variable absente reste `null` et décompte la couverture.
 * - Point-in-time sûr : accepte un paramètre `asOf` (filtre sur `created <= asOf`).
 * - Distingue explicitement `observed` (BCE, Eurostat, US Treasury, FRED, Frankfurter,
 *   NY Fed, World Bank, IMF, BIS, OECD, BLS, INSEE, EIA, CoinGecko) et `calculated`.
 */
function pickLatest(rows, predicate) {
  let best = null;
  for (const r of rows) {
    if (!predicate(r)) continue;
    if (!best || String(r.period) > String(best.period) || (r.period === best.period && String(r.updated || '') > String(best.updated || ''))) {
      best = r;
    }
  }
  return best;
}

function wrap(row, kind = 'observed') {
  if (!row || !Number.isFinite(Number(row.value))) return null;
  return {
    value: Number(row.value),
    unit: row.unit || null,
    period: row.period || null,
    source: row.source || null,
    kind,
  };
}

/** The same figure from two sources: the most recent one, the first source when both are of the same period. A source that has stopped does not hide the other one. */
const newest = (first, second) => (!first || (second && String(second.period) > String(first.period)) ? second : first);

/** Stored signals, those known on the date `asOf` if there is one, without the projections for later years. */
function readSignals(db, asOf) {
  const year = String(new Date(asOf ?? Date.now()).getUTCFullYear());
  return asOf
    ? db.prepare(`SELECT id, indicator, value, unit, period, source, updated FROM macro_signals WHERE ${NOT_A_PROJECTION} AND julianday(created) <= julianday(?)`).all(year, asOf)
    : db.prepare(`SELECT id, indicator, value, unit, period, source, updated FROM macro_signals WHERE ${NOT_A_PROJECTION}`).all(year);
}

/** Growth measured by the World Bank first; without it, the estimate of the IMF. */
const latestGrowth = (rows, worldBank, imf) => wrap(pickLatest(rows, (r) => worldBank.test(r.id)) || pickLatest(rows, (r) => imf.test(r.id)));

const DAY_MS = 86_400_000;
/** The figures behind the state are published every working day. Older ones stay shown with their date, but a source that has stopped must not keep the market in crisis. */
const STATE_MAX_AGE_DAYS = 14;
const ALARMS = [{ regime: 'crisis', vix: 35, oas: 6.5, funding: 50 }, { regime: 'stress', vix: 25, oas: 5, funding: 20 }];

/** State of the market by plain thresholds, without hidden weights: the worst alarm first, then an inverted yield curve. */
function macroState(features, at) {
  const recent = (feature) => (feature && at - Date.parse(feature.period) <= STATE_MAX_AGE_DAYS * DAY_MS ? feature.value : null);
  const [vix, oas, funding, usd, eur] = [features.vix, features.hy_oas_pct, features.sofr_effr_spread_bps, features.curve_usd_10y_2y_bps, features.curve_eur_10y_2y_bps].map(recent);
  for (const limit of ALARMS) {
    const reasons = [vix >= limit.vix && `VIX ${vix} ≥ ${limit.vix}`, oas >= limit.oas && `HY OAS ${oas}% ≥ ${limit.oas.toFixed(1)}%`, funding >= limit.funding && `SOFR−EFFR ${funding} bps ≥ ${limit.funding}`].filter(Boolean);
    if (reasons.length) return { regime: limit.regime, reasons };
  }
  const inverted = [eur < 0 && `EUR 10A-2A ${eur} bps`, usd < 0 && `USD 10A-2A ${usd} bps`].filter(Boolean);
  if (inverted.length) return { regime: 'late_cycle', reasons: inverted };
  const known = [vix !== null && `VIX ${vix}`, oas !== null && `HY OAS ${oas}%`, usd !== null && `USD 10A-2A ${usd} bps`, eur !== null && `EUR 10A-2A ${eur} bps`, funding !== null && `SOFR−EFFR ${funding} bps`].filter(Boolean);
  return { regime: known.length ? 'constructive' : 'unknown', reasons: known };
}

export function buildMacroFeatures(db, { asOf = null } = {}) {
  const hasTable = db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='macro_signals'").get();
  if (!hasTable) {
    return {
      as_of: asOf || new Date().toISOString(),
      regime: 'unknown',
      regime_reasons: [],
      observed_count: 0,
      total_features: 28,
      coverage_pct: 0,
      features: {},
    };
  }
  const rows = readSignals(db, asOf);

  const eurDfr = wrap(pickLatest(rows, (r) => /^ecb_deposit_rate_/i.test(r.id) || /deposit facility|facilit[eé] de d[eé]p[oô]t/i.test(r.indicator)));
  const eurY10 = wrap(pickLatest(rows, (r) => /^ecb_yield_10y_/i.test(r.id) || (/sovereign yield|rendement souverain/i.test(r.indicator) && /10\s*ans|10Y/i.test(r.indicator))));
  const eurY2 = wrap(pickLatest(rows, (r) => /^ecb_yield_2y_/i.test(r.id) || (/sovereign yield|rendement souverain/i.test(r.indicator) && /2\s*ans|2Y/i.test(r.indicator))));
  const eurHicpEcb = wrap(pickLatest(rows, (r) => /^ecb_hicp_headline_/i.test(r.id) || (/ipch|hicp/i.test(r.indicator) && !/eurostat/i.test(r.indicator) && !/sous-jacent|core|xef|indice|index/i.test(r.indicator))));
  const eurHicpEurostat = wrap(pickLatest(rows, (r) => /^eurostat_hicp_rate_/i.test(r.id)));
  const eurHicp = newest(eurHicpEcb, eurHicpEurostat);
  const eurHicpCore = wrap(pickLatest(rows, (r) => /^ecb_hicp_core_/i.test(r.id) || (/ipch|hicp/i.test(r.indicator) && /sous-jacent|core/i.test(r.indicator))));
  const euUnrate = wrap(pickLatest(rows, (r) => /^eurostat_unrate_/i.test(r.id) || /euro area unemployment|ch[oô]mage zone euro/i.test(r.indicator)));

  const ust3m = wrap(pickLatest(rows, (r) => /^ust_yield_3m_/i.test(r.id)));
  const ust2y = wrap(pickLatest(rows, (r) => /^ust_yield_2y_/i.test(r.id) || /^fred_dgs2_/i.test(r.id)));
  const ust10y = wrap(pickLatest(rows, (r) => /^ust_yield_10y_/i.test(r.id) || /^fred_dgs10_/i.test(r.id)));
  const fedFunds = wrap(pickLatest(rows, (r) => /^fred_fedfunds_/i.test(r.id)));
  const fredT10y2y = wrap(pickLatest(rows, (r) => /^fred_t10y2y_/i.test(r.id)));
  const realYield10yUsd = wrap(pickLatest(rows, (r) => /^fred_dfii10_/i.test(r.id) || /tips dfii10/i.test(r.indicator)));
  const breakeven10yUsd = wrap(pickLatest(rows, (r) => /^fred_t10yie_/i.test(r.id) || /breakeven t10yie/i.test(r.indicator)));
  const dxyBroad = wrap(pickLatest(rows, (r) => /^fred_dxy_broad_/i.test(r.id) || /dtwexbgs/i.test(r.indicator)));

  const vix = wrap(pickLatest(rows, (r) => /^fred_vix_/i.test(r.id) || /\bVIX\b/i.test(r.indicator)));
  const hyOas = wrap(pickLatest(rows, (r) => /^fred_hy_oas_/i.test(r.id) || /high yield oas/i.test(r.indicator)));
  const igOas = wrap(pickLatest(rows, (r) => /^fred_ig_oas_/i.test(r.id) || /investment grade oas/i.test(r.indicator)));
  const unrate = wrap(pickLatest(rows, (r) => /^fred_unrate_/i.test(r.id) || /us unemployment|ch[oô]mage us/i.test(r.indicator)));
  const fxEurUsd = wrap(pickLatest(rows, (r) => /^macro_fx_EURUSD_/i.test(r.id) || r.indicator === 'EUR/USD rate' || r.indicator === 'Taux EUR/USD'));

  // Wave 6 : Liquidité USD (NY Fed), croissance (World Bank / IMF), cycle (OCDE), énergie (EIA), risque crypto (CoinGecko)
  const sofr = wrap(pickLatest(rows, (r) => /^nyfed_sofr_/i.test(r.id)));
  const effr = wrap(pickLatest(rows, (r) => /^nyfed_effr_/i.test(r.id)));
  const gdpEa = latestGrowth(rows, /^wb_gdp_emu_/i, /^imf_ngdp_rpch_euro?_/i);
  const gdpUs = latestGrowth(rows, /^wb_gdp_usa_/i, /^imf_ngdp_rpch_usa_/i);
  // The OECD publishes no indicator for the euro area: this one covers its four major European countries, the United Kingdom included.
  const oecdCliG4e = wrap(pickLatest(rows, (r) => /^oecd_cli_g4e_/i.test(r.id)));
  const wtiUsd = wrap(pickLatest(rows, (r) => /^eia_wti_/i.test(r.id)));
  const btcUsd = wrap(pickLatest(rows, (r) => /^cg_btc_usd_/i.test(r.id)));

  // Pentes, écarts et taux réels calculés explicitement lorsque les deux jambes sont observées.
  let curveEurBps = null;
  if (eurY10 && eurY2 && eurY10.unit === '%' && eurY2.unit === '%') {
    curveEurBps = {
      value: Math.round((eurY10.value - eurY2.value) * 100),
      unit: 'bps',
      period: eurY10.period <= eurY2.period ? eurY10.period : eurY2.period,
      source: 'calculated:eur_10y_minus_2y',
      kind: 'calculated',
    };
  }
  const usdCalculated = ust10y && ust2y && ust10y.unit === '%' && ust2y.unit === '%'
    ? {
      value: Math.round((ust10y.value - ust2y.value) * 100),
      unit: 'bps',
      period: ust10y.period <= ust2y.period ? ust10y.period : ust2y.period,
      source: 'calculated:ust_10y_minus_2y',
      kind: 'calculated',
    }
    : null;
  const curveUsdBps = newest(fredT10y2y && { ...fredT10y2y, value: Math.round(fredT10y2y.value * 100), unit: 'bps' }, usdCalculated);
  let spread10yUsdEurBps = null;
  if (ust10y && eurY10 && ust10y.unit === '%' && eurY10.unit === '%') {
    spread10yUsdEurBps = {
      value: Math.round((ust10y.value - eurY10.value) * 100),
      unit: 'bps',
      period: ust10y.period <= eurY10.period ? ust10y.period : eurY10.period,
      source: 'calculated:usd_10y_minus_eur_10y',
      kind: 'calculated',
    };
  }
  const usdRf = ust3m || fedFunds;
  const realPolicyEur = (eurDfr && eurHicp && eurDfr.unit === '%' && eurHicp.unit === '%')
    ? {
      value: Number((eurDfr.value - eurHicp.value).toFixed(2)),
      unit: '%',
      period: eurDfr.period <= eurHicp.period ? eurDfr.period : eurHicp.period,
      source: 'calculated:eur_dfr_minus_hicp',
      kind: 'calculated',
    }
    : null;
  const realPolicyUsd = (usdRf && breakeven10yUsd && usdRf.unit === '%' && breakeven10yUsd.unit === '%')
    ? {
      value: Number((usdRf.value - breakeven10yUsd.value).toFixed(2)),
      unit: '%',
      period: usdRf.period <= breakeven10yUsd.period ? usdRf.period : breakeven10yUsd.period,
      source: 'calculated:usd_rf_minus_t10yie',
      kind: 'calculated',
    }
    : null;
  const sofrEffrSpreadBps = (sofr && effr && sofr.unit === '%' && effr.unit === '%')
    ? {
      value: Math.round((sofr.value - effr.value) * 100),
      unit: 'bps',
      period: sofr.period <= effr.period ? sofr.period : effr.period,
      source: 'calculated:sofr_minus_effr',
      kind: 'calculated',
    }
    : null;

  const features = {
    risk_free_eur_pct: eurDfr,
    risk_free_usd_pct: usdRf,
    sofr_pct: sofr,
    effr_pct: effr,
    sofr_effr_spread_bps: sofrEffrSpreadBps,
    yield_10y_eur_pct: eurY10,
    yield_10y_usd_pct: ust10y,
    real_yield_10y_usd_pct: realYield10yUsd,
    breakeven_10y_usd_pct: breakeven10yUsd,
    real_policy_rate_eur_pct: realPolicyEur,
    real_policy_rate_usd_pct: realPolicyUsd,
    spread_10y_usd_eur_bps: spread10yUsdEurBps,
    curve_eur_10y_2y_bps: curveEurBps,
    curve_usd_10y_2y_bps: curveUsdBps,
    vix,
    hy_oas_pct: hyOas,
    ig_oas_pct: igOas,
    inflation_eur_pct: eurHicp,
    inflation_eur_core_pct: eurHicpCore,
    eu_unemployment_pct: euUnrate,
    us_unemployment_pct: unrate,
    gdp_growth_ea_pct: gdpEa,
    gdp_growth_us_pct: gdpUs,
    oecd_cli_g4e: oecdCliG4e,
    wti_crude_usd: wtiUsd,
    dxy_broad_index: dxyBroad,
    fx_eur_usd: fxEurUsd,
    btc_usd: btcUsd,
  };

  const keys = Object.keys(features);
  const observedCount = keys.filter((k) => features[k] !== null).length;

  const { regime, reasons } = macroState(features, Date.parse(asOf ?? new Date().toISOString()));

  return {
    as_of: asOf || new Date().toISOString(),
    regime,
    regime_reasons: reasons,
    observed_count: observedCount,
    total_features: keys.length,
    coverage_pct: Number(((observedCount / keys.length) * 100).toFixed(1)),
    features,
  };
}
