import { CircuitBreaker } from './circuitBreaker.js';
import { StaleWhileRevalidateCache, CACHE_TTLS } from './cache.js';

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

export class IngestionService {
  /**
   * @param {object} opts
   * @param {boolean} [opts.enableLiveFetch] active les adaptateurs réseau (sinon base locale déterministe)
   * @param {object} [opts.liveAdapters]    adaptateurs réseau construits par `createLiveAdapters()`
   * @param {object} [opts.adapters]        surcharges explicites (tests, fournisseurs spécifiques)
   */
  constructor({ db, logger, enableLiveFetch = false, adapters = {}, liveAdapters = null }) {
    this.db = db;
    this.logger = logger;
    this.enableLiveFetch = enableLiveFetch;
    this.cache = new StaleWhileRevalidateCache();

    // Au moins 2 sources pour les cours (primaire + repli), 3 pour les news (RSS indépendants)
    this.breakers = {
      quotes_primary: new CircuitBreaker('quotes_primary'),
      quotes_fallback: new CircuitBreaker('quotes_fallback'),
      news_rss_1: new CircuitBreaker('news_rss_1'),
      news_rss_2: new CircuitBreaker('news_rss_2'),
      news_rss_3: new CircuitBreaker('news_rss_3'),
      dividends_feed: new CircuitBreaker('dividends_feed'),
      earnings_feed: new CircuitBreaker('earnings_feed'),
    };

    const localAdapters = {
      quotes_primary: (ticker) => this.#defaultLocalQuote(ticker, 'quotes_primary'),
      quotes_fallback: (ticker) => this.#defaultLocalQuote(ticker, 'quotes_fallback'),
      news_rss_1: () => this.#defaultLocalNews('rss_amf_officiel'),
      news_rss_2: () => this.#defaultLocalNews('rss_eurostat_macro'),
      news_rss_3: () => this.#defaultLocalNews('rss_presse_eco'),
      dividends_feed: () => this.#defaultLocalDividends(),
      earnings_feed: () => this.#defaultLocalEarnings(),
    };

    this.adapters = {
      ...localAdapters,
      ...(enableLiveFetch && liveAdapters ? liveAdapters : {}),
      ...adapters,
    };
  }

  async #defaultLocalQuote(ticker, sourceName) {
    const row = this.db.prepare('SELECT close, date, volume FROM quotes_daily WHERE ticker = ? ORDER BY date DESC LIMIT 1').get(ticker);
    if (!row) throw new Error(`Aucun cours connu pour ${ticker}`);
    // En mode offline déterministe, on renvoie la dernière clôture fiable horodatée sans inventer de bruit
    return {
      ticker,
      date: row.date,
      close: row.close,
      open: row.close,
      high: row.close,
      low: row.close,
      volume: row.volume,
      source: this.enableLiveFetch ? `${sourceName}:live-fallback` : `${sourceName}:local-db`,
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
    return this.db.prepare('SELECT * FROM earnings ORDER BY date_publication DESC').all();
  }

  async fetchQuote(ticker, { forceRefresh = false } = {}) {
    const cacheKey = `quote:${ticker}`;
    const cached = this.cache.get(cacheKey);
    if (cached.hit && !cached.stale && !forceRefresh) {
      return { data: cached.value, degraded: false, sourcesDown: [], fromCache: true };
    }

    const sourcesDown = [];
    for (const srcName of ['quotes_primary', 'quotes_fallback']) {
      try {
        const quote = await this.breakers[srcName].execute(() => this.adapters[srcName](ticker));
        this.cache.set(cacheKey, quote, CACHE_TTLS.quotes);
        const now = new Date().toISOString();
        this.db.prepare(`
          INSERT INTO quotes_daily (id, ticker, date, open, high, low, close, volume, adj_close, source, schema_version, created, updated)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
          ON CONFLICT(ticker, date) DO UPDATE SET close=excluded.close, volume=excluded.volume, source=excluded.source, updated=excluded.updated
        `).run(
          `q_${ticker}_${quote.date}`, ticker, quote.date,
          quote.open ?? quote.close, quote.high ?? quote.close, quote.low ?? quote.close,
          quote.close, quote.volume ?? null, quote.close, quote.source, now, now
        );
        return { data: quote, degraded: sourcesDown.length > 0, sourcesDown, fromCache: false };
      } catch (err) {
        sourcesDown.push(srcName);
        this.logger.warn(`Source cours en échec (${srcName}) pour ${ticker}`, {
          job: 'ingest_quotes',
          errorClass: 'transient',
          context: { ticker, source: srcName, error: err.message },
        });
      }
    }

    // Toutes les sources cours sont indisponibles → cache conservé + mode dégradé explicite
    if (cached.hit) {
      return {
        data: cached.value,
        degraded: true,
        sourcesDown,
        fromCache: true,
        staleSince: cached.updatedAt,
      };
    }

    // Dernier repli : dernière clôture en base transactionnelle
    const dbFallback = this.db.prepare('SELECT * FROM quotes_daily WHERE ticker = ? ORDER BY date DESC LIMIT 1').get(ticker);
    if (dbFallback) {
      return {
        data: dbFallback,
        degraded: true,
        sourcesDown,
        fromCache: true,
        staleSince: dbFallback.updated,
      };
    }

    throw new Error(`Impossible de récupérer le cours de ${ticker} (sources HS : ${sourcesDown.join(', ')})`);
  }

