import crypto from 'node:crypto';
import { displayValue } from '../valueLabels.js';
import { rollBack } from './transaction.js';

export const DEFAULT_LAYERS = [
  { layer: 'fondamentaux', weight: 0.25, decay_days: 90 },
  { layer: 'dividendes', weight: 0.12, decay_days: 180 },
  { layer: 'macro', weight: 0.15, decay_days: 60 },
  { layer: 'actualites', weight: 0.15, decay_days: 21 },
  { layer: 'politique', weight: 0.10, decay_days: 120 },
  { layer: 'secteur', weight: 0.13, decay_days: 90 },
  { layer: 'discord', weight: 0.10, decay_days: 14 },
];

export const SEED_COMPANIES = [
  { ticker: 'AIR.PA', name: 'Airbus SE', sector: 'Aéronautique & Défense', country: 'FR', currency: 'EUR', market_cap: 136.4e9, employees: 147893, isin: 'NL0000235190', basePrice: 172.4, aliases: ['Airbus', 'AIR', 'A320', 'A350'], description: 'Leading European aircraft manufacturer in A320neo single-aisle jets, A350 long-haul jets, helicopters and space defense.' },
  { ticker: 'MC.PA', name: 'LVMH Moët Hennessy Louis Vuitton', sector: 'Luxe', country: 'FR', currency: 'EUR', market_cap: 321.5e9, employees: 213000, isin: 'FR0000121014', basePrice: 642.8, aliases: ['LVMH', 'Louis Vuitton', 'Dior'], description: 'World luxury leader in fashion & leather goods, wines & spirits, perfumes, watches and selective retailing.' },
  { ticker: 'TTE.PA', name: 'TotalEnergies SE', sector: 'Énergie', country: 'FR', currency: 'EUR', market_cap: 143.2e9, employees: 102579, isin: 'FR0000120271', basePrice: 61.35, aliases: ['TotalEnergies', 'Total', 'TTE'], description: 'Global multi-energy company: oil, LNG, renewable electricity and distribution.' },
  { ticker: 'SU.PA', name: 'Schneider Electric SE', sector: 'Industrie', country: 'FR', currency: 'EUR', market_cap: 140.1e9, employees: 168000, isin: 'FR0000121972', basePrice: 244.6, aliases: ['Schneider', 'Schneider Electric'], description: 'Global specialist in energy management and industrial automation, with high exposure to data centers.' },
  { ticker: 'SAN.PA', name: 'Sanofi SA', sector: 'Santé', country: 'FR', currency: 'EUR', market_cap: 121.0e9, employees: 86088, isin: 'FR0000120578', basePrice: 96.2, aliases: ['Sanofi', 'Dupixent'], description: 'Global pharmaceutical group focused on immunology, vaccines and specialty care.' },
  { ticker: 'SAF.PA', name: 'Safran SA', sector: 'Aéronautique & Défense', country: 'FR', currency: 'EUR', market_cap: 96.5e9, employees: 92000, isin: 'FR0000073272', basePrice: 228.4, aliases: ['Safran', 'LEAP'], description: 'Aerospace equipment supplier: propulsion (LEAP engines), defense and cabin interiors.' },
  { ticker: 'OR.PA', name: "L'Oréal SA", sector: 'Consommation', country: 'FR', currency: 'EUR', market_cap: 194.2e9, employees: 90000, isin: 'FR0000120321', basePrice: 362.5, aliases: ["L'Oréal", 'LOreal'], description: 'World leader in cosmetics and dermatological care.' },
  { ticker: 'ASML.AS', name: 'ASML Holding NV', sector: 'Semi-conducteurs', country: 'NL', currency: 'EUR', market_cap: 282.4e9, employees: 42400, isin: 'NL0010273215', basePrice: 718.5, aliases: ['ASML', 'EUV'], description: 'Sole supplier of EUV lithography systems for advanced semiconductor manufacturing.' },
];

function deterministicRand(seed) {
  let x = Math.sin(seed) * 10000;
  return x - Math.floor(x);
}

export function hashApiKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey)).digest('hex');
}

