import { acknowledgeSecFilings } from './secQueue.js';
import { persistSecObservations } from './secObservations.js';
import { normalizeSecTimestamp, normalizeSecForm } from './secMetadata.js';
import { persistPolitical } from './political.js';
import { runBoundedPool } from './batchPool.js';
import { matchStoredFilings, persistRegulatoryFilings } from './amfBdif.js';
import { CircuitBreaker } from './circuitBreaker.js';
import { reserveRatio } from '../config.js';
import { StaleWhileRevalidateCache, CACHE_TTLS } from './cache.js';
import { contradictsItsSession, hasVerifiedClose, isValidCivilDate, sortOutImpossible, marketDate, marketSchedule, withoutImpossible } from '../engine/marketQuotes.js';
import { persistRegulatoryPublications } from './amf.js';
import { persistMacroObservations } from './macroSeries.js';
import { attestClose, attestConsensusClose, dropContradictedCloses, hasMissingSessions, persistQuoteHistory } from './quoteHistory.js';
import { rankQuoteSources, computeQuoteConsensus, persistQuoteConsensusResult, SOURCE_TO_PROVIDER } from './quoteRouter.js';
import { recordProviderCall } from './providerMetrics.js';
import { webAddress } from './webAddress.js';
import { staleSeries } from './staleSeries.js';
import { isUsListing, visitFollowed } from './checkpoints.js';
import { quotedInSubunit } from './currencyUnits.js';
import { measureRestatement, persistRestatedHistory, persistWholeHistory } from './restatement.js';
import { LATEST_PERIOD_FIRST } from '../engine/yearBefore.js';

function toArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Sources réelles alimentées par chaque job : sert à restaurer, après un redémarrage, la date du
 * dernier contact réussi (sinon toute source paraît « jamais contactée » jusqu'au prochain passage).
 */
const JOB_SOURCES = Object.freeze({
  ingest_quotes: ['quotes_primary', 'quotes_fallback', 'quotes_tiingo', 'quotes_fmp', 'quotes_twelve_data', 'quotes_eodhd', 'quotes_polygon', 'quotes_finnhub', 'quotes_alpha_vantage'],
  ingest_quote_history: ['quotes_history'],
  ingest_fundamentals: ['fundamentals_dila', 'fundamentals_esef'],
  ingest_universe: ['universe_paris'],
  ingest_news: ['news_rss_1', 'news_rss_2', 'news_rss_3', 'news_rss_4', 'news_rss_5'],
  ingest_news_gdelt: ['news_gdelt'],
  ingest_dividends: ['dividends_feed', 'dividends_yahoo'],
  ingest_earnings: ['earnings_feed'],
  ingest_insider: ['insider_edgar', 'amf_bdif'],
  ingest_political: ['political_hatvp', 'political_house_clerk'],
  ingest_macro: ['macro_ecb_fx', 'macro_frankfurter', 'macro_ecb', 'macro_us_treasury', 'macro_fred', 'macro_eurostat'],
  ingest_macro_series: ['macro_series'],
  ingest_reference: ['reference_identifiers'],
  ingest_regulatory: ['regulatory_amf'],
});

/** Libellé `source` persisté par adaptateur de taux de change (tous publient les taux de référence BCE). */
/** Asked only when the source before them does not answer, or when an administrator starts a backfill: never having been asked is their normal state. */
const STANDBY_SOURCES = new Set(['quotes_fallback', 'macro_frankfurter', 'macro_global']);

const MACRO_FX_SOURCE_LABELS = Object.freeze({ macro_ecb_fx: 'live:ecb-exr', macro_frankfurter: 'live:frankfurter-ecb' });
/** Identifiant du registre fournisseurs (télémétrie provider_metrics) par adaptateur de change. */
const MACRO_FX_PROVIDER_IDS = Object.freeze({ macro_ecb_fx: 'ecb_data_portal', macro_frankfurter: 'frankfurter' });

/** Stocks asked a second time by the collection of the histories, and the pause before each. */
const HISTORY_RETRIES = 40;
const HISTORY_RETRY_MS = 3000;

export class IngestionService {
  /**
   * @param {object} opts
   * @param {boolean} [opts.enableLiveFetch] active les adaptateurs réseau (sinon base locale déterministe)
   * @param {object} [opts.liveAdapters]    adaptateurs réseau construits par `createLiveAdapters()`
   * @param {object} [opts.adapters]        surcharges explicites (tests, fournisseurs spécifiques)
   */
  constructor({ db, logger, enableLiveFetch = false, adapters = {}, liveAdapters = null, configuredSources = null, timezone = 'Europe/Paris', quoteFetchMode = 'failover', quoteOutlierBps = 200, quotaReserveRatio = 0.2, historyRetryMs = HISTORY_RETRY_MS }) {
    this.db = db;
    this.historyRetryMs = historyRetryMs;
    this.logger = logger;
    this.enableLiveFetch = enableLiveFetch;
    this.configuredSources = configuredSources;
    this.timezone = timezone;
    this.quoteFetchMode = quoteFetchMode === 'consensus' ? 'consensus' : 'failover';
    this.quoteOutlierBps = Number.isFinite(quoteOutlierBps) && quoteOutlierBps > 0 ? quoteOutlierBps : 200;
    this.quotaReserveRatio = reserveRatio(quotaReserveRatio);
    this.cache = new StaleWhileRevalidateCache();

    // Au moins 2 sources pour les cours (primaire + repli), 3 pour les news (RSS indépendants)
    this.breakers = {
      quotes_primary: new CircuitBreaker('quotes_primary'),
      quotes_fallback: new CircuitBreaker('quotes_fallback'),
      quotes_fmp: new CircuitBreaker('quotes_fmp'),
      quotes_tiingo: new CircuitBreaker('quotes_tiingo'),
      quotes_eodhd: new CircuitBreaker('quotes_eodhd'),
      quotes_alpha_vantage: new CircuitBreaker('quotes_alpha_vantage'),
      quotes_finnhub: new CircuitBreaker('quotes_finnhub'),
      quotes_twelve_data: new CircuitBreaker('quotes_twelve_data'),
      quotes_polygon: new CircuitBreaker('quotes_polygon'),
      news_gdelt: new CircuitBreaker('news_gdelt'),
      macro_series: new CircuitBreaker('macro_series'),
      reference_identifiers: new CircuitBreaker('reference_identifiers'),
      quotes_history: new CircuitBreaker('quotes_history'),
      fundamentals_dila: new CircuitBreaker('fundamentals_dila'),
      fundamentals_esef: new CircuitBreaker('fundamentals_esef'),
      universe_paris: new CircuitBreaker('universe_paris'),
      news_rss_1: new CircuitBreaker('news_rss_1'),
      news_rss_2: new CircuitBreaker('news_rss_2'),
      news_rss_3: new CircuitBreaker('news_rss_3'),
      news_rss_4: new CircuitBreaker('news_rss_4'),
      news_rss_5: new CircuitBreaker('news_rss_5'),
      dividends_feed: new CircuitBreaker('dividends_feed'),
      dividends_yahoo: new CircuitBreaker('dividends_yahoo'),
      dividends_twelve_data: new CircuitBreaker('dividends_twelve_data'),
      earnings_feed: new CircuitBreaker('earnings_feed'),
      macro_ecb_fx: new CircuitBreaker('macro_ecb_fx'),
      sec_companyfacts: new CircuitBreaker('sec_companyfacts'),
      earnings_finnhub: new CircuitBreaker('earnings_finnhub'),
      earnings_alpha_vantage: new CircuitBreaker('earnings_alpha_vantage'),
      news_finnhub: new CircuitBreaker('news_finnhub'),
      macro_frankfurter: new CircuitBreaker('macro_frankfurter'),
      macro_ecb: new CircuitBreaker('macro_ecb'),
      macro_us_treasury: new CircuitBreaker('macro_us_treasury'),
      macro_fred: new CircuitBreaker('macro_fred'),
      macro_eurostat: new CircuitBreaker('macro_eurostat'),
      macro_global: new CircuitBreaker('macro_global'),
      macro_eia: new CircuitBreaker('macro_eia'),
      insider_edgar: new CircuitBreaker('insider_edgar'),
      regulatory_amf: new CircuitBreaker('regulatory_amf'),
      amf_bdif: new CircuitBreaker('amf_bdif'),
      political_hatvp: new CircuitBreaker('political_hatvp'),
      political_house_clerk: new CircuitBreaker('political_house_clerk'),
    };

    const localAdapters = {
      quotes_primary: (ticker) => this.#defaultLocalQuote(ticker, 'quotes_primary'),
      quotes_fallback: (ticker) => this.#defaultLocalQuote(ticker, 'quotes_fallback'),
      news_rss_1: () => this.#defaultLocalNews('rss_amf_officiel'),
      news_rss_2: () => this.#defaultLocalNews('rss_eurostat_macro'),
      news_rss_3: () => this.#defaultLocalNews('rss_presse_eco'),
      dividends_feed: () => this.#defaultLocalDividends(),
      earnings_feed: () => this.#defaultLocalEarnings(),
      insider_edgar: () => this.#defaultLocalInsider(),
      political_hatvp: async () => ({ items: [], skipped: 0, total: 0, local_only: true }),
    };

    this.adapters = {
      ...localAdapters,
      ...(enableLiveFetch && liveAdapters ? liveAdapters : {}),
      ...adapters,
    };
  }

  async #defaultLocalQuote(ticker, sourceName) {
    const today = marketDate(new Date(), marketSchedule(ticker)?.timezone || this.timezone);
    const row = this.db.prepare('SELECT close, date, open, high, low, volume, adj_close, source, close_verified_at, close_verification FROM quotes_daily WHERE ticker = ? AND date <= ? AND close > 0 ORDER BY date DESC LIMIT 1').get(ticker, today);
    if (!row) throw new Error(`No known price for ${ticker}`);
    // En mode offline déterministe, on renvoie la dernière clôture fiable horodatée sans inventer de bruit
    return {
      ticker,
      date: row.date,
      close: row.close,
      open: row.open,
      high: row.high,
      low: row.low,
      volume: row.volume,
      adj_close: row.adj_close,
      source: row.source,
      close_verified_at: row.close_verified_at,
      close_verification: row.close_verification,
      adapter: this.enableLiveFetch ? `${sourceName}:live-fallback` : `${sourceName}:local-db`,
    };
  }

  async #defaultLocalNews(sourceName) {
    return this.db.prepare('SELECT id, date, title, source, url, summary, sentiment, tickers_json, sectors_json, impact, regulation FROM news ORDER BY date DESC LIMIT 5').all().map((r) => ({
      ...r,
      source: r.source || sourceName,
    }));
  }

  async #defaultLocalDividends() {
    return this.db.prepare('SELECT * FROM dividends ORDER BY ex_date ASC').all();
  }

  async #defaultLocalEarnings() {
    return this.db.prepare(`SELECT * FROM earnings ${LATEST_PERIOD_FIRST}`).all();
  }

  async #defaultLocalInsider() {
    return this.db.prepare('SELECT * FROM insider_transactions ORDER BY transaction_date DESC LIMIT 100').all();
  }

  #persistQuoteRow(ticker, quote, srcName) {
    const now = new Date().toISOString();
    const { open, high, low, volume, adj_close: adjusted } = withoutImpossible(quote);
    this.db.prepare(`
      INSERT INTO quotes_daily (id, ticker, date, open, high, low, close, volume, adj_close, source, schema_version, created, updated, close_verified_at, close_verification)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
      ON CONFLICT(ticker, date) DO UPDATE SET
        open=excluded.open, high=excluded.high, low=excluded.low, close=excluded.close, volume=excluded.volume,
        adj_close=COALESCE(excluded.adj_close, quotes_daily.adj_close), source=excluded.source, updated=excluded.updated,
        close_verified_at=CASE WHEN excluded.close_verified_at IS NOT NULL THEN excluded.close_verified_at
          WHEN quotes_daily.close=excluded.close AND quotes_daily.source=excluded.source THEN quotes_daily.close_verified_at ELSE NULL END,
        close_verification=CASE WHEN excluded.close_verified_at IS NOT NULL THEN excluded.close_verification
          WHEN quotes_daily.close=excluded.close AND quotes_daily.source=excluded.source THEN quotes_daily.close_verification ELSE NULL END
    `).run(
      `q_${ticker}_${quote.date}`, ticker, quote.date,
      open, high, low,
      quote.close, volume, adjusted, quote.source || srcName, now, now,
      quote.close_verified_at ?? null, quote.close_verification ?? null,
    );
  }

  /**
   * Price to show when the sources disagree. The middle of two prices was never quoted by anyone: the price already stored for that day stays, otherwise the one of the
   * preferred source is taken (in the currency of the stock, if the disagreement is about it), without attestation. The disagreement itself is recorded apart.
   */
  #disputedQuote(ticker, consensus, observations) {
    const stored = this.db.prepare("SELECT ticker, date, open, high, low, close, volume, source FROM quotes_daily WHERE ticker = ? AND date = ? AND close > 0 AND source NOT LIKE 'seed:%'").get(ticker, consensus.quote_date);
    if (stored) return { ...stored, stored: true };
    const currency = this.db.prepare('SELECT currency FROM companies WHERE ticker = ?').get(ticker)?.currency;
    const contributing = new Set(consensus.contributing.map((c) => c.provider_id));
    const candidates = observations.filter((o) => contributing.has(o.provider_id) && o.date === consensus.quote_date);
    const { open, high, low, close, volume, source, source_name: name } = candidates.find((o) => o.currency === currency) ?? candidates[0];
    return { ticker, date: consensus.quote_date, open, high, low, close, volume, source: source || name };
  }

  #validateQuote(ticker, q) {
    const date = String(q?.date || '');
    if (q?.ticker !== ticker || !Number.isFinite(q?.close) || q.close <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date ||
        date > marketDate(new Date(), marketSchedule(ticker)?.timezone || this.timezone)) {
      throw new Error(`Invalid or undated price for ${ticker}`);
    }
    if (contradictsItsSession(q)) throw new Error(`Close of ${ticker} far outside the prices of its own session (${date}): not read.`);
    if (quotedInSubunit(ticker) && !q.currency) throw new Error(`Price of ${ticker} without a currency: pence or pounds, it is not known.`);
    if ((q.close_verified_at != null || q.close_verification != null) && !hasVerifiedClose(q, { timezone: this.timezone })) {
      throw new Error(`Invalid close attestation for ${ticker}`);
    }
    // Séance terminée depuis plus d'une heure : clôture attestée par l'opérateur (règle hasVerifiedClose).
    return attestClose(q);
  }

  /**
   * Récupère un cours avec routage intelligent par score de fiabilité + marge de quota.
   * Modes :
   * - `failover` (défaut) : s'arrête à la première source valide (économie maximale de quotas).
   * - `consensus` : recoupe jusqu'à `maxSources` sources indépendantes, filtre anomalies/splits
   *   (> `quoteOutlierBps`) et persiste `quote_observations` + `quote_consensus`.
   */
  async fetchQuote(ticker, { forceRefresh = false, mode = null, maxSources = 3, priority = 'priority' } = {}) {
    const effectiveMode = mode === 'consensus' || mode === 'failover' ? mode : this.quoteFetchMode;
    const cacheKey = `quote:${ticker}`;
    const cached = this.cache.get(cacheKey);
    if (cached.hit && !cached.stale && !forceRefresh && effectiveMode === 'failover') {
      return { data: cached.value.data, degraded: cached.value.degraded, sourcesDown: cached.value.sourcesDown, fromCache: true };
    }

    const baseCandidates = ['quotes_primary', 'quotes_fallback', 'quotes_tiingo', 'quotes_fmp', 'quotes_twelve_data', 'quotes_eodhd', 'quotes_polygon', 'quotes_finnhub', 'quotes_alpha_vantage']
      .filter((name) => typeof this.adapters[name] === 'function' && (!this.enableLiveFetch || this.configuredSources?.[name] !== false));
    const ranked = rankQuoteSources(baseCandidates, {
      db: this.db,
      breakers: this.breakers,
      priority,
      reserveRatio: this.quotaReserveRatio,
    });
    const quoteSources = ranked.length ? ranked.map((r) => r.source) : baseCandidates;
    const sourcesDown = baseCandidates.filter((name) => this.breakers[name]?.status?.().state === 'OPEN');

    if (effectiveMode === 'consensus') {
      const observations = [];
      const today = marketDate(new Date(), marketSchedule(ticker)?.timezone || this.timezone);
      for (const srcName of quoteSources.slice(0, Math.max(2, Math.min(5, maxSources)))) {
        const providerId = SOURCE_TO_PROVIDER[srcName] || srcName;
        const startedAt = Date.now();
        try {
          const quote = await this.breakers[srcName].execute(async () => this.#validateQuote(ticker, await this.adapters[srcName](ticker)));
          const latencyMs = Date.now() - startedAt;
          recordProviderCall(this.db, providerId, { ok: true, status: 200, latencyMs });
          observations.push({ ...quote, provider_id: providerId, source_name: srcName, latency_ms: latencyMs });
        } catch (err) {
          sourcesDown.push(srcName);
          if (err?.code === 'PROVIDER_QUOTA_EXCEEDED') {
            recordProviderCall(this.db, providerId, { ok: false, quotaBlocked: true, errorCode: 'QUOTA_EXCEEDED' });
          } else {
            recordProviderCall(this.db, providerId, { ok: false, latencyMs: Date.now() - startedAt, errorCode: err?.code || 'FETCH_ERROR' });
          }
          this.logger.warn(`Price source failed (${srcName}) for ${ticker}`, {
            job: 'ingest_quotes',
            errorClass: 'transient',
            context: { ticker, source: srcName, error: 'Price connector failed (sensitive details redacted).' },
          });
        }
      }
      const sourceWeights = Object.fromEntries(ranked.map((r) => [r.provider_id, r.weight ?? 1]));
      const consensus = computeQuoteConsensus(observations, { outlierBps: this.quoteOutlierBps, sourceWeights, today });
      if (consensus) {
        persistQuoteConsensusResult(this.db, ticker, consensus);
        // Clôture de consensus : attestée seulement si ≥ 2 fournisseurs distincts concordent (TD-002) ; une
        // clôture contestée reste non attestée (exclue des résolutions et backtests). Défaut corrigé : la ligne
        // de consensus était auparavant enregistrée sans attestation, donc inutilisable.
        const quote = consensus.status === 'disputed' ? this.#disputedQuote(ticker, consensus, observations) : attestConsensusClose({
          ticker,
          date: consensus.quote_date,
          open: consensus.open,
          high: consensus.high,
          low: consensus.low,
          close: consensus.consensus_close,
          volume: consensus.volume,
          source: consensus.status === 'consensus'
            ? `consensus:${consensus.contributing.map((c) => c.provider_id).join('+')}`
            : (consensus.contributing[0]?.source_name || 'consensus'),
        }, consensus);
        if (!quote.stored) this.#persistQuoteRow(ticker, quote, quote.source);
        const result = {
          data: quote,
          consensus: { ...consensus, observations: undefined },
          degraded: sourcesDown.length > 0 || consensus.status === 'disputed',
          sourcesDown: [...sourcesDown],
        };
        this.cache.set(cacheKey, result, CACHE_TTLS.quotes);
        return { ...result, fromCache: false };
      }
    } else {
      for (const srcName of quoteSources) {
        const providerId = SOURCE_TO_PROVIDER[srcName] || srcName;
        const startedAt = Date.now();
        try {
          const quote = await this.breakers[srcName].execute(async () => this.#validateQuote(ticker, await this.adapters[srcName](ticker)));
          const latencyMs = Date.now() - startedAt;
          recordProviderCall(this.db, providerId, { ok: true, status: 200, latencyMs });
          this.#persistQuoteRow(ticker, quote, srcName);
          const result = { data: quote, degraded: sourcesDown.length > 0, sourcesDown: [...sourcesDown] };
          this.cache.set(cacheKey, result, CACHE_TTLS.quotes);
          return { ...result, fromCache: false };
        } catch (err) {
          sourcesDown.push(srcName);
          if (err?.code === 'PROVIDER_QUOTA_EXCEEDED') {
            recordProviderCall(this.db, providerId, { ok: false, quotaBlocked: true, errorCode: 'QUOTA_EXCEEDED' });
          } else {
            recordProviderCall(this.db, providerId, { ok: false, latencyMs: Date.now() - startedAt, errorCode: err?.code || 'FETCH_ERROR' });
          }
          this.logger.warn(`Price source failed (${srcName}) for ${ticker}`, {
            job: 'ingest_quotes',
            errorClass: 'transient',
            context: { ticker, source: srcName, error: 'Price connector failed (sensitive details redacted).' },
          });
        }
      }
    }

    // Toutes les sources cours sont indisponibles → cache conservé + mode dégradé explicite
    if (cached.hit) {
      return {
        data: cached.value.data,
        degraded: true,
        sourcesDown,
        fromCache: true,
        staleSince: cached.updatedAt,
      };
    }

    // Dernier repli : dernière clôture en base transactionnelle
    const today = marketDate(new Date(), marketSchedule(ticker)?.timezone || this.timezone);
    const dbFallback = this.db.prepare('SELECT * FROM quotes_daily WHERE ticker = ? AND date <= ? AND close > 0 ORDER BY date DESC LIMIT 1').get(ticker, today);
    if (dbFallback) {
      return {
        data: dbFallback,
        degraded: true,
        sourcesDown,
        fromCache: true,
        staleSince: dbFallback.updated,
      };
    }

    throw new Error(`Unable to fetch the price of ${ticker} (sources down: ${sourcesDown.join(', ')})`);
  }

  /** Raccourci explicite pour recouper un ticker sur plusieurs sources gratuites. */
  fetchConsensusQuote(ticker, { maxSources = 3 } = {}) {
    return this.fetchQuote(ticker, { forceRefresh: true, mode: 'consensus', maxSources, priority: 'priority' });
  }

  /**
   * Ingestion macro : taux de change de référence BCE, normalisés en signaux de direction.
   * Ordre : BCE Data Portal (`macro_ecb_fx`, source primaire) puis Frankfurter (`macro_frankfurter`,
   * republication des mêmes taux BCE). La première source valide l'emporte ; l'identifiant
   * du signal ne dépend pas de la source (même fait publié), le libellé `source` si.
   */
  async fetchMacro() {
    const order = ['macro_ecb_fx', 'macro_frankfurter'];
    const disabled = (name) => this.enableLiveFetch && this.configuredSources?.[name] === false;
    // Fournisseurs désactivés dans le registre (Admin › Fournisseurs) : aucune requête.
    const candidates = order.filter((name) => !disabled(name));
    if (!candidates.length) {
      return { items: [], disabled: true, degraded: false, sourcesDown: [], sourcesIncomplete: [] };
    }
    const runnable = candidates.filter((name) => typeof this.adapters[name] === 'function');
    if (!runnable.length) {
      return { items: [], degraded: true, sourcesDown: candidates, sourcesIncomplete: [] };
    }
    const sourcesDown = [];
    for (const name of runnable) {
      const startedAt = Date.now();
      try {
        const statements = await this.#ingestFxRates(name);
        recordProviderCall(this.db, MACRO_FX_PROVIDER_IDS[name], { ok: true, status: 200, latencyMs: Math.max(0, Date.now() - startedAt) });
        return { items: statements, degraded: false, source: name, sourcesDown, sourcesIncomplete: [] };
      } catch (err) {
        recordProviderCall(this.db, MACRO_FX_PROVIDER_IDS[name], { ok: false, latencyMs: Math.max(0, Date.now() - startedAt), errorCode: err?.code || 'FETCH_ERROR' });
        sourcesDown.push(name);
        this.logger.warn('Macro feed unavailable', {
          job: 'ingest_macro',
          errorClass: 'transient',
          context: { source: name, error: 'Exchange rates unavailable (sensitive details redacted).' },
        });
      }
    }
    return { items: [], degraded: true, sourcesDown, sourcesIncomplete: [] };
  }

  async #ingestFxRates(name) {
    const sourceLabel = MACRO_FX_SOURCE_LABELS[name];
    const rates = await this.breakers[name].execute(this.adapters[name]);
    const base = String(rates.base || '').toUpperCase();
    // Garde-fou anti-anticipation : le pipeline consomme les signaux macro
    // filtrés sur leur date d'insertion (`created`), pas sur leur période.
    // Une période future ou invalide deviendrait donc immédiatement
    // utilisable — elle est rejetée ici (la source est comptée en échec).
    const today = marketDate(new Date(), this.timezone);
    if (!isValidCivilDate(String(rates.date || '')) || rates.date > today) {
      throw new Error('Invalid or future exchange rate date.');
    }
    // Variation calculée contre la dernière valeur BCE connue, quelle que soit la source de transport.
    const labels = Object.values(MACRO_FX_SOURCE_LABELS);
    const previousRateQuery = this.db.prepare(`SELECT value FROM macro_signals WHERE indicator IN (?, ?) AND source IN (${labels.map(() => '?').join(', ')}) AND period < ? ORDER BY period DESC LIMIT 1`);
    const now = new Date().toISOString();
    const statements = [];
    for (const [currency, rateRaw] of Object.entries(rates.rates || {})) {
      const rate = Number(rateRaw);
      if (!Number.isFinite(rate) || rate <= 0) continue;
      const previousRate = previousRateQuery.get(`${base}/${currency} rate`, `Taux ${base}/${currency}`, ...labels, rates.date)?.value ?? null;
      let direction = 0;
      let severity = 0;
      if (previousRate && Number.isFinite(previousRate) && previousRate > 0) {
        direction = Math.round(((rate - previousRate) / previousRate) * 1000) / 1000;
        severity = Math.min(1, Math.abs(direction) / 2);
      }
      statements.push({
        id: `macro_fx_${base}${currency}_${rates.date}`,
        theme: 'FX and liquidity',
        indicator: `${base}/${currency} rate`,
        value: rate,
        unit: 'rate',
        period: rates.date,
        direction,
        impact_duration_days: 5,
        severity,
        sectors_json: JSON.stringify([]),
        source: sourceLabel,
        schema_version: 1,
        created: now,
        updated: now,
      });
    }
    if (!statements.length) throw new Error('No usable rate.');
    this.cache.set('macro:rates', rates, CACHE_TTLS.macro);
    this.persistMacro(statements);
    return statements;
  }

  /** Persistance idempotente des signaux macro (clé : identifiant du signal). */
  persistMacro(items) {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO macro_signals
      (id, theme, indicator, value, unit, period, direction, impact_duration_days, severity, sectors_json, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        theme=excluded.theme, indicator=excluded.indicator, value=excluded.value, unit=excluded.unit, period=excluded.period,
        direction=excluded.direction, impact_duration_days=excluded.impact_duration_days, severity=excluded.severity,
        sectors_json=excluded.sectors_json, source=excluded.source, updated=excluded.updated
    `);
    let written = 0;
    for (const item of items || []) {
      const value = Number(item?.value);
      const direction = Number(item?.direction);
      const severity = Number(item?.severity);
      const allowNonPositive = item?.unit === '%' || item?.unit === 'pp' || item?.unit === 'bps';
      const periodStr = String(item?.period || '');
      const validPeriod = isValidCivilDate(periodStr) || (/^\d{4}-(0[1-9]|1[0-2])$/.test(periodStr)) || (/^\d{4}-Q[1-4]$/.test(periodStr));
      if (!item?.id || !item.indicator || !Number.isFinite(value) || (!allowNonPositive && value <= 0) || !Number.isFinite(direction) ||
          !Number.isFinite(severity) || severity < 0 || severity > 1 || !validPeriod) {
        this.logger.warn('Macro signal ignored (invalid fields)', { job: 'ingest_macro', errorClass: 'permanent', context: { id: item?.id ?? null } });
        continue;
      }
      const sectorsJson = item.sectors_json || (Array.isArray(item.sectors) ? JSON.stringify(item.sectors) : '[]');
      stmt.run(
        item.id, String(item.theme).slice(0, 120), String(item.indicator).slice(0, 120), value,
        item.unit || null, periodStr, direction, Number(item.impact_duration_days || 0),
        Math.max(0, Math.min(1, severity)), sectorsJson, item.source || 'ingestion', now, now,
      );
      written += 1;
    }
    return written;
  }

  async fetchNews() {
    const collected = [];
    const sourcesDown = [];
    const sourcesIncomplete = [];
    const rssSources = ['news_rss_1', 'news_rss_2', 'news_rss_3', 'news_rss_4', 'news_rss_5']
      .filter((name) => typeof this.adapters[name] === 'function');
    for (const srcName of rssSources) {
      if (this.enableLiveFetch && this.configuredSources?.[srcName] === false) continue;
      try {
        const items = await this.breakers[srcName].execute(() => this.adapters[srcName]());
        if (Array.isArray(items)) {
          collected.push(...items);
          if (items.rejected_dates > 0) sourcesIncomplete.push({ source: srcName, rejected_dates: items.rejected_dates });
        }
      } catch (err) {
        sourcesDown.push(srcName);
        this.logger.warn(`News feed unavailable (${srcName})`, {
          job: 'ingest_news',
          errorClass: 'transient',
          context: { source: srcName, error: 'News feed failed (sensitive details redacted).' },
        });
      }
    }
    // Actualités société complémentaires via Finnhub (uniquement si activé et clé présente).
    if (this.enableLiveFetch && typeof this.adapters.news_finnhub === 'function' && this.configuredSources?.quotes_finnhub !== false && this.configuredSources?.news_finnhub !== false) {
      const visit = async (ticker) => {
        try {
          const items = await this.breakers.news_finnhub.execute(() => this.adapters.news_finnhub(ticker));
          if (Array.isArray(items)) collected.push(...items);
          return true;
        } catch { return false; } // Complément optionnel : ne casse pas le flux principal.
      };
      // The free plan refuses the other listings: they come after the American ones, never in their way.
      await visitFollowed(this.db, 'news_finnhub', { limit: 10, keep: isUsListing }, visit);
      await visitFollowed(this.db, 'news_finnhub_other', { limit: 10, keep: (ticker) => !isUsListing(ticker) }, visit);
    }
    const dedup = new Map();
    for (const item of collected) {
      if (item && item.id) dedup.set(item.id, item);
    }
    return {
      items: [...dedup.values()],
      degraded: sourcesDown.length > 0 || sourcesIncomplete.length > 0,
      sourcesDown,
      sourcesIncomplete,
    };
  }

  /** Persistance idempotente des actualités (étage 1 INGEST → SQLite). */
  persistNews(items) {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO news (id, date, title, source, url, summary, sentiment, tickers_json, sectors_json, impact, regulation, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        date=excluded.date, title=excluded.title, source=excluded.source, url=excluded.url, summary=excluded.summary,
        sentiment=excluded.sentiment, tickers_json=excluded.tickers_json, sectors_json=excluded.sectors_json,
        impact=excluded.impact, regulation=excluded.regulation, updated=excluded.updated
    `);
    let written = 0;
    for (const item of items || []) {
      const sentiment = item?.sentiment == null || item.sentiment === '' ? NaN : Number(item.sentiment);
      if (!item?.id || !item.title || !isValidCivilDate(item.date) || item.date > now.slice(0, 10) || !Number.isFinite(sentiment)) {
        this.logger.warn('News item ignored (required fields missing)', { job: 'ingest_news', errorClass: 'permanent', context: { id: item?.id ?? null } });
        continue;
      }
      const impact = ['fort', 'moyen', 'faible'].includes(item.impact) ? item.impact : 'moyen';
      stmt.run(
        item.id, item.date, String(item.title).slice(0, 280), item.source || 'unknown', webAddress(item.url),
        String(item.summary || item.title).slice(0, 2000), Math.max(-1, Math.min(1, sentiment)),
        JSON.stringify(toArray(item.tickers ?? item.tickers_json)),
        JSON.stringify(toArray(item.sectors ?? item.sectors_json)),
        impact, item.regulation ? 1 : 0, now, now,
      );
      written += 1;
    }
    return written;
  }

  /** Persistance idempotente des dividendes (clé métier : ticker + exercice + libellé). */
  persistDividends(items) {
    const now = new Date().toISOString();
    const known = new Set(this.db.prepare('SELECT ticker FROM companies').all().map((r) => r.ticker));
    const stmt = this.db.prepare(`
      INSERT INTO dividends (id, ticker, fiscal_year, label, amount, yield_pct, announce_date, ex_date, pay_date, currency, status, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT DO UPDATE SET
        amount=excluded.amount, yield_pct=excluded.yield_pct, announce_date=excluded.announce_date,
        ex_date=excluded.ex_date, pay_date=excluded.pay_date, currency=excluded.currency, status=excluded.status, source=excluded.source, updated=excluded.updated
    `);
    let written = 0;
    for (const item of items || []) {
      const amount = Number(item?.amount);
      const year = Number(item?.fiscal_year);
      const currency = String(item?.currency || '').trim().toUpperCase();
      const dates = [item?.announce_date, item?.ex_date, item?.pay_date];
      if (!item?.ticker || !known.has(item.ticker) || !Number.isFinite(amount) || amount <= 0 ||
          item.fiscal_year == null || !Number.isInteger(year) || year < 1900 || year > 2200 || !/^[A-Z]{3}$/.test(currency) ||
          dates.some((date) => date != null && !isValidCivilDate(date))) {
        this.logger.warn('Dividend ignored (invalid ticker, amount, fiscal year, currency or date)', { job: 'ingest_dividends', errorClass: 'permanent', context: { ticker: item?.ticker ?? null } });
        continue;
      }
      const label = item.label || 'Non précisé'; // stored value, part of idx_dividends_event
      stmt.run(
        item.id || `div_${item.ticker}_${year}_${String(label).toLowerCase().replace(/\s+/g, '_')}${item.ex_date ? `_${item.ex_date}` : ''}`,
        item.ticker, year, label, amount,
        item.yield_pct ?? null, item.announce_date ?? null, item.ex_date ?? null, item.pay_date ?? null,
        currency, item.status || 'unknown', item.source || 'ingestion', now, now,
      );
      written += 1;
    }
    return written;
  }

  /** Persistance idempotente des résultats (clé métier : ticker + période). */
  persistEarnings(items) {
    const now = new Date().toISOString();
    const known = new Set(this.db.prepare('SELECT ticker FROM companies').all().map((r) => r.ticker));
    const stmt = this.db.prepare(`
      INSERT INTO earnings (id, ticker, period, date_publication, revenue, revenue_est, eps, eps_est, guidance, fcf, net_debt, per, ebit_margin_pct, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT DO UPDATE SET
        date_publication=excluded.date_publication, revenue=excluded.revenue, revenue_est=excluded.revenue_est,
        eps=excluded.eps, eps_est=excluded.eps_est, guidance=excluded.guidance, fcf=excluded.fcf,
        net_debt=excluded.net_debt, per=excluded.per, ebit_margin_pct=excluded.ebit_margin_pct, source=excluded.source, updated=excluded.updated
    `);
    let written = 0;
    for (const item of items || []) {
      if (!item?.ticker || !known.has(item.ticker) || !item.period || !isValidCivilDate(item.date_publication)) {
        this.logger.warn('Earnings result ignored (unknown ticker, missing period or date)', { job: 'ingest_earnings', errorClass: 'permanent', context: { ticker: item?.ticker ?? null } });
        continue;
      }
      stmt.run(
        item.id || `earn_${item.ticker}_${item.period}`, item.ticker, item.period, item.date_publication,
        item.revenue ?? null, item.revenue_est ?? null, item.eps ?? null, item.eps_est ?? null, item.guidance ?? null,
        item.fcf ?? null, item.net_debt ?? null, item.per ?? null, item.ebit_margin_pct ?? null,
        item.source || 'ingestion', now, now,
      );
      written += 1;
    }
    return written;
  }

  /** Persistance idempotente des transactions insider (identité : accession + déclarant + ligne XML). */
  persistInsider(items, { observations = [] } = {}) {
    // SAVEPOINT reste atomique même dans une transaction appelante.
    this.db.exec('SAVEPOINT persist_insider_batch');
    try {
      const written = this.#persistInsiderRows(items);
      persistSecObservations(this.db,observations);
      acknowledgeSecFilings(this.db,observations,items);
      this.db.exec('RELEASE persist_insider_batch');
      return written;
    } catch (err) {
      if (this.db.isTransaction) { this.db.exec('ROLLBACK TO persist_insider_batch; RELEASE persist_insider_batch'); }
      throw err;
    }
  }

  #persistInsiderRows(items) {
    const stmt = this.db.prepare(`
      INSERT INTO insider_transactions (transaction_index, instrument_type, cik, ticker, issuer_name, reporting_owner_cik, reporting_owner_name, officer_title, is_director, is_officer, is_ten_percent_owner, transaction_date, filing_date, transaction_code, shares, price_per_share, total_value, shares_owned_after, ownership_nature, is_10b5_plan, accession_number, filing_url, source, form_type, accepted_at, retrieved_at, security_title, acquired_disposed, transaction_timeliness, deemed_execution_date, equity_swap_involved, nature_of_ownership, conversion_or_exercise_price, exercise_date, expiration_date, underlying_security_title, underlying_shares, footnotes_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(accession_number, reporting_owner_cik, transaction_index) DO UPDATE SET
        form_type=COALESCE(insider_transactions.form_type,excluded.form_type),
        accepted_at=COALESCE(insider_transactions.accepted_at,excluded.accepted_at),
        retrieved_at=COALESCE(insider_transactions.retrieved_at,excluded.retrieved_at),
        -- Migration 023 : une réingestion complète les champs inconnus, n'écrase jamais une valeur connue.
        security_title=COALESCE(insider_transactions.security_title,excluded.security_title),
        acquired_disposed=COALESCE(insider_transactions.acquired_disposed,excluded.acquired_disposed),
        transaction_timeliness=COALESCE(insider_transactions.transaction_timeliness,excluded.transaction_timeliness),
        deemed_execution_date=COALESCE(insider_transactions.deemed_execution_date,excluded.deemed_execution_date),
        equity_swap_involved=COALESCE(insider_transactions.equity_swap_involved,excluded.equity_swap_involved),
        nature_of_ownership=COALESCE(insider_transactions.nature_of_ownership,excluded.nature_of_ownership),
        conversion_or_exercise_price=COALESCE(insider_transactions.conversion_or_exercise_price,excluded.conversion_or_exercise_price),
        exercise_date=COALESCE(insider_transactions.exercise_date,excluded.exercise_date),
        expiration_date=COALESCE(insider_transactions.expiration_date,excluded.expiration_date),
        underlying_security_title=COALESCE(insider_transactions.underlying_security_title,excluded.underlying_security_title),
        underlying_shares=COALESCE(insider_transactions.underlying_shares,excluded.underlying_shares),
        footnotes_json=COALESCE(insider_transactions.footnotes_json,excluded.footnotes_json)
      WHERE (insider_transactions.form_type IS NULL AND excluded.form_type IS NOT NULL)
        OR (insider_transactions.accepted_at IS NULL AND excluded.accepted_at IS NOT NULL)
        OR (insider_transactions.retrieved_at IS NULL AND excluded.retrieved_at IS NOT NULL)
        OR (insider_transactions.security_title IS NULL AND excluded.security_title IS NOT NULL)
        OR (insider_transactions.acquired_disposed IS NULL AND excluded.acquired_disposed IS NOT NULL)
        OR (insider_transactions.transaction_timeliness IS NULL AND excluded.transaction_timeliness IS NOT NULL)
        OR (insider_transactions.deemed_execution_date IS NULL AND excluded.deemed_execution_date IS NOT NULL)
        OR (insider_transactions.equity_swap_involved IS NULL AND excluded.equity_swap_involved IS NOT NULL)
        OR (insider_transactions.nature_of_ownership IS NULL AND excluded.nature_of_ownership IS NOT NULL)
        OR (insider_transactions.conversion_or_exercise_price IS NULL AND excluded.conversion_or_exercise_price IS NOT NULL)
        OR (insider_transactions.exercise_date IS NULL AND excluded.exercise_date IS NOT NULL)
        OR (insider_transactions.expiration_date IS NULL AND excluded.expiration_date IS NOT NULL)
        OR (insider_transactions.underlying_security_title IS NULL AND excluded.underlying_security_title IS NOT NULL)
        OR (insider_transactions.underlying_shares IS NULL AND excluded.underlying_shares IS NOT NULL)
        OR (insider_transactions.footnotes_json IS NULL AND excluded.footnotes_json IS NOT NULL)
    `);
    let written = 0;
    for (const item of items || []) {
      if (!item?.transaction_index || !item?.reporting_owner_cik || !isValidCivilDate(item?.filing_date) || !item?.cik || !item?.accession_number || !item?.transaction_code || !item?.transaction_date || !isValidCivilDate(item.transaction_date)) {
        this.logger.warn('Insider transaction ignored (missing CIK, accession, code or date)', { job: 'ingest_insider', errorClass: 'permanent', context: { ticker: item?.ticker ?? null } });
        continue;
      }
      const result = stmt.run(
        item.transaction_index, item.instrument_type, item.cik, item.ticker ?? null, item.issuer_name || 'Unknown',
        item.reporting_owner_cik || '', item.reporting_owner_name || 'Unknown',
        item.officer_title ?? null, item.is_director ? 1 : 0, item.is_officer ? 1 : 0, item.is_ten_percent_owner ? 1 : 0,
        item.transaction_date, item.filing_date, item.transaction_code,
        item.shares ?? null, item.price_per_share ?? null, item.total_value ?? null,
        item.shares_owned_after ?? null, item.ownership_nature ?? null, item.is_10b5_plan === null || item.is_10b5_plan === undefined ? null : item.is_10b5_plan ? 1 : 0,
        item.accession_number, item.filing_url ?? null, item.source || 'sec_edgar',
        normalizeSecForm(item.form_type), normalizeSecTimestamp(item.accepted_at), normalizeSecTimestamp(item.retrieved_at),
        item.security_title ?? null, item.acquired_disposed ?? null, item.transaction_timeliness ?? null, item.deemed_execution_date ?? null, item.equity_swap_involved ?? null, item.nature_of_ownership ?? null, item.conversion_or_exercise_price ?? null, item.exercise_date ?? null, item.expiration_date ?? null, item.underlying_security_title ?? null, item.underlying_shares ?? null, item.footnotes_json ?? null,
      );
      written += Number(result.changes);
    }
    return written;
  }

  /** Ingestion dividendes : flux déclaré puis historique public Yahoo ; déduplication et fusion idempotentes. */
  async fetchDividends() {
    const sourcesDown = [];
    const sourcesIncomplete = [];
    const all = [];
    for (const srcName of ['dividends_feed', 'dividends_yahoo']) {
      const adapter = this.adapters[srcName];
      if (typeof adapter !== 'function' || (this.enableLiveFetch && this.configuredSources?.[srcName] === false)) continue;
      try {
        const rows = await this.breakers[srcName].execute(adapter);
        if (Array.isArray(rows)) {
          all.push(...rows);
          if (rows.failed_tickers?.length) sourcesIncomplete.push({ source: srcName, failed_tickers: rows.failed_tickers });
        }
      } catch (err) {
        sourcesDown.push(srcName);
        this.logger.warn(`Dividend feed unavailable (${srcName})`, {
          job: 'ingest_dividends',
          errorClass: 'transient',
          context: { source: srcName, error: 'Dividends unavailable (sensitive details redacted).' },
        });
      }
    }
    if (this.enableLiveFetch && typeof this.adapters.dividends_twelve_data === 'function' && this.configuredSources?.quotes_twelve_data !== false && this.configuredSources?.dividends_twelve_data !== false && all.length === 0) {
      await visitFollowed(this.db, 'dividends_twelve_data', { limit: 10 }, async (ticker) => {
        try {
          const rows = await this.breakers.dividends_twelve_data.execute(() => this.adapters.dividends_twelve_data(ticker));
          if (Array.isArray(rows)) all.push(...rows);
          return true;
        } catch { return false; } // Quota ou plan atteint : arrêt propre.
      });
    }
    const byId = new Map();
    for (const item of all) {
      if (item?.id) byId.set(item.id, item);
    }
    return { items: [...byId.values()], degraded: sourcesDown.length > 0 || sourcesIncomplete.length > 0, sourcesDown, sourcesIncomplete };
  }

  /** Ingestion résultats : flux déclaré/FMP, puis SEC EDGAR XBRL (tickers US), puis Finnhub/Alpha Vantage. */
  async fetchEarnings() {
    const sourcesDown = [];
    const all = [];
    for (const srcName of ['earnings_feed']) {
      const adapter = this.adapters[srcName];
      if (typeof adapter !== 'function' || (this.enableLiveFetch && this.configuredSources?.[srcName] === false)) continue;
      try {
        const rows = await this.breakers[srcName].execute(adapter);
        if (Array.isArray(rows)) all.push(...rows);
      } catch (err) {
        sourcesDown.push(srcName);
        this.logger.warn(`Earnings feed unavailable (${srcName})`, {
          job: 'ingest_earnings',
          errorClass: 'transient',
          context: { source: srcName, error: 'Earnings results unavailable (sensitive details redacted).' },
        });
      }
    }
    if (this.enableLiveFetch) {
      if (typeof this.adapters.sec_companyfacts === 'function' && this.configuredSources?.sec_companyfacts !== false) {
        await visitFollowed(this.db, 'sec_companyfacts', { limit: 12, keep: isUsListing }, async (ticker) => {
          try {
            const rows = await this.breakers.sec_companyfacts.execute(() => this.adapters.sec_companyfacts(ticker));
            if (Array.isArray(rows)) all.push(...rows);
          } catch { /* continuer sur les autres tickers */ }
        });
      }
      if (all.length === 0) {
        for (const [srcName, gate] of [['earnings_finnhub', 'quotes_finnhub'], ['earnings_alpha_vantage', 'quotes_alpha_vantage']]) {
          if (typeof this.adapters[srcName] !== 'function' || this.configuredSources?.[gate] === false || this.configuredSources?.[srcName] === false) continue;
          await visitFollowed(this.db, srcName, { limit: 12 }, async (ticker) => {
            try {
              const rows = await this.breakers[srcName].execute(() => this.adapters[srcName](ticker));
              if (Array.isArray(rows)) all.push(...rows);
              return true;
            } catch { return false; } // Quota ou clé absente
          });
          if (all.length) break;
        }
      }
    }
    const byId = new Map();
    for (const item of all) {
      if (item?.id) byId.set(item.id, item);
    }
    return { items: [...byId.values()], degraded: sourcesDown.length > 0 && all.length === 0, sourcesDown };
  }

  /**
   * Information réglementée AMF (Info-financière). Pas d'équivalent local : hors mode live,
   * rien n'est produit (jamais de publication fictive). Persistance idempotente par identifiant DILA.
   */
  async fetchRegulatory() {
    const name = 'regulatory_amf';
    if (this.enableLiveFetch && this.configuredSources?.[name] === false) {
      return { items: [], written: 0, disabled: true, degraded: false, sourcesDown: [] };
    }
    const adapter = this.adapters[name];
    if (typeof adapter !== 'function') {
      return { items: [], written: 0, local_only: !this.enableLiveFetch, degraded: this.enableLiveFetch, sourcesDown: this.enableLiveFetch ? [name] : [] };
    }
    try {
      const result = await this.breakers[name].execute(adapter);
      const items = Array.isArray(result?.records) ? result.records : [];
      const written = persistRegulatoryPublications(this.db, items);
      return { items, written, total: result?.total ?? items.length, truncated: Boolean(result?.truncated), skipped: result?.skipped || null, degraded: Boolean(result?.truncated), sourcesDown: [] };
    } catch {
      this.logger.warn('AMF regulated information unavailable', {
        job: 'ingest_regulatory', errorClass: 'transient',
        context: { source: name, error: 'Info-financière unavailable (sensitive details redacted).' },
      });
      return { items: [], written: 0, degraded: true, sourcesDown: [name] };
    }
  }

  /**
   * Exécution générique d'une source « collecte + persistance » : désactivée → aucune requête ;
   * absente hors live → rien (jamais de donnée fictive) ; échec → dégradé sans écriture.
   */
  async #runSource(name, job, persist) {
    if (this.enableLiveFetch && this.configuredSources?.[name] === false) return { written: 0, disabled: true, degraded: false, sourcesDown: [] };
    if (typeof this.adapters[name] !== 'function') {
      return { written: 0, local_only: !this.enableLiveFetch, degraded: this.enableLiveFetch, sourcesDown: this.enableLiveFetch ? [name] : [] };
    }
    try {
      const result = await this.breakers[name].execute(this.adapters[name]);
      return { ...persist(result), sourcesDown: [] };
    } catch {
      this.logger.warn(`Source unavailable (${name})`, { job, errorClass: 'transient', context: { source: name, error: 'Source unavailable (sensitive details redacted).' } });
      return { written: 0, degraded: true, sourcesDown: [name] };
    }
  }

  /** A long series that its source no longer updates counts among the failed ones: its last value stays, with its date. */
  #withStaleSeries({ items, failed }) {
    const all = [...failed, ...staleSeries(items).map(({ series, period }) => `${series} (no value since ${period})`)];
    return { failed: all, degraded: all.length > 0 };
  }

  /** Séries macro officielles (BCE, Eurostat, OCDE) → macro_observations (hors score). */
  fetchMacroSeries() {
    return this.#runSource('macro_series', 'ingest_macro_series', (r) => ({
      written: persistMacroObservations(this.db, r.items), fetched: r.items.length, ...this.#withStaleSeries(r),
    }));
  }

  /** Référentiel LEI / FIGI : ne remplit que les identifiants manquants, jamais d'écrasement. */
  fetchReferenceIdentifiers() {
    return this.#runSource('reference_identifiers', 'ingest_reference', (r) => {
      const now = new Date().toISOString();
      const stmt = this.db.prepare(`UPDATE companies SET lei = COALESCE(lei, ?), figi = COALESCE(figi, ?), composite_figi = COALESCE(composite_figi, ?),
        identifiers_checked_at = ? WHERE ticker = ?`);
      let written = 0;
      for (const u of r.updates || []) {
        stmt.run(u.lei ?? null, u.figi ?? null, u.composite_figi ?? null, now, u.ticker);
        if (u.lei || u.figi) written += 1;
      }
      return { written, failed: r.failed || [], degraded: (r.failed || []).length > 0 };
    });
  }

  /**
   * Historique journalier réel des titres suivis : 10 ans au premier passage (moins de 200 séances
   * en base), 1 mois ensuite. Sur une place au calendrier connu, seules les clôtures attestées comptent :
   * un historique relevé avant que sa place soit prise en charge est relu une fois en entier, sinon le modèle
   * n'utiliserait que le dernier mois, seul attesté. Échec isolé par titre ; clôtures attestées seulement après la séance.
   */
  async fetchQuoteHistory({ tickers = null } = {}) {
    const name = 'quotes_history';
    if (this.enableLiveFetch && this.configuredSources?.[name] === false) return { written: 0, attested: 0, disabled: true, degraded: false, failed: [], sourcesDown: [] };
    if (typeof this.adapters[name] !== 'function') {
      return { written: 0, attested: 0, local_only: !this.enableLiveFetch, degraded: this.enableLiveFetch, failed: [], sourcesDown: this.enableLiveFetch ? [name] : [] };
    }
    // Tout l'univers (liste de suivi d'abord), par paquets de 4 requêtes parallèles.
    const list = tickers || this.db.prepare('SELECT ticker FROM companies ORDER BY watchlist DESC, ticker').all().map((r) => r.ticker);
    const count = this.db.prepare("SELECT COUNT(*) AS n, COUNT(close_verified_at) AS verified FROM quotes_daily WHERE ticker = ? AND source NOT LIKE 'seed:%'");
    let written = 0;
    let attested = 0;
    const failed = [];
    const providers = {};
    const one = async (ticker) => {
      const stored = count.get(ticker);
      const today = marketDate(new Date(), marketSchedule(ticker)?.timezone || 'Europe/Paris');
      let reason = (marketSchedule(ticker) ? stored.verified : stored.n) < 200 ? 'first_history' : hasMissingSessions(this.db, ticker, today) ? 'missing_sessions' : null;
      const leftOut = (closes, what) => closes.length && this.logger.warn(`Close far outside the prices of its own session (${ticker}): ${what}`, { job: 'ingest_quote_history', errorClass: 'transient', context: { ticker, closes: closes.map(({ date, close, low, high }) => ({ date, close, low, high })) } });
      leftOut(dropContradictedCloses(this.db, ticker), 'taken out of the history');
      const read = async (range) => {
        const answer = await this.adapters[name](ticker, { range }); const first = answer.bars.map((bar) => bar.date).sort()[0];
        const before = first ? this.db.prepare("SELECT close FROM quotes_daily WHERE ticker = ? AND date < ? AND close > 0 AND source NOT LIKE 'seed:%' ORDER BY date DESC LIMIT 1").get(ticker, first)?.close ?? null : null;
        const { kept, refused } = sortOutImpossible(answer.bars, before); leftOut(refused, 'not recorded'); return { ...answer, bars: kept, refused };
      };
      let history = await read(reason ? '10y' : '1mo');
      const restatement = measureRestatement(this.db, ticker, history.bars);
      if (restatement && !reason) {
        // Nothing is written if this second request fails: the difference is still there tomorrow, and seen again.
        reason = 'restated';
        history = await read('10y');
      }
      const result = restatement ? persistRestatedHistory(this.db, ticker, history, restatement) : reason ? persistWholeHistory(this.db, ticker, history) : persistQuoteHistory(this.db, history.bars);
      if (restatement) this.logger.warn(`Past prices changed by the provider (${ticker})`, { job: 'ingest_quote_history', errorClass: 'transient', context: { ticker, splits: result.splits } });
      written += result.written;
      attested += result.attested;
      providers[ticker] = { provider: history.provider, bars: history.bars.length, range: reason ? '10y' : '1mo', ...(reason ? { reason } : {}), ...(result.splits?.length ? { splits: result.splits } : {}) };
    };
    for (let i = 0; i < list.length; i += 4) {
      const batch = list.slice(i, i + 4);
      const results = await Promise.allSettled(batch.map((t) => one(t)));
      results.forEach((res, k) => {
        if (res.status === 'fulfilled') return;
        failed.push(batch[k]);
        this.logger.warn(`Price history unavailable (${batch[k]})`, { job: 'ingest_quote_history', errorClass: 'transient', context: { source: name, ticker: batch[k] } });
      });
    }
    // A provider that answers for some stocks and not for others asks to slow down: once more, one stock at a time, after a pause. Otherwise these stocks would
    // have no history until the next evening. Three failures in a row: it does not want to answer.
    if (failed.length && failed.length < list.length) {
      const again = failed.splice(0, HISTORY_RETRIES);
      let inARow = 0;
      for (const ticker of again) {
        if (inARow < 3) await new Promise((resolve) => { setTimeout(resolve, this.historyRetryMs); });
        const done = inARow < 3 && await one(ticker).then(() => true, () => false);
        inARow = done ? 0 : inARow + 1;
        if (!done) failed.push(ticker);
      }
    }
    // Disjoncteur : succès si au moins un titre a abouti, échec si tous ont échoué.
    if (list.length && failed.length === list.length) this.breakers[name].recordFailure(new Error('History unavailable for all stocks'));
    else if (list.length) this.breakers[name].recordSuccess();
    if (written) this.cache.clear?.();
    return { written, attested, providers, failed, degraded: failed.length > 0, sourcesDown: failed.length === list.length && list.length ? [name] : [] };
  }

  /**
   * Univers élargi : ajoute les émetteurs validés (watchlist = 0, secteur « Non classé » : aucun
   * classement sectoriel gratuit et fiable n'est disponible). Jamais de modification des sociétés existantes.
   */
  fetchUniverse() {
    return this.#runSource('universe_paris', 'ingest_universe', (r) => {
      const now = new Date().toISOString();
      const ins = this.db.prepare(`INSERT OR IGNORE INTO companies (id, ticker, name, sector, country, currency, isin, lei, watchlist, aliases_json, source, schema_version, created, updated)
        VALUES (?, ?, ?, 'Non classé', ?, ?, ?, ?, 0, '[]', ?, 1, ?, ?)`);
      let written = 0;
      for (const c of r.companies || []) {
        if (!/^[A-Z0-9][A-Z0-9.-]{0,29}$/.test(c.ticker)) continue;
        const lei = typeof c.lei === 'string' && /^[A-Z0-9]{20}$/.test(c.lei) ? c.lei : null;
        written += ins.run(`co_${c.ticker.replaceAll('.', '_')}`, c.ticker, String(c.name || c.ticker).slice(0, 200), (c.country || 'FR').slice(0, 3), c.currency || 'EUR',
          c.isin || null, lei, c.source || 'live:amf-universe+yahoo', now, now).changes;
      }
      const rejectedByReason = {};
      for (const x of r.rejected || []) rejectedByReason[x.reason] = (rejectedByReason[x.reason] || 0) + 1;
      return { written, fetched: (r.companies || []).length, rejected: rejectedByReason, skipped_existing: r.skipped_existing ?? 0, degraded: false };
    });
  }

  /**
   * Annual accounts (ESEF) → table `earnings`, one row per stock and year, dated by the publication. The official French archive first, then filings.xbrl.org for the companies
   * that do not file in France: it is not asked about the others.
   */
  async fetchFundamentals() {
    const persist = (r) => { const written = this.persistEarnings(r.rows); r.afterStored?.(); return written; };
    const read = (name) => this.#runSource(name, 'ingest_fundamentals', (r) => ({
      written: persist(r), fetched: r.rows.length, skipped: r.skipped, downloads: r.downloads, postponed: r.postponed ?? 0, failed: r.failed, degraded: r.failed.length > 0,
    }));
    const parts = [await read('fundamentals_dila'), await read('fundamentals_esef')].filter((part) => !part.disabled); if (!parts.length) return { written: 0, disabled: true, degraded: false, sourcesDown: [] };
    const sum = (field) => parts.reduce((total, part) => total + (part[field] ?? 0), 0);
    return { written: sum('written'), fetched: sum('fetched'), skipped: sum('skipped'), downloads: sum('downloads'), postponed: sum('postponed'), failed: parts.flatMap((part) => part.failed ?? []), degraded: parts.some((part) => part.degraded), local_only: parts.every((part) => part.local_only), sourcesDown: parts.flatMap((part) => part.sourcesDown) };
  }

  /** Actualités GDELT (tonalité lexicale du titre, comme les flux RSS). */
  fetchGdelt() {
    return this.#runSource('news_gdelt', 'ingest_news_gdelt', (r) => ({
      written: this.persistNews(r.items), fetched: r.items.length, postponed: r.postponed ?? 0, failed: r.failed_tickers, degraded: r.failed_tickers.length > 0,
    }));
  }

  async fetchInsider() {
    const sourcesDown = [];
    const all = [];
    const observations = [];
    const sourcesIncomplete = [];
    for (const srcName of ['insider_edgar']) {
      const adapter = this.adapters[srcName];
      if (typeof adapter !== 'function' || (this.enableLiveFetch && this.configuredSources?.[srcName] === false)) continue;
      try {
        const rows = await this.breakers[srcName].execute(adapter);
        if (Array.isArray(rows)) {
          all.push(...rows);
          observations.push(...(rows.observations || []));
          if (rows.failed_tickers?.length) sourcesIncomplete.push({ source: srcName, failed_tickers: rows.failed_tickers, ...(rows.budget_exhausted ? { reason: 'budget_exhausted' } : {}) });
        }
      } catch (err) {
        if (err.code === 'SEC_JOURNAL_FAILED') throw err;
        if (err.code !== 'SEC_ABORTED' && Array.isArray(err.observations)) observations.push(...err.observations);
        sourcesDown.push(srcName);
        this.logger.warn(`Insider transactions unavailable (${srcName})`, {
          job: 'ingest_insider',
          errorClass: 'transient',
          context: { source: srcName, error: 'Insider data unavailable (sensitive details redacted).' },
        });
      }
    }
    return { items: all, observations, degraded: sourcesDown.length > 0 || sourcesIncomplete.length > 0, sourcesDown, sourcesIncomplete };
  }

  async fetchPolitical() {
    if (this.enableLiveFetch && this.configuredSources?.political_hatvp === false) {
      return { items: [], disabled: true, degraded: false, sourcesDown: [] };
    }
    const startedAt = Date.now();
    try {
      const result = await this.breakers.political_hatvp.execute(this.adapters.political_hatvp);
      recordProviderCall(this.db, 'hatvp', { ok: true, status: 200, latencyMs: Math.max(0, Date.now() - startedAt) });
      return { ...result, degraded: false, sourcesDown: [] };
    } catch (err) {
      recordProviderCall(this.db, 'hatvp', { ok: false, latencyMs: Math.max(0, Date.now() - startedAt), errorCode: err?.code || 'FETCH_ERROR' });
      this.logger.warn('HATVP catalogue unavailable', { job: 'ingest_political', errorClass: 'transient' });
      return { items: [], degraded: true, sourcesDown: ['political_hatvp'] };
    }
  }

  persistPolitical(items, options) { return persistPolitical(this.db, items, options); }

  /**
   * Restaure le dernier succès RÉEL de chaque source depuis `job_runs` (7 derniers jours) : une source
   * listée dans `sources_down` du run n'est pas restaurée. Les compteurs d'échec repartent de zéro.
   */
  restoreSourceState({ maxAgeDays = 7, now = new Date() } = {}) {
    const since = new Date(now.getTime() - maxAgeDays * 86_400_000).toISOString();
    const lastRun = this.db.prepare(`SELECT ended_at, details_json FROM job_runs WHERE job = ? AND status IN ('ok', 'degraded')
      AND ended_at IS NOT NULL AND ended_at >= ? ORDER BY ended_at DESC LIMIT 1`);
    let restored = 0;
    for (const [job, sources] of Object.entries(JOB_SOURCES)) {
      const run = lastRun.get(job, since);
      if (!run) continue;
      let details = {};
      try { details = JSON.parse(run.details_json || '{}'); } catch { details = {}; }
      const down = new Set([...(details.sources_down || []), ...(details.disabled ? sources : []), ...(details.local_only ? sources : [])]);
      for (const name of sources) {
        const breaker = this.breakers[name];
        if (!breaker || down.has(name) || breaker.lastSuccessAt) continue;
        if (typeof this.adapters[name] !== 'function') continue;
        breaker.lastSuccessAt = run.ended_at;
        restored += 1;
      }
    }
    return restored;
  }

  /** Result of a macro source. A series that no longer moves is reported like a source that is down: its last value stays, with its date. */
  #macroResult(source, items, sourcesDown, rest) {
    const stale = staleSeries(items).map(({ series, period }) => `${source}:${series} (no value since ${period})`);
    if (stale.length) this.logger.warn('Macro series no longer updated by its source', { job: 'ingest_macro', errorClass: 'permanent', context: { series: stale } });
    const down = [...sourcesDown, ...stale];
    return { items, ...rest, degraded: Boolean(rest.degraded) || down.length > 0, sourcesDown: down };
  }

  /** Collecte des séries officielles BCE Data Portal (SDMX REST CSV) et persistance dans macro_signals. */
  async fetchEcbMacro() {
    if (this.enableLiveFetch && this.configuredSources?.macro_ecb === false) {
      return { items: [], written: 0, disabled: true, degraded: false, sourcesDown: [] };
    }
    if (typeof this.adapters.macro_ecb !== 'function') {
      return { items: [], written: 0, degraded: false, sourcesDown: [] };
    }
    try {
      const result = await this.breakers.macro_ecb.execute(() => this.adapters.macro_ecb());
      const items = Array.isArray(result) ? result : (Array.isArray(result?.items) ? result.items : []);
      const written = this.persistMacro(items);
      const failed = Array.isArray(result?.failed_series) ? result.failed_series : (Array.isArray(result?.failed) ? result.failed : []);
      return this.#macroResult('macro_ecb', items, failed.map((f) => `macro_ecb:${typeof f === 'string' ? f : f.series}`), { written });
    } catch {
      this.logger.warn('ECB Data Portal unavailable', { job: 'ingest_macro', errorClass: 'transient' });
      return { items: [], written: 0, degraded: true, sourcesDown: ['macro_ecb'] };
    }
  }

  /** Collecte officielle US Treasury Daily Par Yield Curve (sans clé) et persistance dans macro_signals. */
  async fetchUsTreasuryMacro() {
    if (this.enableLiveFetch && this.configuredSources?.macro_us_treasury === false) {
      return { items: [], written: 0, disabled: true, degraded: false, sourcesDown: [] };
    }
    if (typeof this.adapters.macro_us_treasury !== 'function') {
      return { items: [], written: 0, degraded: false, sourcesDown: [] };
    }
    try {
      const result = await this.breakers.macro_us_treasury.execute(() => this.adapters.macro_us_treasury());
      const items = Array.isArray(result) ? result : [];
      return this.#macroResult('macro_us_treasury', items, [], { written: this.persistMacro(items) });
    } catch {
      this.logger.warn('US Treasury CSV unavailable', { job: 'ingest_macro', errorClass: 'transient' });
      return { items: [], written: 0, degraded: true, sourcesDown: ['macro_us_treasury'] };
    }
  }

  /** Collecte officielle FRED CSV public (VIX, HY/IG OAS, T10Y2Y, Fed Funds, emploi, CPI — sans clé). */
  async fetchFredMacro() {
    if (this.enableLiveFetch && this.configuredSources?.macro_fred === false) {
      return { items: [], written: 0, disabled: true, degraded: false, sourcesDown: [] };
    }
    if (typeof this.adapters.macro_fred !== 'function') {
      return { items: [], written: 0, degraded: false, sourcesDown: [] };
    }
    try {
      const result = await this.breakers.macro_fred.execute(() => this.adapters.macro_fred());
      const items = Array.isArray(result) ? result : [];
      const written = this.persistMacro(items);
      const failed = Array.isArray(result?.failed_series) ? result.failed_series : [];
      return this.#macroResult('macro_fred', items, failed.map((s) => `macro_fred:${s}`), { written });
    } catch {
      this.logger.warn('FRED CSV unavailable', { job: 'ingest_macro', errorClass: 'transient' });
      return { items: [], written: 0, degraded: true, sourcesDown: ['macro_fred'] };
    }
  }

  /** Collecte officielle Eurostat JSON-stat 2.0 (chômage et IPCH de la zone euro — sans clé). */
  async fetchEurostatMacro() {
    if (this.enableLiveFetch && this.configuredSources?.macro_eurostat === false) {
      return { items: [], written: 0, disabled: true, degraded: false, sourcesDown: [] };
    }
    if (typeof this.adapters.macro_eurostat !== 'function') {
      return { items: [], written: 0, degraded: false, sourcesDown: [] };
    }
    try {
      const result = await this.breakers.macro_eurostat.execute(() => this.adapters.macro_eurostat());
      const items = Array.isArray(result) ? result : [];
      const written = this.persistMacro(items);
      const failed = Array.isArray(result?.failed_series) ? result.failed_series : [];
      return this.#macroResult('macro_eurostat', items, failed.map((s) => `macro_eurostat:${s}`), { written });
    } catch {
      this.logger.warn('Eurostat API unavailable', { job: 'ingest_macro', errorClass: 'transient' });
      return { items: [], written: 0, degraded: true, sourcesDown: ['macro_eurostat'] };
    }
  }

  /** Collecte du catalogue AMF BDIF (MAR art. 19) et persistance dans regulatory_filings. */
  async fetchAmfBdif() {
    if (this.enableLiveFetch && this.configuredSources?.amf_bdif === false) {
      return { items: [], written: 0, disabled: true, degraded: false, sourcesDown: [] };
    }
    if (typeof this.adapters.amf_bdif !== 'function') {
      return { items: [], written: 0, degraded: false, sourcesDown: [] };
    }
    try {
      const result = await this.breakers.amf_bdif.execute(() => this.adapters.amf_bdif());
      const items = Array.isArray(result?.items) ? result.items : [];
      const written = persistRegulatoryFilings(this.db, items);
      if (result?.complete === false) this.logger.warn('AMF BDIF: older declarations may be missing', { job: 'ingest_insider', context: { read: items.length } });
      matchStoredFilings(this.db, this.db.prepare('SELECT ticker, name, aliases_json FROM companies WHERE watchlist = 1').all());
      return { items, written, skipped: result?.skipped || 0, degraded: false, sourcesDown: [] };
    } catch {
      this.logger.warn('AMF BDIF unavailable', { job: 'ingest_insider', errorClass: 'transient' });
      return { items: [], written: 0, degraded: true, sourcesDown: ['amf_bdif'] };
    }
  }

  /** Collecte du catalogue public US House Clerk PTR (opt-in ENABLE_POLITICAL_FETCH). */
  async fetchHouseClerk() {
    if (this.enableLiveFetch && this.configuredSources?.political_house_clerk === false) {
      return { items: [], disabled: true, degraded: false, sourcesDown: [] };
    }
    if (typeof this.adapters.political_house_clerk !== 'function') {
      return { items: [], degraded: false, sourcesDown: [] };
    }
    const startedAt = Date.now();
    try {
      const result = await this.breakers.political_house_clerk.execute(() => this.adapters.political_house_clerk());
      recordProviderCall(this.db, 'house_clerk', { ok: true, status: 200, latencyMs: Math.max(0, Date.now() - startedAt) });
      return { ...result, degraded: false, sourcesDown: [] };
    } catch (err) {
      recordProviderCall(this.db, 'house_clerk', { ok: false, latencyMs: Math.max(0, Date.now() - startedAt), errorCode: err?.code || 'FETCH_ERROR' });
      this.logger.warn('House Clerk catalogue unavailable', { job: 'ingest_political', errorClass: 'transient' });
      return { items: [], degraded: true, sourcesDown: ['political_house_clerk'] };
    }
  }

  /** Collecte parallèle des 8 sources macro mondiales sans clé (World Bank, NY Fed, FMI, BIS, OCDE, CoinGecko). */
  async fetchGlobalMacro() {
    if (this.enableLiveFetch && this.configuredSources?.macro_global === false) {
      return { items: [], written: 0, disabled: true, degraded: false, sourcesDown: [] };
    }
    if (typeof this.adapters.macro_global !== 'function') {
      return { items: [], written: 0, degraded: false, sourcesDown: [] };
    }
    try {
      const result = await this.breakers.macro_global.execute(() => this.adapters.macro_global());
      return this.#macroResult('macro_global', Array.isArray(result?.items) ? result.items : [], Array.isArray(result?.sourcesDown) ? result.sourcesDown : [],
        { written: Number(result?.written || 0), degraded: result?.degraded });
    } catch {
      this.logger.warn('Global macro bundle unavailable', { job: 'ingest_macro', errorClass: 'transient' });
      return { items: [], written: 0, degraded: true, sourcesDown: ['macro_global'] };
    }
  }

  /** Collecte prix énergie spot officiels (EIA v2 : WTI & Brent — clé gratuite). */
  async fetchEnergyMacro() {
    if (this.enableLiveFetch && this.configuredSources?.macro_eia === false) {
      return { items: [], written: 0, disabled: true, degraded: false, sourcesDown: [] };
    }
    if (typeof this.adapters.macro_eia !== 'function') {
      return { items: [], written: 0, degraded: false, sourcesDown: [] };
    }
    try {
      const result = await this.breakers.macro_eia.execute(() => this.adapters.macro_eia());
      return {
        items: Array.isArray(result?.items) ? result.items : [],
        written: Number(result?.written || 0),
        degraded: Boolean(result?.degraded),
        sourcesDown: Array.isArray(result?.sourcesDown) ? result.sourcesDown : [],
      };
    } catch {
      this.logger.warn('EIA Open Data unavailable', { job: 'ingest_macro', errorClass: 'transient' });
      return { items: [], written: 0, degraded: true, sourcesDown: ['macro_eia'] };
    }
  }

  /** Exécute le consensus multi-sources en parallèle borné sur un lot de tickers. */
  async fetchConsensusBatch(tickers, { concurrency = 4 } = {}) {
    const list = Array.isArray(tickers) ? tickers : [];
    const poolRes = await runBoundedPool(list, async (ticker) => {
      const out = await this.fetchQuote(ticker, { mode: 'consensus', priority: 'priority' });
      return {
        ticker,
        ok: true,
        status: out.consensus?.status || 'single_source',
        close: out.data?.close ?? null,
        date: out.data?.date ?? null,
        confidence: out.consensus?.confidence ?? null,
        degraded: Boolean(out.degraded),
      };
    }, { concurrency });
    return {
      results: poolRes.results.map((r) => (r.ok ? r.value : { ticker: r.item, ok: false, error: r.error })),
      throughput: poolRes.stats,
    };
  }

  /** Réinitialise un disjoncteur précis ou l'ensemble des disjoncteurs (action admin auditée). */
  resetBreakers(name = null) {
    if (name) {
      if (!Object.hasOwn(this.breakers, name)) return null;
      this.breakers[name].reset();
      return [name];
    }
    const names = Object.keys(this.breakers);
    for (const k of names) this.breakers[k].reset();
    return names;
  }

  getSourcesHealth() {
    const out = {};
    for (const [name, br] of Object.entries(this.breakers)) {
      const st = br.status();
      // Les sources automatiques sont déclarées activées dès que l’ingestion live est ouverte ;
      // leur présence dans la configuration reste implicite pour les repli redondants.
      const configured = !this.enableLiveFetch || !this.configuredSources || this.configuredSources[name] !== false;
      let health;
      if (!configured) health = 'disabled';
      else if (st.state === 'OPEN') health = 'down';
      else if (st.consecutive_failures > 0) health = 'degraded';
      else if (this.enableLiveFetch && !st.last_success_at) health = 'never_run';
      else health = 'ok';
      out[name] = { ...st, status: health, last_error: st.last_error ? 'Source error: check the operations logs.' : null };
    }
    const entries = Object.entries(out);
    const sourcesDown = entries.filter(([, v]) => v.status === 'down' || v.status === 'degraded').map(([k]) => k);
    const sourcesUnverified = entries.filter(([k, v]) => v.status === 'never_run' && !STANDBY_SOURCES.has(k)).map(([k]) => k);
    const sourcesDisabled = entries.filter(([, v]) => v.status === 'disabled').map(([k]) => k);
    const configured = entries.filter(([, v]) => v.status !== 'disabled');
    const allDown = configured.length > 0 && configured.every(([, v]) => v.status === 'down');
    return {
      overall: allDown ? 'down' : (sourcesDown.length || sourcesUnverified.length ? 'degraded' : 'ok'),
      mode: this.enableLiveFetch ? 'live' : 'local',
      sourcesDown, sourcesUnverified, sourcesDisabled, sources: out,
    };
  }
}