  async fetchNews() {
    const collected = [];
    const sourcesDown = [];
    for (const srcName of ['news_rss_1', 'news_rss_2', 'news_rss_3']) {
      try {
        const items = await this.breakers[srcName].execute(() => this.adapters[srcName]());
        if (Array.isArray(items)) collected.push(...items);
      } catch (err) {
        sourcesDown.push(srcName);
        this.logger.warn(`Flux actualités indisponible (${srcName})`, {
          job: 'ingest_news',
          errorClass: 'transient',
          context: { source: srcName, error: err.message },
        });
      }
    }
    const dedup = new Map();
    for (const item of collected) {
      if (item && item.id) dedup.set(item.id, item);
    }
    return {
      items: [...dedup.values()],
      degraded: sourcesDown.length > 0,
      sourcesDown,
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
      const sentiment = Number(item?.sentiment);
      if (!item?.id || !item.title || !item.date || !Number.isFinite(sentiment)) {
        this.logger.warn('Actualité ignorée (champs obligatoires manquants)', { job: 'ingest_news', errorClass: 'permanent', context: { id: item?.id ?? null } });
        continue;
      }
      const impact = ['fort', 'moyen', 'faible'].includes(item.impact) ? item.impact : 'moyen';
      stmt.run(
        item.id, item.date, String(item.title).slice(0, 280), item.source || 'inconnu', item.url ?? null,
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
        ex_date=excluded.ex_date, pay_date=excluded.pay_date, status=excluded.status, source=excluded.source, updated=excluded.updated
    `);
    let written = 0;
    for (const item of items || []) {
      const amount = Number(item?.amount);
      if (!item?.ticker || !known.has(item.ticker) || !Number.isFinite(amount) || amount <= 0 || !Number.isFinite(Number(item.fiscal_year))) {
        this.logger.warn('Dividende ignoré (ticker inconnu ou montant/exercice invalide)', { job: 'ingest_dividends', errorClass: 'permanent', context: { ticker: item?.ticker ?? null } });
        continue;
      }
      stmt.run(
        item.id || `div_${item.ticker}_${item.fiscal_year}_${String(item.label || 'Annuel').toLowerCase().replace(/\s+/g, '_')}`,
        item.ticker, Number(item.fiscal_year), item.label || 'Annuel', amount,
        item.yield_pct ?? null, item.announce_date ?? null, item.ex_date ?? null, item.pay_date ?? null,
        item.currency || 'EUR', item.status || 'announced', item.source || 'ingestion', now, now,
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
      if (!item?.ticker || !known.has(item.ticker) || !item.period || !item.date_publication) {
        this.logger.warn('Résultat ignoré (ticker inconnu, période ou date manquante)', { job: 'ingest_earnings', errorClass: 'permanent', context: { ticker: item?.ticker ?? null } });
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

  getSourcesHealth() {
    const out = {};
    let downCount = 0;
    for (const [name, br] of Object.entries(this.breakers)) {
      const st = br.status();
      const health = st.state === 'OPEN' ? 'down' : st.consecutive_failures > 0 ? 'degraded' : 'ok';
      if (health !== 'ok') downCount += 1;
      out[name] = { status: health, ...st };
    }
    return {
      overall: downCount === 0 ? 'ok' : downCount === Object.keys(this.breakers).length ? 'down' : 'degraded',
      sourcesDown: Object.entries(out).filter(([, v]) => v.status !== 'ok').map(([k]) => k),
      sources: out,
    };
  }
}