export const INITIAL_ADMIN_SCOPES = Object.freeze(['admin:jobs', 'admin:owner']);
/** First key of an installation: the only one able to issue other administrator keys (migration 016). */
export function insertInitialAdminKey(db, key, { id = 'key_default_admin' } = {}) {
  db.prepare("INSERT INTO api_keys (id, name, key_hash, scopes_json, active, created, role) VALUES (?, 'Initial administrator', ?, ?, 1, ?, 'owner')")
    .run(id, hashApiKey(key), JSON.stringify(INITIAL_ADMIN_SCOPES), new Date().toISOString());
}

/** Initialisation des seuls paramètres du modèle, sans aucune donnée de démonstration. */
export function initializeLayerWeights(db) {
  const now = new Date().toISOString();
  const insert = db.prepare(`INSERT OR IGNORE INTO layer_weights
    (id, layer, regime, weight, default_weight, decay_days, n_observations, updated_at, justification, source, schema_version, created, updated)
    VALUES (?, ?, 'neutre', ?, ?, ?, 0, ?, 'Pondération initiale non calibrée', 'engine:default', 1, ?, ?)`);
  for (const layer of DEFAULT_LAYERS) insert.run(`lw_${layer.layer}_neutre`, layer.layer, layer.weight, layer.weight, layer.decay_days, now, now, now);
}

