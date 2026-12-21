import { listPolitical } from '../ingestion/political.js';
import { computeMovers } from '../engine/movers.js';
import { crossReference } from '../engine/crossref.js';
import { resolveForecast } from '../engine/learning.js';
import { proposeStrategy } from '../engine/strategies.js';
import { listDividendEvents, computeDividendYields } from '../engine/dividends.js';
import { listAlertEvents } from '../engine/alerts.js';
import { listRegulatoryFilings } from '../ingestion/amfBdif.js';
import { buildMacroSnapshot } from '../engine/macroSnapshot.js';
import { buildMacroFeatures } from '../engine/macroFeatures.js';
import { getProviderUsageSummary } from '../ingestion/providerQuota.js';
import { buildProviderHealthSummary } from '../ingestion/providerMetrics.js';
import { getCacheStats } from '../ingestion/httpCache.js';
import { listQuoteConsensus } from '../ingestion/quoteRouter.js';
import { marketDate } from '../engine/marketQuotes.js';
import { buildChartSeries, CHART_SESSIONS } from '../engine/chartSeries.js';
import { LLM_USAGE_PERIODS, summarizeLlmUsage } from '../engine/aiUsage.js';

export const MCP_TOOL_DEFINITIONS = [
  {
    name: 'get_macro_features', requiredScope: 'read:data',
    description: 'Pack de variables macro pour l’algorithme : taux sans risque EUR/USD, pentes 10A−2A, VIX, HY/IG OAS, inflation, régime macro et couverture.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_provider_health', requiredScope: 'read:data',
    description: 'Scorecards de fiabilité (0–100), latence EWMA, taux de hits 304, marges de quotas gratuits et cache HTTP par fournisseur (aucun secret exposé).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_quote_consensus', requiredScope: 'read:data',
    description: 'Consensus multi-sources et détection d’anomalies/écarts (bps) sur les cours locaux.',
    inputSchema: { type: 'object', properties: { ticker: { type: 'string' } } },
  },
  {
    name: 'list_amf_filings', requiredScope: 'read:data',
    description: 'Catalogue local des déclarations de dirigeants AMF BDIF (MAR art. 19) avec liens PDF officiels uniquement.',
    inputSchema: { type: 'object', properties: { ticker: { type: 'string' } } },
  },
  {
    name: 'get_macro_snapshot', requiredScope: 'read:data',
    description: 'Derniers indicateurs macro officiels (taux BCE, courbe AAA 2A/10A, IPCH, taux FX) et pente 10A−2A calculée explicitement.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_provider_usage', requiredScope: 'read:data',
    description: 'Compteurs UTC (minute/jour) d’utilisation des quotas API fournisseurs (aucun secret ni clé exposé).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_dividend_events', requiredScope: 'read:data',
    description: 'Calendrier des dividendes éligibles (démonstration exclue) : ex-date, paiement, annonce, statut, source ; aucune date inventée, record date toujours nulle.',
    inputSchema: { type: 'object', properties: { ticker: { type: 'string' }, timing: { type: 'string', enum: ['upcoming', 'past', 'undated'] } } },
  },
  {
    name: 'get_dividend_yields', requiredScope: 'read:data',
    description: 'Rendement glissant 12 mois recalculé avec son calcul, ou la raison de son absence ; un rendement élevé est signalé, jamais présenté comme meilleur.',
    inputSchema: { type: 'object', properties: { ticker: { type: 'string' } } },
  },
  {
    name: 'list_alert_events', requiredScope: 'read:data',
    description: 'Déclenchements d’alertes de la clé appelante uniquement (observations, aucune cause attribuée).',
    inputSchema: { type: 'object', properties: { unread_only: { type: 'boolean' } } },
  },
  {
    name: 'list_political_disclosures', requiredScope: 'read:data',
    description: 'Lit les documents politiques locaux ; HATVP ne constitue pas un flux de transactions.',
    inputSchema: { type: 'object', properties: { ticker: { type: 'string' }, person_id: { type: 'string' }, country: { type: 'string', enum: ['FR','US'] } } },
  },
  {
    name: 'get_market_movers', requiredScope: 'read:data',
    description: 'Classement descriptif de cours locaux non fictifs ; pas un classement de tout le marché.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'cross_reference_sources', requiredScope: 'read:data',
    description: 'Co-occurrences documentaires insider, politique et actualités, sans score prédictif.',
    inputSchema: { type: 'object', required: ['ticker'], properties: { ticker: { type: 'string' } } },
  },
  {
    name: 'list_insider_transactions',
    requiredScope: 'read:data',
    description: 'Lit les 100 dernières lignes Form 4 pour un titre, avec dates et sources. Ne constitue pas un signal prédictif.',
    inputSchema: { type: 'object', required: ['ticker'], properties: { ticker: { type: 'string' } } },
  },
  {
    name: 'get_company_context',
    requiredScope: 'read:vault',
    description: 'Lit le vault Obsidian pour une entreprise (5 dernières analyses, recos ouvertes, prévisions, leçons, actualités 30j, stratégies exposées).',
    inputSchema: {
      type: 'object',
      required: ['ticker'],
      properties: { ticker: { type: 'string' } },
    },
  },
  {
    name: 'run_forecast',
    requiredScope: 'write:analyses',
    description: 'Exécute le pipeline complet en 5 étages (lecture vault préalable obligatoire + 7 couches + prévision P10–P90 + recommandation validée + persistance DB & vault).',
    inputSchema: {
      type: 'object',
      required: ['ticker'],
      properties: {
        ticker: { type: 'string' },
        horizon: { type: 'string', enum: ['1M', '3M', '6M', '1A'] },
      },
    },
  },
  {
    name: 'write_vault_note',
    requiredScope: 'write:vault',
    description: 'Écrit ou met à jour de façon idempotente une note dans le vault Obsidian en préservant octet pour octet le bloc HUMAN.',
    inputSchema: {
      type: 'object',
      required: ['id', 'type', 'filename', 'autoBody'],
      properties: {
        id: { type: 'string' },
        type: { type: 'string' },
        ticker: { type: 'string' },
        filename: { type: 'string' },
        autoBody: { type: 'string' },
        links: { type: 'array', items: { type: 'string' } },
        tags: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    name: 'list_open_forecasts',
    requiredScope: 'read:data',
    description: 'Liste les prévisions ouvertes (optionnellement filtrées par ticker).',
    inputSchema: {
      type: 'object',
      properties: { ticker: { type: 'string' } },
    },
  },
  {
    name: 'propose_strategy',
    requiredScope: 'write:analyses',
    description: 'Génère une proposition de stratégie contrainte (risque, drawdown, secteurs, exclusions, horizon, dividendes) et la persiste en DB + vault.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        risk_level: { type: 'string', enum: ['faible', 'moderee', 'elevee'] },
        max_drawdown_pct: { type: 'number' },
        sectors: { type: 'array', items: { type: 'string' } },
        exclusions: { type: 'array', items: { type: 'string' } },
        horizon: { type: 'string', enum: ['1A', '3A', '5A'] },
        yield_ratio: { type: 'number' },
        reinvest_dividends: { type: 'boolean' },
      },
    },
  },
  {
    name: 'resolve_forecast',
    requiredScope: 'write:analyses',
    description: 'Enregistre un prix manuel non attesté ; il est exclu de la calibration et ne crée pas de leçon automatique.',
    inputSchema: {
      type: 'object',
      required: ['forecast_id', 'outcome_price'],
      properties: {
        forecast_id: { type: 'string' },
        outcome_price: { type: 'number' },
      },
    },
  },
  {
    name: 'get_chart_series',
    requiredScope: 'read:data',
    description: 'Séries OHLC en chandeliers + indicateurs alignés (SMA 20/50, EMA 20, RSI 14, MACD, Bollinger 20×2) pour un titre local. Repli explicite mode=demo si aucun cours éligible ; indicatif, jamais une prévision.',
    inputSchema: {
      type: 'object',
      required: ['ticker'],
      properties: {
        ticker: { type: 'string' },
        sessions: { type: 'number' },
      },
    },
  },
  {
    name: 'get_ai_usage',
    requiredScope: 'read:data',
    description: 'Synthèse d’usage LLM sur la période (today|7d|30d) : total, répartition par modèle et fournisseur, jetons, latence moyenne, statuts. Aucun prompt ni secret exposé.',
    inputSchema: {
      type: 'object',
      properties: {
        period: { type: 'string', enum: ['today', '7d', '30d'] },
      },
    },
  },
];


