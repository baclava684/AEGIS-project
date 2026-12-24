/**
 * Models seen on the local server, kept from one start to the next: what was used for an old text stays known after the model was replaced.
 * The measures come from the journal of calls (`llm_calls`), never from a published figure.
 */
export function recordModels(db, provider, models, now = new Date().toISOString()) {
  const upsert = db.prepare(`INSERT INTO ai_models (provider, name, digest, family, parameter_size, quantization, context_length, size_bytes, capabilities_json, remote, available, first_seen_at, last_seen_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    ON CONFLICT (provider, name, digest) DO UPDATE SET family = excluded.family, parameter_size = excluded.parameter_size, quantization = excluded.quantization,
      context_length = COALESCE(excluded.context_length, context_length), size_bytes = excluded.size_bytes, capabilities_json = COALESCE(excluded.capabilities_json, capabilities_json),
      remote = excluded.remote, available = 1, last_seen_at = excluded.last_seen_at`);
  db.prepare('UPDATE ai_models SET available = 0 WHERE provider = ?').run(provider);
  for (const m of models) {
    upsert.run(provider, m.name, m.digest ?? '', m.family, m.parameter_size, m.quantization, m.context_length, m.size_bytes, m.capabilities ? JSON.stringify(m.capabilities) : null, m.remote ? 1 : 0, now, now);
  }
}

export function listModels(db) {
  return db.prepare('SELECT * FROM ai_models ORDER BY available DESC, last_seen_at DESC, name LIMIT 100').all()
    .map(({ capabilities_json: caps, digest, remote, available, ...row }) => ({ ...row, digest: digest || null, remote: remote === 1, available: available === 1, capabilities: caps ? JSON.parse(caps) : null }));
}

const at = (sorted, share) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] : null);

/** Speed and failures of each local model over the last days. */
export function inferenceMetrics(db, { days = 7, now = Date.now() } = {}) {
  const rows = db.prepare("SELECT model, purpose, status, latency_ms, tokens_completion FROM llm_calls WHERE provider LIKE 'local\\_%' ESCAPE '\\' AND called_at >= ? ORDER BY called_at DESC LIMIT 5000")
    .all(new Date(now - days * 86_400_000).toISOString());
  return [...Map.groupBy(rows, (r) => `${r.model}\n${r.purpose}`).values()].map((calls) => {
    const ok = calls.filter((c) => c.status === 'ok' && c.latency_ms !== null);
    const latencies = ok.map((c) => c.latency_ms).sort((a, b) => a - b);
    const written = ok.filter((c) => c.tokens_completion > 0 && c.latency_ms > 0);
    const ms = written.reduce((sum, c) => sum + c.latency_ms, 0);
    return {
      model: calls[0].model, purpose: calls[0].purpose, calls: calls.length, errors: calls.filter((c) => c.status !== 'ok').length,
      latency_p50_ms: at(latencies, 0.5), latency_p95_ms: at(latencies, 0.95),
      tokens_per_second: ms ? Math.round((written.reduce((sum, c) => sum + c.tokens_completion, 0) / ms) * 10_000) / 10 : null,
    };
  });
}

/** The journal of the local calls is kept 90 days: background work writes some every day. */
export function pruneLocalCalls(db, { days = 90, now = Date.now() } = {}) {
  return db.prepare("DELETE FROM llm_calls WHERE provider LIKE 'local\\_%' ESCAPE '\\' AND called_at < ?").run(new Date(now - days * 86_400_000).toISOString()).changes;
}
