import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChartSeries } from '../src/engine/chartSeries.js';
import { addBar, addCompany, freshDb, sessions } from './helpers/market-fixture.js';

test('Chart: a stock without any price is not in demonstration, and its first real price is real', () => {
  const db = freshDb();
  addCompany(db, 'NEW.PA');
  const today = sessions(1, new Date(Date.now() - 86_400_000).toISOString().slice(0, 10))[0];
  const seen = () => { const { mode, sessions: count, meta } = buildChartSeries(db, 'NEW.PA'); return [mode, count, meta.source]; };
  assert.deepEqual(seen(), ['empty', 0, null]);
  assert.ok(buildChartSeries(db, 'NEW.PA').meta.warnings.every((text) => !/demo/i.test(text)));
  addBar(db, 'NEW.PA', today, { close: 10, source: 'seed:demo' });
  assert.deepEqual(seen(), ['demo', 1, 'demo quotes']);
  db.exec('DELETE FROM quotes_daily');
  addBar(db, 'NEW.PA', today, { close: 10 });
  assert.deepEqual(seen(), ['eligible', 1, 'local eligible quotes']);
});
