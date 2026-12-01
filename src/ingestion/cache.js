export const CACHE_TTLS = {
  quotes: 60 * 1000,            // 60 s
  fundamentals: 24 * 3600 * 1000, // 24 h
  macro: 6 * 3600 * 1000,       // 6 h
  news: 15 * 60 * 1000,         // 15 min
};

export class StaleWhileRevalidateCache {
  constructor() {
    this.store = new Map();
  }

  get(key, now = Date.now()) {
    const entry = this.store.get(key);
    if (!entry) return { hit: false, stale: false, value: null, updatedAt: null };
    const isStale = now > entry.expiresAt;
    return {
      hit: true,
      stale: isStale,
      value: entry.value,
      updatedAt: new Date(entry.updatedAt).toISOString(),
    };
  }

  set(key, value, ttlMs, now = Date.now()) {
    this.store.set(key, {
      value,
      updatedAt: now,
      expiresAt: now + ttlMs,
    });
  }

  clear() {
    this.store.clear();
  }
}
