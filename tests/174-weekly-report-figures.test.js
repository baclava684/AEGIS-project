import test from 'node:test';
import assert from 'node:assert/strict';
import { generateWeeklyReport } from '../src/engine/weeklyReport.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

const NOW = new Date('2026-12-23T10:00:00Z');
function publication(db, ticker, { revenue, fcf, source }) {
  db.prepare(`INSERT INTO earnings (id, ticker, period, date_publication, revenue, fcf, ebit_margin_pct, source, created, updated)
    VALUES (?, ?, '2026-Q3', '2026-10-29', ?, ?, 10.6, ?, '2026-10-30T08:00:00Z', '2026-10-30T08:00:00Z')`).run(`e_${ticker}`, ticker, revenue, fcf, source);
}

test('Weekly report: amounts are readable, in the currency of the publication', async () => {
  const db = freshDb();
  // The seeded companies of the migrations, if any, would take the place of these three.
  db.exec('DELETE FROM companies');
  for (const ticker of ['A.PA', 'B.PA', 'C.PA']) addCompany(db, ticker);
  publication(db, 'A.PA', { revenue: 16_400_000_000, fcf: -214_050_000, source: 'live:esef:EUR:x' });
  publication(db, 'B.PA', { revenue: 2_140_000_000, fcf: null, source: 'live:sec:USD:x' });
  publication(db, 'C.PA', { revenue: 950_000, fcf: 0, source: 'import:file' });
  const { content_md: text } = await generateWeeklyReport(db, null, { now: NOW, sourcesHealth: { mode: 'local', sourcesDown: [] } }).then((r) => ({ content_md: r.content_md ?? r.markdown ?? JSON.stringify(r) }));
  assert.match(text, /revenue 16\.4 billion EUR, EBIT margin 10\.6 %, FCF -214\.1 million EUR/);
  assert.match(text, /revenue 2\.1 billion USD, EBIT margin 10\.6 %, FCF Missing data and/, 'listed in euros, published in dollars');
  assert.match(text, /revenue 950,000 \(currency not declared\), EBIT margin 10\.6 %, FCF 0 \(currency not declared\)/);
  // No forecast: the target is missing, and "Missing data EUR" is not an amount.
  assert.match(text, /\| A\.PA \| [^|]+ \| Missing data \| Missing data \| Missing data \| Missing data \| Missing data \|/);
  assert.doesNotMatch(text, /Missing data (?:EUR|USD)|\d{7,}/);
  db.close();
});