function invalidArguments(message) {
  const err = new Error(`Arguments MCP invalides : ${message}`);
  err.statusCode = 400;
  err.code = 'MCP_INVALID_ARGUMENTS';
  return err;
}

/**
 * Validation serveur minimale du sous-ensemble JSON Schema exposé aux clients.
 * Les schémas sont des contrats : les appliquer ici évite qu'un appelant IA ou
 * HTTP contourne required/type/enum et atteigne la base avec des valeurs invalides.
 */
export function validateMcpToolArguments(definition, args) {
  if (args === undefined) args = {};
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw invalidArguments('un objet est attendu.');
  const schema = definition?.inputSchema || {};
  const properties = schema.properties || {};
  for (const name of schema.required || []) {
    if (args[name] === undefined || args[name] === null) throw invalidArguments(`champ requis absent : ${name}.`);
  }
  for (const [name, rule] of Object.entries(properties)) {
    const value = args[name];
    if (value === undefined || value === null) continue;
    if (rule.type === 'string' && typeof value !== 'string') throw invalidArguments(`${name} doit être une chaîne.`);
    if (rule.type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) throw invalidArguments(`${name} doit être un nombre fini.`);
    if (rule.type === 'boolean' && typeof value !== 'boolean') throw invalidArguments(`${name} doit être un booléen.`);
    if (rule.type === 'array') {
      if (!Array.isArray(value)) throw invalidArguments(`${name} doit être un tableau.`);
      if (rule.items?.type === 'string' && value.some((item) => typeof item !== 'string')) {
        throw invalidArguments(`${name} ne doit contenir que des chaînes.`);
      }
    }
    if (Array.isArray(rule.enum) && !rule.enum.includes(value)) {
      throw invalidArguments(`${name} doit valoir ${rule.enum.join(', ')}.`);
    }
  }
  return args;
}

