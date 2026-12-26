import test from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_LOAD_JOBS } from '../src/db/realWorkspace.js';
import { buildDataDiagnostics } from '../src/ingestion/dataDiagnostics.js';
import { OPERATIONS } from '../src/operations/catalogue.js';
import { OperationRunner } from '../src/operations/runner.js';
import { addBar, addCompany, freshDb, sessions } from './helpers/market-fixture.js';

/** On ten years of 527 real stocks, 25 were accused of wrong prices for a close a few tenths of a per cent outside its session (closing auction), and 209 of a split for a day of 35 %. */
test('A close beside its session is normal, a far one is not; a big day is a split only in the ratio of one', (t) => {
  const db = freshDb(); t.after(() => db.close()); const days = sessions(300, '2026-12-22'); const NOW = new Date('2026-12-23T08:00:00Z');
  const look = (change) => { db.exec('DELETE FROM quotes_daily; DELETE FROM companies'); addCompany(db, 'A.PA'); days.forEach((day, i) => addBar(db, 'A.PA', day, { open: 100, high: 101, low: 99, close: 100, ...change(i) })); const [stock] = buildDataDiagnostics(db, { now: NOW }).tickers; return [stock.ohlc_violations, stock.suspected_splits.map((s) => s.scale_hint)]; };
  const once = (bar) => (i) => (i === 100 ? bar : {}); const after = (factor) => (i) => (i < 100 ? {} : { open: 100 * factor, high: 101 * factor, low: 99 * factor, close: 100 * factor });
  assert.deepEqual(look(once({ close: 101.2 })), [0, []]); assert.deepEqual(look(once({ close: 98.8 })), [0, []]); assert.deepEqual(look(once({ close: 120 })), [1, []]); assert.deepEqual(look(once({ high: 98, low: 99, close: 98.5 })), [1, []]);
  assert.deepEqual(look(after(0.62)), [0, []], 'a warning on results'); assert.deepEqual(look(after(0.5)), [0, ['1/2']]); assert.deepEqual(look(after(10)), [0, ['10x']]); assert.deepEqual(look(after(0.9)), [0, []]);
});

test('A collection where nothing succeeded has failed, and says which ones; one success is enough for the others to be a detail', async (t) => {
  const db = freshDb(); t.after(() => db.close()); db.exec('DELETE FROM quotes_daily; DELETE FROM companies');
  const collect = async (statusOf) => {
    const scheduler = { handlers: Object.fromEntries(INITIAL_LOAD_JOBS.map((name) => [name, () => {}])), runJob: async (name) => ({ status: statusOf(name), error: 'network' }) }; const runner = new OperationRunner({ db, config: { enableLiveFetch: true }, scheduler, security: { audit() {} } });
    const { run } = runner.start(OPERATIONS.find((operation) => operation.id === 'collect'), {}, { actor: 'x' }); await runner.drain(); return runner.get(run.id);
  };
  const offline = await collect(() => 'failed'); assert.equal(offline.status, 'failed'); assert.match(offline.error, /^Every collection failed/); assert.equal(offline.result.metrics.failed, offline.result.metrics.jobs); assert.equal(offline.result.messages.length, offline.result.metrics.jobs);
  const partly = await collect((name) => (name === INITIAL_LOAD_JOBS[0] ? 'ok' : 'failed')); assert.equal(partly.status, 'succeeded'); assert.equal(partly.error, null); assert.equal(partly.result.metrics.failed, partly.result.metrics.jobs - 1); assert.equal((await collect(() => 'ok')).status, 'succeeded');
});
