export class CircuitBreaker {
  constructor(name, { failureThreshold = 5, openDurationMs = 10 * 60 * 1000 } = {}) {
    this.name = name;
    this.failureThreshold = failureThreshold;
    this.openDurationMs = openDurationMs;
    this.state = 'CLOSED'; // CLOSED | OPEN | HALF_OPEN
    this.consecutiveFailures = 0;
    this.openedAt = null;
    this.lastError = null;
    this.lastSuccessAt = null;
  }

  canRequest(now = Date.now()) {
    if (this.state === 'CLOSED') return true;
    if (this.state === 'OPEN') {
      if (now - this.openedAt >= this.openDurationMs) {
        this.state = 'HALF_OPEN';
        return true;
      }
      return false;
    }
    // HALF_OPEN allows 1 probe
    return true;
  }

  recordSuccess(now = Date.now()) {
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.openedAt = null;
    this.lastError = null;
    this.lastSuccessAt = new Date(now).toISOString();
  }

  recordFailure(err, now = Date.now()) {
    this.consecutiveFailures += 1;
    this.lastError = err instanceof Error ? err.message : String(err);
    if (this.state === 'HALF_OPEN' || this.consecutiveFailures >= this.failureThreshold) {
      this.state = 'OPEN';
      this.openedAt = now;
    }
  }

  async execute(fn, now = Date.now()) {
    if (!this.canRequest(now)) {
      const err = new Error(`Circuit breaker OPEN pour la source ${this.name}`);
      err.code = 'CIRCUIT_OPEN';
      throw err;
    }
    try {
      const result = await fn();
      this.recordSuccess(now);
      return result;
    } catch (err) {
      this.recordFailure(err, now);
      throw err;
    }
  }

  status() {
    return {
      name: this.name,
      state: this.state,
      consecutive_failures: this.consecutiveFailures,
      opened_at: this.openedAt ? new Date(this.openedAt).toISOString() : null,
      last_success_at: this.lastSuccessAt,
      last_error: this.lastError,
    };
  }
}