export async function invokeMcpTool({ toolName, args = {}, principal, ctx }) {
  const def = MCP_TOOL_DEFINITIONS.find((t) => t.name === toolName);
  if (!def) {
    const err = new Error(`Outil MCP inconnu : ${toolName}`);
    err.statusCode = 404;
    throw err;
  }
  if (!ctx.security.hasScope(principal, def.requiredScope)) {
    const err = new Error(`Scope insuffisant : ${def.requiredScope} requis.`);
    err.statusCode = 403;
    throw err;
  }
  args = validateMcpToolArguments(def, args);

  let result;
  const today = () => marketDate(new Date(), ctx.config.timezone);
  const symbol = (value) => (typeof value === 'string' && value.trim() ? value.trim().toUpperCase() : null);
  switch (toolName) {
    case 'get_macro_features':
      result = buildMacroFeatures(ctx.db);
      break;
    case 'get_provider_health':
      result = buildProviderHealthSummary({
        db: ctx.db,
        providers: ctx.providers,
        ingestion: ctx.ingestion,
        usage: getProviderUsageSummary(ctx.db),
        cacheStats: getCacheStats(ctx.db),
      });
      break;
    case 'get_quote_consensus':
      result = { consensus: listQuoteConsensus(ctx.db, { ticker: symbol(args.ticker), limit: 50 }) };
      break;
    case 'list_amf_filings':
      result = listRegulatoryFilings(ctx.db, { ticker: symbol(args.ticker), source: 'amf_bdif', limit: 100 });
      break;
    case 'get_macro_snapshot':
      result = buildMacroSnapshot(ctx.db);
      break;
    case 'get_provider_usage':
      result = { usage: getProviderUsageSummary(ctx.db) };
      break;
    case 'list_dividend_events':
      result = listDividendEvents(ctx.db, { asOf: today(), ticker: symbol(args.ticker), timing: args.timing ?? null, limit: 100 });
      break;
    case 'get_dividend_yields':
      result = computeDividendYields(ctx.db, { asOf: today(), ticker: symbol(args.ticker), limit: 100 });
      break;
    case 'list_alert_events':
      // Propriété par clé : jamais les alertes d'une autre clé, même pour un administrateur.
      result = listAlertEvents(ctx.db, principal.id, { unreadOnly: args.unread_only === true, limit: 100 });
      break;
    case 'list_political_disclosures':
      result = listPolitical(ctx.db, { ticker: args.ticker, personId: args.person_id, country: args.country });
      break;
    case 'get_market_movers':
      result = computeMovers(ctx.db);
      break;
    case 'cross_reference_sources':
      result = crossReference(ctx.db, args.ticker);
      break;
    case 'list_insider_transactions':
      result = ctx.db.prepare('SELECT * FROM insider_transactions WHERE ticker = ? ORDER BY transaction_date DESC, id DESC LIMIT 100').all(args.ticker.toUpperCase());
      break;
    case 'get_company_context':
      result = await ctx.vault.getCompanyContext(args.ticker);
      break;
    case 'run_forecast':
      result = await ctx.pipeline.runForCompany(args.ticker, { horizon: args.horizon || '3M' });
      break;
    case 'write_vault_note':
      result = await ctx.vault.upsertNote({
        id: args.id,
        type: args.type,
        ticker: args.ticker || null,
        filename: args.filename,
        autoBody: args.autoBody,
        links: args.links || [],
        tags: args.tags || [],
        source: { name: `mcp:${principal.actor}`, url: null, retrieved_at: new Date().toISOString() },
      });
      break;
    case 'list_open_forecasts':
      result = args.ticker
        ? ctx.db.prepare("SELECT * FROM forecasts WHERE status = 'open' AND ticker = ? ORDER BY issued_at DESC").all(args.ticker)
        : ctx.db.prepare("SELECT * FROM forecasts WHERE status = 'open' ORDER BY issued_at DESC").all();
      break;
    case 'propose_strategy':
      result = await proposeStrategy(ctx.db, ctx.vault, args, { timezone: ctx.config.timezone, benchmarkTicker: ctx.config.backtestBenchmarkTicker });
      break;
    case 'resolve_forecast':
      result = await resolveForecast(ctx.db, ctx.vault, args.forecast_id, Number(args.outcome_price), { timezone: ctx.config.timezone });
      break;
    case 'get_chart_series': {
      const sessions = args.sessions === undefined ? CHART_SESSIONS.default : Number(args.sessions);
      if (!Number.isInteger(sessions) || sessions < CHART_SESSIONS.min || sessions > CHART_SESSIONS.max) {
        throw invalidArguments(`sessions doit être un entier entre ${CHART_SESSIONS.min} et ${CHART_SESSIONS.max}.`);
      }
      // Les erreurs 400/404 de buildChartSeries portent déjà un statusCode explicite.
      result = buildChartSeries(ctx.db, symbol(args.ticker) || '', { sessions });
      break;
    }
    case 'get_ai_usage': {
      const period = args.period || 'today';
      if (!LLM_USAGE_PERIODS.includes(period)) throw invalidArguments(`period doit valoir ${LLM_USAGE_PERIODS.join(', ')}.`);
      result = summarizeLlmUsage(ctx.db, { period });
      break;
    }
    default: {
      // Inatteignable tant que le switch couvre MCP_TOOL_DEFINITIONS ; garde-fou explicite pour toute
      // définition ajoutée sans implémentation (sinon erreur 500 opaque au lieu d'un message clair).
      const err = new Error(`Outil MCP déclaré mais non implémenté : ${toolName}`);
      err.statusCode = 501;
      throw err;
    }
  }

  ctx.security.audit({
    actor: principal.actor,
    action: `mcp:${toolName}`,
    resource: args.ticker || args.id || args.forecast_id || 'global',
    details: { args_keys: Object.keys(args || {}) },
  });

  return result;
}
