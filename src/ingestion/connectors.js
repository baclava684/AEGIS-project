import { CircuitBreaker } from './circuitBreaker.js';
import { StaleWhileRevalidateCache, CACHE_TTLS } from './cache.js';

export class IngestionService {
  constructor({ db, logger, enableLiveFetch = false, adapters = {} }) {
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

    this.adapters = {
      quotes_primary: adapters.quotes_primary || ((ticker) => this.#defaultLocalQuote(ticker, 'quotes_primary')),
      quotes_fallback: adapters.quotes_fallback || ((ticker) => this.#defaultLocalQuote(ticker, 'quotes_fallback')),
      news_rss_1: adapters.news_rss_1 || (() => this.#defaultLocalNews('rss_amf_officiel')),
      news_rss_2: adapters.news_rss_2 || (() => this.#defaultLocalNews('rss_eurostat_macro')),
      news_rss_3: adapters.news_rss_3 || (() => this.#defaultLocalNews('rss_presse_eco')),
      dividends_feed: adapters.dividends_feed || (() => this.#defaultLocalDividends()),
      earnings_feed: adapters.earnings_feed || (() => this.#defaultLocalEarnings()),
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
