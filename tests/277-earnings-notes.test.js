import test from 'node:test';
import assert from 'node:assert/strict';
import { NOTE_SECTIONS, readVaultSource } from '../src/vault/dbNotes.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

/** Official accounts hold no expectation, and often neither cash flow nor debt: their notes said "Revenue: 17800000000 (estimate: null)" and "FCF: null", and left out the earnings per share. */
function notes(t, rows, companies = [['AIR.PA', 'EUR']]) {
  const db = freshDb(); t.after(() => db.close());
  for (const [ticker, currency] of companies) addCompany(db, ticker, { currency });
  const add = db.prepare('INSERT INTO earnings (id, ticker, period, date_publication, revenue, revenue_est, eps, eps_est, guidance, fcf, net_debt, per, ebit_margin_pct, source, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  rows.forEach((o, i) => { const e = { ticker: 'AIR.PA', period: 'FY2025', date: '2026-03-01', source: 'live:esef:EUR:x', ...o }; add.run(`e${i}`, e.ticker, e.period, e.date, e.revenue ?? null, e.revenue_est ?? null, e.eps ?? null, e.eps_est ?? null, e.guidance ?? null, e.fcf ?? null, e.net_debt ?? null, e.per ?? null, e.margin ?? null, e.source, 'x', 'x'); });
  const source = readVaultSource(db, 'Europe/Paris');
  return Object.fromEntries(NOTE_SECTIONS.flatMap((section) => [...section(source)]).filter((note) => note.type === 'earnings').map((note) => [note.id, note.autoBody.split('\n').slice(3)]));
}

test('Accounts of an official source: readable amounts, one year of growth, and what is not given in one line', (t) => {
  const { e0, e1 } = notes(t, [{ revenue: 73_420_000_000, eps: 5.36, margin: 8.2 }, { period: 'FY2024', date: '2025-03-01', revenue: 69_230_000_000, eps: 5.3599999, margin: 7.713 }]);
  assert.deepEqual(e0, ['- Revenue: 73.42 billion EUR (+6.1% over one year)', '- Earnings per share: 5.36 EUR', '- EBIT margin: 8.2% (7.71% a year before)', '- Not given by this source: Free cash flow, Net debt, P/E, Guidance']);
  assert.deepEqual(e1, ['- Revenue: 69.23 billion EUR', '- Earnings per share: 5.36 EUR', '- EBIT margin: 7.71%', '- Not given by this source: Free cash flow, Net debt, P/E, Guidance']);
});

test('Everything known, a loss, a net cash position and a zero: nothing is said to be missing', (t) => {
  const { e0 } = notes(t, [{ period: '2026-Q3', date: '2026-10-30', revenue: 987_654_321, revenue_est: 1_000_000_000, eps: -0.42, eps_est: 0, margin: 0, fcf: 0, net_debt: -8_400_000_000, per: 24.8, guidance: 'Target confirmed', source: 'live:x' }]);
  assert.deepEqual(e0, ['- Revenue: 987.65 million EUR (expected: 1 billion EUR)', '- Earnings per share: -0.42 EUR (expected: 0 EUR)', '- EBIT margin: 0%', '- Free cash flow: 0 EUR', '- Net debt: -8.4 billion EUR', '- P/E: 24.8', '- Guidance: Target confirmed']);
});

test('The currency is that of the accounts, and only the same period a year before is compared', (t) => {
  const seen = notes(t, [
    { ticker: 'ASML.AS', revenue: 28_260_000_000, source: 'sec_edgar:companyfacts:USD' }, { ticker: 'ASML.AS', period: 'FY2024', date: '2025-02-14', revenue: 27_560_000_000, source: 'live:esef:EUR:y' },
    { period: 'FY2025', revenue: 90 }, { period: 'FY2023', date: '2024-03-01', revenue: 100 }, { ticker: 'AIR.PA', period: '2025-Q3', date: '2025-10-30', revenue: 0 },
  ], [['AIR.PA', 'EUR'], ['ASML.AS', 'EUR']]);
  assert.deepEqual([seen.e0[0], seen.e2[0], seen.e4[0]], ['- Revenue: 28.26 billion USD', '- Revenue: 90 EUR', '- Revenue: 0 EUR']);
  assert.deepEqual(Object.values(seen).flat().filter((line) => /null|undefined|NaN/.test(line)), []);
});
