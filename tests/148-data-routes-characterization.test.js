import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { compareWithRecord } from './helpers/characterization.js';

/** Files, sizes and settings of SQLite depend on the machine: only the type of each value is compared. */
const shape = (value) => (Array.isArray(value) ? value.map(shape) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shape(v)])) : typeof value);

/** Removes what changes from one run to the next: identifiers drawn at random, and the order of observations made at the same instant. */
function normalize(url, answer) {
  if (answer?.database) answer.database = shape(answer.database);
  if (answer?.observations) {
    for (const row of answer.observations) delete row.id;
    if (url.includes('limit=')) answer.observations = answer.observations.length; else answer.observations.sort((a, b) => (`${a.ticker} ${a.provider_id}` < `${b.ticker} ${b.provider_id}` ? -1 : 1));
  }
  // One word, French or English, for a source that does not answer: its translation is a separate change.
  for (const row of Array.isArray(answer?.results) ? answer.results : []) if (row.error === 'indisponible') row.error = 'unavailable';
}

test('Data routes: same status, headers, body and audit trail as recorded, for every valid and refused request', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-15T18:45:00Z') });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-data-routes-'));
  const quote = (source, close) => async (ticker) => { if (ticker === 'MC.PA') throw new Error('source down'); return { ticker, date: '2026-12-15', open: 100, high: 102, low: 99, close, volume: 1000, currency: 'EUR', source }; };
  const ctx = await createAppContext({ startScheduler: false, skipBootstrapSync: true, silentLogs: true, adapters: { quotes_primary: quote('check1', 101), quotes_fallback: quote('check2', 101.1) },
    configOverrides: { appEnv: 'test', dbPath: path.join(tmp, 'app.db'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backup'), enableLiveFetch: false, enableLlm: false, enablePoliticalFetch: false } });
  ctx.bootstrapStatus = 'ready'; const server = createHttpServer(ctx); await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(async () => { server.closeAllConnections(); await new Promise((resolve) => { server.close(resolve); }); ctx.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`; const SCOPES = { reader: ['read:data'], writer: ['read:data', 'write:analyses'], admin: ['admin:jobs'] };
  // The clock is stopped: a new key for each request keeps the limit per minute out of the way.
  const key = (role) => ctx.security.createApiKey({ name: role, scopes: SCOPES[role] }).key;

  const cases = [];
  const call = async (method, url, { as = null, body } = {}) => {
    const res = await fetch(base + url, { method, headers: { ...(as ? { Authorization: `Bearer ${key(as)}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const text = await res.text(); const json = /json/.test(res.headers.get('content-type') || ''); const answer = json && text ? JSON.parse(text) : text; normalize(url, answer);
    const headers = Object.fromEntries(['content-type', 'content-disposition', 'cache-control', 'retry-after'].map((name) => [name, res.headers.get(name)]));
    cases.push({ name: `${method} ${url}${as ? ` as ${as}` : ''}${body === undefined ? '' : ` ${typeof body === 'string' ? body : JSON.stringify(body)}`}`.slice(0, 150), summary: `${res.status} ${json && text ? answer.error || Object.keys(answer).join(' ').slice(0, 70) : `${text.split('\n').length} lines`}`, output: { status: res.status, headers, answer } });
  };
  const GET = ['/api/v1/macro', '/api/v1/macro/features', '/api/v1/data/providers/health', '/api/v1/data/quality']; for (const url of GET) { await call('GET', url); await call('GET', `${url}?x=1`); }
  for (const query of ['', '?period=7d', '?period=today', '?period=never', '?period=', '?x=1', '?period=today&period=today']) await call('GET', `/api/v1/ai/usage${query}`);
  await call('POST', '/api/v1/data/consensus/run', { body: {} }); await call('POST', '/api/v1/data/consensus/run', { as: 'reader', body: {} });
  for (const body of [{ ticker: ' air.pa ' }, { ticker: 'MC.PA' }, { ticker: 'AIR PA' }, { ticker: 5 }, { ticker: 'ZZZ.PA' }, '{']) await call('POST', '/api/v1/data/consensus/run', { as: 'writer', body });
  for (const query of ['', '?ticker=air.pa', '?ticker=AIR%20PA', '?limit=1', '?limit=0', '?limit=999']) await call('GET', `/api/v1/data/consensus${query}`);
  for (const query of ['', '?ticker=air.pa', '?provider=CHECK1', '?ticker=%3Cb%3E', '?provider=a%20b', '?limit=2']) await call('GET', `/api/v1/data/observations${query}`);
  await call('POST', '/api/v1/data/consensus/batch', { body: {} });
  for (const body of [{}, { tickers: ['air.pa', 'AIR.PA', 'MC.PA'], concurrency: 2 }, { concurrency: 9 }, { concurrency: 'a' }, { tickers: ['A B'] }, { tickers: Array.from({ length: 51 }, (_, i) => `T${i}`) }, { tickers: [] }]) await call('POST', '/api/v1/data/consensus/batch', { as: 'writer', body });
  await call('POST', '/api/v1/data/cache/prune', { as: 'writer', body: {} });
  for (const body of [{}, { max_age_days: 1, max_entries: 10, obs_max_age_days: 1 }, { max_age_days: 366 }, { max_entries: 9 }, { obs_max_age_days: 0 }]) await call('POST', '/api/v1/data/cache/prune', { as: 'admin', body });
  for (const query of ['', '?ticker=air.pa', '?ticker=A%20B', '?ticker=NONE']) await call('GET', `/api/v1/data/diagnostics${query}`);
  await call('GET', '/api/v1/data/capacity');
  const { key: busy } = ctx.security.createApiKey({ name: 'busy', scopes: SCOPES.admin }); const reset = () => fetch(`${base}/api/v1/data/breakers/reset`, { method: 'POST', headers: { Authorization: `Bearer ${busy}`, 'Content-Type': 'application/json' }, body: '{}' }).then((res) => res.status);
  const statuses = []; for (let i = 0; i < 12; i += 1) statuses.push(await reset()); cases.push({ name: 'limit per minute', summary: statuses.join(' '), output: statuses });
  await call('POST', '/api/v1/data/breakers/reset', { as: 'writer', body: {} });
  for (const body of [{}, { name: 'quotes_primary' }, { name: 'unknown' }, { name: 'A B' }]) await call('POST', '/api/v1/data/breakers/reset', { as: 'admin', body });
  for (const dataset of ['', 'quotes', 'dividends', 'earnings', 'MACRO', 'news', 'secrets']) for (const query of ['', '&format=json', '&format=excel&ticker=air.pa']) await call('GET', `/api/v1/data/export?${dataset ? `dataset=${dataset}` : ''}${query}`);
  for (const query of ['format=xml', 'ticker=A%20B', 'format=json&ticker=NONE']) await call('GET', `/api/v1/data/export?${query}`);
  for (const [method, url] of [['POST', '/api/v1/macro'], ['GET', '/api/v1/data/consensus/run'], ['DELETE', '/api/v1/data/export'], ['GET', '/api/v1/data'], ['GET', '/api/v1/data/export/'], ['GET', '/api/v1/data/constructor'], ['HEAD', '/api/v1/data/quality']]) await call(method, url);

  const trail = ctx.db.prepare('SELECT action, resource, details_json FROM audit_log ORDER BY rowid').all().filter((row) => /^(quote|data)_/.test(row.action)); cases.push({ name: 'audit trail', summary: `${trail.length} entries`, output: trail });
  compareWithRecord('data-routes', cases);
});
