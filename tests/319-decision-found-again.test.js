/** A decision found again after another one of the same day is the current one: the page kept the one in between, such as the restriction of a portfolio that is archived since. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decisionDetail, latestDecisions, persistIntelligence } from '../src/engine/intelligence/service.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

const REGIME = { as_of: '2026-12-24', engine_version: 'x', regime: 'bullish', volatility_state: 'normal', liquidity_state: 'normal', uncertainty: 0.3, metrics: {}, votes: {}, basket: [], index: [] };
const record = (state, hash, as_of = '2026-12-24') => ({ ticker: 'T.PA', as_of, engine_version: 'x', state, score: 0.1, confidence: 0.5, uncertainty: 0.5, net_edge_pct: 1, input_hash: hash });

test('The current decision is the last one found, and nothing is written twice', (t) => {
  const db = freshDb(); t.after(() => db.close()); db.exec('DELETE FROM companies'); addCompany(db, 'T.PA');
  const save = (minute, ...decisions) => persistIntelligence(db, { as_of: '2026-12-24', regime: REGIME, decisions }, { now: new Date(`2026-12-24T10:${minute}:00Z`) }).new_records; const current = () => [latestDecisions(db)[0].state, decisionDetail(db, 'T.PA').state]; const written = () => db.prepare('SELECT confirmed_at FROM decision_records ORDER BY rowid').all().map((row) => row.confirmed_at);
  assert.equal(save('00', record('elevated_uncertainty', 'a')), 1); assert.equal(save('05', record('elevated_uncertainty', 'a')), 0); assert.deepEqual(written(), [null], 'the same again: nothing to write');
  assert.equal(save('10', record('risk_restriction', 'b')), 1); assert.deepEqual(current(), ['risk_restriction', 'risk_restriction']);
  assert.equal(save('20', record('elevated_uncertainty', 'a')), 0, 'no new record'); assert.deepEqual(current(), ['elevated_uncertainty', 'elevated_uncertainty']); assert.deepEqual(written(), ['2026-12-24T10:20:00.000Z', null]);
  save('25', record('elevated_uncertainty', 'a')); assert.deepEqual(written(), ['2026-12-24T10:20:00.000Z', null], 'still the current one'); save('30', record('risk_restriction', 'b')); assert.deepEqual(current(), ['risk_restriction', 'risk_restriction']); assert.equal(decisionDetail(db, 'T.PA').history.length, 2);
  save('40', record('opportunity_rejected', 'c', '2026-12-23')); assert.deepEqual(current(), ['risk_restriction', 'risk_restriction'], 'a later day comes first, whenever it was computed');
});
