import crypto from 'node:crypto';

export function newCorrelationId(prefix = 'cor') {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

export class Logger {
  constructor({ db = null, silent = false } = {}) {
    this.db = db;
    this.silent = silent;
  }

  setDb(db) {
    this.db = db;
  }

  emit(level, message, { job = 'app', correlationId = null, context = {}, errorClass = null } = {}) {
    const entry = {
      ts: new Date().toISOString(),
      level,
      job,
      correlation_id: correlationId || newCorrelationId(),
      message,
      context,
    };

    if (!this.silent) {
      const line = JSON.stringify(entry);
      if (level === 'error' || level === 'warn') {
        process.stderr.write(`${line}\n`);
      } else {
        process.stdout.write(`${line}\n`);
      }
    }

    if (this.db && (level === 'error' || level === 'warn')) {
      try {
        this.db.prepare(`
          INSERT INTO errors (id, ts, level, job, correlation_id, error_class, message, context_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          `err_${crypto.randomBytes(6).toString('hex')}`,
          entry.ts,
          level,
          job,
          entry.correlation_id,
          errorClass || (level === 'error' ? 'permanent' : 'transient'),
          message,
          JSON.stringify(context || {})
        );
      } catch {
        // DB may not be migrated yet; never crash logging
      }
    }

    return entry;
  }

  info(message, opts) { return this.emit('info', message, opts); }
  warn(message, opts) { return this.emit('warn', message, opts); }
  error(message, opts) { return this.emit('error', message, opts); }
}

export const logger = new Logger();
