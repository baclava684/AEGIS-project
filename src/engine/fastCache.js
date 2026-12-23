// Turbo in-memory LRU cache — sprint module.
// Intentionally tiny and dependency-free: hot-path memoisation for
// forecast inputs, indicator windows and quote lookups. Bounded size,
// optional TTL, hit/miss counters so every speedup stays measurable.
export function createFastCache({ maxEntries = 4096, ttlMs = 0, now = Date.now } = {}) {
  const store = new Map();
  let hits = 0;
  let misses = 0;
  let evictions = 0;

  function pruneExpired(at) {
    if (!ttlMs) return;
    for (const [key, entry] of store) {
      if (entry.expiresAt !== null && entry.expiresAt <= at) store.delete(key);
    }
  }

  return {
    get(key) {
      const entry = store.get(key);
      if (!entry) { misses += 1; return undefined; }
      if (entry.expiresAt !== null && entry.expiresAt <= now()) {
        store.delete(key); misses += 1; return undefined;
      }
      // Refresh recency: delete + set moves the entry to the MRU end.
      store.delete(key);
      store.set(key, entry);
      hits += 1;
      return entry.value;
    },
    set(key, value) {
      if (store.has(key)) store.delete(key);
      else if (store.size >= maxEntries) {
        const oldest = store.keys().next().value;
        if (oldest !== undefined) { store.delete(oldest); evictions += 1; }
      }
      store.set(key, { value, expiresAt: ttlMs ? now() + ttlMs : null });
      return value;
    },
    has(key) { return this.get(key) !== undefined; },
    delete(key) { return store.delete(key); },
    clear() { store.clear(); },
    prune() { pruneExpired(now()); },
    memoize(key, factory) {
      const cached = this.get(key);
      if (cached !== undefined) return cached;
      return this.set(key, factory());
    },
    stats() {
      return { size: store.size, maxEntries, hits, misses, evictions,
        hitRate: hits + misses ? hits / (hits + misses) : 0 };
    },
  };
}

export function cacheKey(...parts) {
  return parts.map((p) => (p === null || p === undefined ? '' : String(p))).join(':');
}