export function seedDatabase(db, { adminApiKey = '' } = {}) {
  const now = '2026-12-01T07:00:00+01:00';
  const source = 'seed:aegis-demo-2026';

  db.exec('BEGIN;');
  try {
    // 1. Layer weights
    const insLayer = db.prepare(`
      INSERT OR IGNORE INTO layer_weights
      (id, layer, regime, weight, default_weight, decay_days, n_observations, updated_at, justification, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);
    for (const l of DEFAULT_LAYERS) {
      insLayer.run(`lw_${l.layer}_neutre`, l.layer, 'neutre', l.weight, l.weight, l.decay_days, 36, now, 'Calibrated initial weighting (§9.2)', source, now, now);
    }

    // 2. Companies & 90 days of OHLCV quotes
    const insCo = db.prepare(`
      INSERT OR IGNORE INTO companies
      (id, ticker, name, sector, country, currency, market_cap, employees, description, isin, watchlist, aliases_json, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 1, ?, ?)
    `);
    const insQuote = db.prepare(`
      INSERT OR IGNORE INTO quotes_daily
      (id, ticker, date, open, high, low, close, volume, adj_close, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);

    const baseDate = new Date('2026-11-30T00:00:00Z');
    SEED_COMPANIES.forEach((c, idx) => {
      insCo.run(`co_${c.ticker.replace('.', '_')}`, c.ticker, c.name, c.sector, c.country, c.currency, c.market_cap, c.employees, c.description, c.isin, JSON.stringify(c.aliases), source, now, now);

      // Generate 90 calendar weekdays backwards ending at basePrice
      const prices = [c.basePrice];
      for (let d = 1; d < 90; d++) {
        const r = deterministicRand((idx + 1) * 1000 + d) - 0.49;
        const prev = prices[0] / (1 + r * 0.022);
        prices.unshift(Number(prev.toFixed(2)));
      }
      for (let i = 0; i < prices.length; i++) {
        const dt = new Date(baseDate.getTime() - (prices.length - 1 - i) * 86400000);
        const dateStr = dt.toISOString().slice(0, 10);
        const close = prices[i];
        const open = Number((close * (1 + (deterministicRand(i + idx * 7) - 0.5) * 0.01)).toFixed(2));
        const high = Number((Math.max(open, close) * 1.008).toFixed(2));
        const low = Number((Math.min(open, close) * 0.992).toFixed(2));
        const vol = Math.round(900000 + deterministicRand(i * 13 + idx) * 2400000);
        insQuote.run(`q_${c.ticker}_${dateStr}`, c.ticker, dateStr, open, high, low, close, vol, close, source, now, now);
      }
    });

    // 3. Earnings (Q3 2026)
    const insEarn = db.prepare(`
      INSERT OR IGNORE INTO earnings
      (id, ticker, period, date_publication, revenue, revenue_est, eps, eps_est, guidance, fcf, net_debt, per, ebit_margin_pct, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);
    const earningsData = [
      ['AIR.PA', '2026-Q3', '2026-10-29', 16.4e9, 16.1e9, 1.48, 1.39, 'Confirmed target of 770 deliveries and adjusted FCF of €4.2bn', 2.14e9, -8.4e9, 24.8, 10.6, 'Communiqué Airbus T3 2026'],
      ['MC.PA', '2026-Q3', '2026-10-15', 19.6e9, 20.1e9, null, null, 'Organic Fashion growth −2% in Asia, US/Europe resilience', 11.2e9, 12.1e9, 21.4, 24.2, 'Communiqué LVMH T3 2026'],
      ['TTE.PA', '2026-Q3', '2026-10-31', 52.1e9, 51.0e9, 2.04, 1.96, 'Share buybacks of $2bn per quarter and dividend increase of +6.8%', 6.8e9, 14.5e9, 8.9, 16.1, 'Communiqué TotalEnergies T3 2026'],
      ['SU.PA', '2026-Q3', '2026-10-30', 9.9e9, 9.5e9, null, null, 'Organic growth +11.2% driven by data center energy management', 4.3e9, 9.8e9, 28.5, 18.4, 'Communiqué Schneider T3 2026'],
      ['SAN.PA', '2026-Q3', '2026-10-25', 13.4e9, 13.1e9, 2.86, 2.74, 'Dupixent +21%, 2026 EPS guidance raised', 5.1e9, 10.4e9, 12.2, 27.8, 'Communiqué Sanofi T3 2026'],
      ['SAF.PA', '2026-Q3', '2026-10-25', 6.8e9, 6.6e9, null, null, 'Civil engine services +19% in dollars, FCF raised to €3.1bn', 3.1e9, -0.6e9, 29.1, 15.2, 'Communiqué Safran T3 2026'],
      ['OR.PA', '2026-Q3', '2026-10-22', 10.5e9, 10.7e9, null, null, 'Slowdown in selective beauty in China, dermatological beauty +9%', 6.4e9, 4.9e9, 28.9, 20.1, "Communiqué L'Oréal T3 2026"],
      ['ASML.AS', '2026-Q3', '2026-10-16', 7.5e9, 7.2e9, 5.28, 4.91, 'Net bookings €3.8bn, 2027 caution outside AI', 4.9e9, -1.2e9, 34.6, 32.7, 'Communiqué ASML T3 2026'],
    ];
    for (const e of earningsData) {
      insEarn.run(`earn_${e[0]}_${e[1]}`, ...e.slice(0, -1), `${source} / exemple : ${e.at(-1)}`, now, now);
    }

    // 4. Dividends (with ALL 3 dates: announce_date, ex_date, pay_date + 5-year history)
    const insDiv = db.prepare(`
      INSERT OR IGNORE INTO dividends
      (id, ticker, fiscal_year, label, amount, yield_pct, announce_date, ex_date, pay_date, currency, status, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'EUR', ?, ?, 1, ?, ?)
    `);
    const divSchedule = [
      ['AIR.PA', 2026, 'Annuel', 2.10, 1.22, '2027-02-18', '2027-04-20', '2027-04-22', 'estimated', 'Estimation AEGIS / politique Airbus'],
      ['AIR.PA', 2025, 'Annuel', 2.00, 1.16, '2026-02-19', '2026-04-21', '2026-04-23', 'paid', 'Communiqué Airbus 2026'],
      ['AIR.PA', 2024, 'Annuel', 1.80, 1.04, '2025-02-20', '2025-04-16', '2025-04-18', 'paid', 'Rapport annuel Airbus 2024'],
      ['MC.PA', 2026, 'Annuel', 13.00, 2.02, '2027-01-28', '2027-04-26', '2027-04-28', 'estimated', 'Politique de distribution LVMH'],
      ['MC.PA', 2025, 'Annuel', 13.00, 2.02, '2026-01-28', '2026-04-27', '2026-04-29', 'paid', 'Communiqué LVMH 2026'],
      ['TTE.PA', 2026, 'Acompte T3', 0.85, 5.25, '2026-10-31', '2026-12-18', '2027-01-04', 'announced', 'Communiqué TotalEnergies 31/10/2026'],
      ['TTE.PA', 2025, 'Annuel', 3.22, 5.25, '2026-02-05', '2026-06-19', '2026-07-01', 'paid', 'Communiqué TotalEnergies 2026'],
      ['SU.PA', 2026, 'Annuel', 3.90, 1.59, '2027-02-20', '2027-05-12', '2027-05-14', 'estimated', 'Politique Schneider Electric'],
      ['SAN.PA', 2026, 'Annuel', 3.92, 4.07, '2027-02-05', '2027-05-11', '2027-05-13', 'estimated', 'Politique Sanofi'],
      ['SAF.PA', 2026, 'Annuel', 2.90, 1.27, '2027-02-14', '2027-05-26', '2027-05-28', 'estimated', 'Politique Safran'],
      ['OR.PA', 2026, 'Annuel', 7.00, 1.93, '2027-02-06', '2027-04-28', '2027-04-30', 'estimated', "Politique L'Oréal"],
      ['ASML.AS', 2026, 'Acompte T4', 1.60, 0.89, '2027-01-29', '2027-02-11', '2027-02-19', 'estimated', 'Politique ASML'],
    ];
    for (const d of divSchedule) {
      insDiv.run(`div_${d[0]}_${d[1]}_${d[2].toLowerCase().replace(/\s+/g, '_')}`, ...d.slice(0, -1), `${source} / exemple : ${d.at(-1)}`, now, now);
    }

    // 5. Macro signals (with impact_duration_days & severity)
    const insMacro = db.prepare(`
      INSERT OR IGNORE INTO macro_signals
      (id, theme, indicator, value, unit, period, direction, impact_duration_days, severity, sectors_json, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);
    const macros = [
      ['macro_bce_taux', 'Euro area policy rates', 'ECB deposit facility rate', 2.75, '%', '2026-11', 0.45, 90, 0.88, ['Industrie', 'Aéronautique & Défense', 'Luxe'], 'BCE (2026-11-15)'],
      ['macro_pmi_eu', 'EU manufacturing activity', 'HCOB Manufacturing PMI', 48.6, 'pts', '2026-11', 0.20, 60, 0.72, ['Industrie', 'Aéronautique & Défense'], 'S&P Global / HCOB (2026-11-24)'],
      ['macro_chine_conso', 'China domestic demand', 'Retail sales YoY', 2.8, '%', '2026-10', -0.55, 120, 0.85, ['Luxe', 'Consommation'], 'NBS Chine (2026-11-15)'],
      ['macro_brent', 'Energy & commodities', 'North Sea Brent', 73.4, '$/bbl', '2026-11-29', 0.30, 45, 0.78, ['Énergie'], 'ICE Futures (2026-11-29)'],
      ['macro_tarifs_us', 'US/EU trade policy', 'Targeted tariff risk', 10.0, '%', '2026-Q4', -0.40, 180, 0.70, ['Luxe', 'Semi-conducteurs', 'Consommation'], 'Calendrier USTR (2026-11-20)'],
    ];
    for (const m of macros) {
      insMacro.run(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], JSON.stringify(m[9]), `${source} / exemple : ${m[10]}`, now, now);
    }

    // 6. News
    const insNews = db.prepare(`
      INSERT OR IGNORE INTO news
      (id, date, title, source, url, summary, sentiment, tickers_json, sectors_json, impact, regulation, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);
    const newsItems = [
      ['news_2026_11_27_air_cadence', '2026-11-27', 'Airbus confirms faster A320neo deliveries in November', 'Communiqué presse / AMF', 'https://aegis.local/sources/air-nov-2026', 'Monthly deliveries reach 74 aircraft in November, bringing the annual trajectory closer to guidance.', 0.65, ['AIR.PA', 'SAF.PA'], ['Aéronautique & Défense'], 'fort', 0],
      ['news_2026_11_26_tte_gnl', '2026-11-26', 'TotalEnergies signs a 15-year LNG contract in Southeast Asia', 'Dépêche énergie', 'https://aegis.local/sources/tte-gnl-2026', '1.5 Mt/year secured at an indexed margin, reducing sensitivity to spot Brent.', 0.50, ['TTE.PA'], ['Énergie'], 'moyen', 0],
      ['news_2026_11_25_lvmh_douanes', '2026-11-25', 'Regulatory debate on EU/US spirits tariffs', 'Journal officiel commerce', 'https://aegis.local/sources/reg-spiritueux', 'Open 60-day consultation that may affect the Wines & Spirits division.', -0.45, ['MC.PA'], ['Luxe'], 'moyen', 1],
      ['news_2026_11_24_su_dc', '2026-11-24', 'Schneider Electric wins €1.2bn of electrical infrastructure for European data centers', 'Presse industrielle', 'https://aegis.local/sources/su-dc-2026', 'Extension of the high-margin backlog in power supply and liquid cooling.', 0.72, ['SU.PA'], ['Industrie'], 'fort', 0],
      ['news_2026_11_22_asml_export', '2026-11-22', 'Dutch regulatory clarifications on DUV maintenance licenses', 'Ministère commerce NL', 'https://aegis.local/sources/asml-reg', 'Extended controls on China service licenses, impact estimated at −3% on 2027 services.', -0.50, ['ASML.AS'], ['Semi-conducteurs'], 'fort', 1],
    ];
    for (const n of newsItems) {
      insNews.run(n[0], n[1], n[2], `${source} / exemple : ${n[3]}`, n[4], n[5], n[6], JSON.stringify(n[7]), JSON.stringify(n[8]), n[9], n[10], now, now);
    }

    // 7. Discord sources, contributors (with n < 20 AND n >= 20), and forecasts
    const insDSrc = db.prepare(`
      INSERT OR IGNORE INTO discord_sources
      (id, slug, server, channel, access_mode, added_at, active, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, 1, ?, ?)
    `);
    insDSrc.run('dsrc_1', 'bourse-europe-alpha', 'Bourse Europe Alpha', '#previsions-actions', 'authorized_export', '2026-01-10', source, now, now);
    insDSrc.run('dsrc_2', 'value-dividendes-fr', 'Value & Dividendes FR', '#suivi-rendement', 'bot_official', '2026-02-01', source, now, now);
    insDSrc.run('dsrc_3', 'macro-desk-prive', 'Macro Desk Privé', '#appels-marche', 'authorized_export', '2026-03-15', source, now, now);

    const insContrib = db.prepare(`
      INSERT OR IGNORE INTO contributors
      (id, handle, server, n_forecasts, n_resolved, n_correct, hit_rate, brier, bias, shrunk_score, reliability_tier, layer_weight, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);
    const alpha = 20;
    const seedContribs = [
      ['v_delacroix', 'Bourse Europe Alpha', 41, 38, 27, 0.04],
      ['m_kessler', 'Value & Dividendes FR', 31, 29, 19, 0.08],
      ['s_renard', 'Macro Desk Privé', 26, 24, 13, -0.06],
      ['l_moreau', 'Bourse Europe Alpha', 14, 12, 10, 0.19],
      ['k_benali', 'Macro Desk Privé', 7, 5, 4, null],
    ];
    for (const [handle, server, nf, nr, nc, bias] of seedContribs) {
      const hitRate = nr > 0 ? Number((nc / nr).toFixed(4)) : null;
      const shrunk = Number(((nc + alpha * 0.5) / (nr + alpha)).toFixed(4));
      const tier = nr < 20 ? 'insufficient_sample' : shrunk >= 0.58 ? 'reliable' : shrunk >= 0.50 ? 'neutral' : 'weak';
      const weight = nr < 20 ? 0 : Number(Math.min(0.4, Math.max(0, shrunk - 0.5) * Math.sqrt(nr / (nr + alpha))).toFixed(4));
      insContrib.run(`contrib_${handle}`, handle, server, nf, nr, nc, hitRate, null, bias, shrunk, tier, weight, source, now, now);
    }

    const insDFc = db.prepare(`
      INSERT OR IGNORE INTO discord_forecasts
      (id, source_slug, raw_text, author, posted_at, ticker, direction, reference_price, target_price, deadline, extraction_confidence, needs_human_review, status, resolved_price, outcome, brier, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);
    insDFc.run('dfc_2026_11_25_air', 'bourse-europe-alpha', 'Long $AIR.PA at 170€, target 185€ by end of February 2027 on faster A320 production rates.', 'v_delacroix', '2026-11-25T14:20:00+01:00', 'AIR.PA', 'bull', 170.0, 185.0, '2027-02-28', 0.91, 0, 'open', null, null, null, source, now, now);
    insDFc.run('dfc_2026_11_26_tte', 'value-dividendes-fr', '$TTE.PA buy zone 61€, target 68€ over 3 months with a 5.2% dividend.', 'm_kessler', '2026-11-26T09:45:00+01:00', 'TTE.PA', 'bull', 61.0, 68.0, '2027-02-26', 0.88, 0, 'open', null, null, null, source, now, now);
    insDFc.run('dfc_2026_08_10_mc', 'macro-desk-prive', 'Caution on $MC.PA at 685€, risk of a return to 640€ before November on China slowdown.', 's_renard', '2026-08-10T11:00:00+01:00', 'MC.PA', 'bear', 685.0, 640.0, '2026-11-10', 0.86, 0, 'réalisée', 641.2, 'Direction and target reached', null, source, now, now);

    // 8. Exemples historiques fictifs : jamais retenus pour une calibration réelle.
    const insFc = db.prepare(`
      INSERT OR IGNORE INTO forecasts
      (id, ticker, issued_at, horizon, target_date, reference_price, p10, p50, p90, expected_return_pct, confidence, scenarios_json, drivers_json, invalidation_json, epistemic_json, sources_json, regime, degraded, missing_layers_json, status, review_flagged, resolved_at, outcome_price, error_pct, direction_correct, in_band, brier, correlation_id, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'neutre', 0, '[]', ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);

    for (let i = 0; i < 36; i++) {
      const co = SEED_COMPANIES[i % SEED_COMPANIES.length];
      const refP = Number((co.basePrice * (0.90 + deterministicRand(i + 11) * 0.14)).toFixed(2));
      const bullBias = (i % 3 === 0) ? -0.04 : 0.06;
      const p50 = Number((refP * (1 + bullBias)).toFixed(2));
      const p10 = Number((p50 * 0.88).toFixed(2));
      const p90 = Number((p50 * 1.12).toFixed(2));
      const expRet = Number((((p50 - refP) / refP) * 100).toFixed(2));
      const conf = Number((0.54 + (i % 4) * 0.06).toFixed(2));
      const dirHit = (i % 4 !== 0) ? 1 : 0; // calibrated: lowest conf (0.54) misses more often -> Brier ~0.182 < 0.22
      const realShift = dirHit ? bullBias * (0.7 + deterministicRand(i + 99) * 0.5) : -bullBias * 1.4;
      const outcomeP = Number((refP * (1 + realShift)).toFixed(2));
      const errPct = Number((((outcomeP - p50) / p50) * 100).toFixed(2));
      const inBand = (i % 5 !== 4) ? 1 : 0; // 80% coverage matching P10-P90 target (80% ± 7 pts)
      const brier = Number(Math.pow(conf - dirHit, 2).toFixed(4));
      const issued = new Date(Date.UTC(2026, 2 + Math.floor(i / 6), 5 + (i % 6) * 4)).toISOString();
      const target = new Date(Date.UTC(2026, 5 + Math.floor(i / 6), 5 + (i % 6) * 4)).toISOString().slice(0, 10);
      const drivers = [
        { layer: 'fondamentaux', direction: bullBias >= 0 ? 0.6 : -0.4, weight: 0.25, label: 'Quarterly results', evidence: [`earn_${co.ticker}_2026-Q3`] },
        { layer: 'macro', direction: bullBias >= 0 ? 0.2 : -0.5, weight: 0.15, label: 'Rate & PMI cycle', evidence: ['macro_bce_taux'] },
        { layer: 'secteur', direction: bullBias >= 0 ? 0.4 : -0.2, weight: 0.13, label: `${displayValue(co.sector)} momentum`, evidence: [] },
      ];
      insFc.run(
        `fc_hist_${String(i + 1).padStart(2, '0')}_${co.ticker.replace('.', '_')}`,
        co.ticker, issued, '3M', target, refP, p10, p50, p90, expRet, conf,
        JSON.stringify({ base: { probability: 0.55, thesis: 'Central path', triggers: ['Guidance tenue'] }, bull: { probability: 0.25, thesis: 'Margin surprise', triggers: ['Orders > consensus'] }, bear: { probability: 0.20, thesis: 'Macro slowdown', triggers: ['Volume decline'] } }),
        JSON.stringify(drivers),
        JSON.stringify([{ condition: `close < ${p10} € on two consecutive sessions`, action: 'review the thesis' }]),
        JSON.stringify({ faits: [`Reference price ${refP} €`], estimations: [`P50 target ${p50} €`], hypotheses: ['Rate regime unchanged'] }),
        JSON.stringify([{ name: 'AEGIS history', url: 'https://aegis.local', retrieved_at: issued }]),
        'resolved', `${target}T18:30:00+01:00`, outcomeP, errPct, dirHit, inBand, brier, `cor_hist_${i + 1}`, source, issued, now
      );
    }

    // 9. Lessons from historical errors
    const insLesson = db.prepare(`
      INSERT OR IGNORE INTO lessons
      (id, date, ticker, trigger_forecast, responsible_layer, error_type, error_pct, description, policy_change, applied, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?, ?)
    `);
    insLesson.run('lesson_2026_09_10_mc', '2026-09-10', 'MC.PA', 'fc_hist_02_MC_PA', 'macro', 'direction_fausse', -11.4, 'Overestimated the speed of the recovery in Chinese discretionary consumption.', 'Extended the impact duration of the China macro signal to 120 days and reduced the short-term weight.', source, now, now);
    insLesson.run('lesson_2026_08_19_air', '2026-08-19', 'AIR.PA', 'fc_hist_01_AIR_PA', 'fondamentaux', 'amplitude_sous_estimee', -10.8, 'Underestimated the sensitivity of quarterly FCF to engine supplier delays.', 'Added an explicit invalidation threshold on cumulative monthly deliveries.', source, now, now);

    // 10. Strategies & runs
    const insStrat = db.prepare(`
      INSERT OR IGNORE INTO strategies
      (id, slug, name, author, thesis, horizon, risk_level, sectors_json, constraints_json, allocations_json, status, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);
    const insRun = db.prepare(`
      INSERT OR IGNORE INTO strategy_runs
      (id, strategy_slug, period, cagr, volatility, sharpe, max_drawdown, dividend_yield, vs_benchmark, benchmark_name, holdings_json, curve_json, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'CAC 40 GR', ?, ?, ?, 1, ?, ?)
    `);

    const seedStrats = [
      {
        slug: 'qualite-fcf-europe', name: 'Quality & FCF Europe', author: 'engine',
        thesis: 'Selection of European leaders with growing free cash flow and controlled net debt.',
        horizon: '3A', risk: 'moderee', sectors: ['Aéronautique & Défense', 'Industrie', 'Santé'],
        constraints: { max_drawdown_pct: 15, yield_ratio: 35, reinvest_dividends: true },
        allocations: [{ ticker: 'AIR.PA', weight: 0.30, rationale: 'Carnet 8 749 avions & FCF' }, { ticker: 'SU.PA', weight: 0.30, rationale: 'Organic growth +11.2%' }, { ticker: 'SAF.PA', weight: 0.20, rationale: 'High-margin engine services' }, { ticker: 'SAN.PA', weight: 0.20, rationale: 'Healthcare buffer & 4.07% dividend' }],
        run: { cagr: 13.4, vol: 12.1, sharpe: 0.94, dd: -11.8, div: 2.6, vs: 4.5, curve: [100,104,107,105,112,118,121,126,129,134,139,145] }
      },
      {
        slug: 'dividendes-couverts-4pct', name: 'Covered Dividends 4%+', author: 'user',
        thesis: 'Distributed yield above 4%, fully covered by operating free cash flow, contained volatility.',
        horizon: '5A', risk: 'faible', sectors: ['Énergie', 'Santé', 'Luxe'],
        constraints: { max_drawdown_pct: 12, yield_ratio: 75, reinvest_dividends: true },
        allocations: [{ ticker: 'TTE.PA', weight: 0.45, rationale: 'Yield 5.25%, covered 1.7x' }, { ticker: 'SAN.PA', weight: 0.35, rationale: 'Growing 4.07% dividend' }, { ticker: 'MC.PA', weight: 0.20, rationale: 'Resilient cash flow' }],
        run: { cagr: 10.2, vol: 9.8, sharpe: 0.86, dd: -8.9, div: 4.7, vs: 1.3, curve: [100,102,104,106,108,111,113,116,120,124,129,133] }
      },
      {
        slug: 'asymetrie-industrie-energie', name: 'Industry & Energy Asymmetry', author: 'engine',
        thesis: 'Combination of industrial growth in electrification/aerospace and an energy cash-flow anchor.',
        horizon: '3A', risk: 'elevee', sectors: ['Aéronautique & Défense', 'Industrie', 'Énergie', 'Semi-conducteurs'],
        constraints: { max_drawdown_pct: 20, yield_ratio: 25, reinvest_dividends: false },
        allocations: [{ ticker: 'SU.PA', weight: 0.30, rationale: 'Data centers' }, { ticker: 'AIR.PA', weight: 0.25, rationale: 'Production ramp-up' }, { ticker: 'TTE.PA', weight: 0.25, rationale: 'Cash-flow anchor' }, { ticker: 'ASML.AS', weight: 0.20, rationale: 'Monopole EUV' }],
        run: { cagr: 15.8, vol: 16.4, sharpe: 0.83, dd: -16.2, div: 2.9, vs: 6.9, curve: [100,106,102,110,117,114,124,131,135,142,148,155] }
      }
    ];
    for (const s of seedStrats) {
      insStrat.run(`strat_${s.slug}`, s.slug, s.name, s.author, s.thesis, s.horizon, s.risk, JSON.stringify(s.sectors), JSON.stringify(s.constraints), JSON.stringify(s.allocations), 'active', source, now, now);
      insRun.run(`run_${s.slug}_3y`, s.slug, '2023-12..2026-11', s.run.cagr, s.run.vol, s.run.sharpe, s.run.dd, s.run.div, s.run.vs, JSON.stringify(s.allocations), JSON.stringify(s.run.curve), source, now, now);
    }

    // 11. Journal posts
    const insPost = db.prepare(`
      INSERT OR IGNORE INTO journal_posts
      (id, slug, title, excerpt, body_md, tags_json, published_at, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);
    insPost.run(
      'post_brier_calibration', 'pourquoi-le-brier-score-remplace-les-opinions',
      'Why the Brier score replaces opinions in equity analysis',
      'A success rate without an associated probability hides overconfidence. A look at the calibration method used by AEGIS.',
      '## Measuring uncertainty\n\nSaying a stock will rise is not enough: you must set a P10–P90 range, an explicit probability and an invalidation level verifiable at a fixed date.',
      JSON.stringify(['calibration', 'methode', 'brier']), '2026-11-20', source, now, now
    );

    // 12. Default scoped API key for local administration & AI tools
    // Schéma antérieur à 016 (tests de rollback) : pas de colonne role ni de scopes de rôle.
    const hasRole = db.prepare('PRAGMA table_info(api_keys)').all().some((c) => c.name === 'role');
    const insKey = db.prepare(hasRole ? `
      INSERT OR IGNORE INTO api_keys (id, name, key_hash, scopes_json, active, created, role)
      VALUES (?, ?, ?, ?, 1, ?, 'owner')
    ` : `
      INSERT OR IGNORE INTO api_keys (id, name, key_hash, scopes_json, active, created)
      VALUES (?, ?, ?, ?, 1, ?)
    `);
    if (adminApiKey) insKey.run(
      'key_default_admin',
      'Local Dev Admin Key',
      hashApiKey(adminApiKey),
      JSON.stringify(hasRole
        ? ['read:data', 'read:vault', 'write:vault', 'write:analyses', 'research:run', 'read:audit', 'admin:jobs', 'admin:owner']
        : ['read:data', 'read:vault', 'write:vault', 'write:analyses', 'admin:jobs']),
      now
    );

    db.exec('COMMIT;');
  } catch (err) {
    rollBack(db);
    throw err;
  }
}
