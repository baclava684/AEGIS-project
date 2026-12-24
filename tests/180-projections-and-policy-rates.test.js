import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMacroFeatures } from '../src/engine/macroFeatures.js';
import { buildMacroSnapshot } from '../src/engine/macroSnapshot.js';
import { bulkUpsertMacroSignals } from '../src/ingestion/batchPool.js';
import { fetchGlobalMacroBundle, parseImfDataMapperJson } from '../src/ingestion/macroGlobal.js';
import { freshDb } from './helpers/market-fixture.js';

const NOW = new Date('2026-12-23T12:00:00Z');
const answer = { values: { NGDP_RPCH: { USA: { 2024: 2.8, 2025: 2.1, 2026: 2.0, 2027: 1.9, 2031: 1.8 }, EURO: { 2025: 1.4, 2026: 1.1, 2031: 1.2 }, JPN: { 2028: 0.6 } } } };
const store = (db, rows) => assert.equal(bulkUpsertMacroSignals(db, rows).written, rows.length);
const row = (id, period, value, indicator) => ({ id: `${id}_${period}`, theme: 'Global Macro', indicator, value, unit: '%', period, direction: 1, severity: 0.3, source: 'live:test' });

test('IMF: a projection for a later year is not the latest figure', () => {
  const rows = parseImfDataMapperJson(answer, { indicatorCode: 'NGDP_RPCH', now: NOW });
  assert.deepEqual(rows.map((r) => [r.id, r.value]), [['imf_ngdp_rpch_usa_2026', 2], ['imf_ngdp_rpch_euro_2026', 1.1]]);
});

test('Projections stored by an earlier version stay in the database and are no longer shown', () => {
  const db = freshDb(); const year = new Date().getUTCFullYear();
  store(db, [row('imf_ngdp_rpch_usa', String(year + 5), 1.8, 'IMF real GDP (USA)'), row('imf_ngdp_rpch_usa', String(year), 2, 'IMF real GDP (USA)')]);
  assert.equal(buildMacroFeatures(db).features.gdp_growth_us_pct.value, 2);
  assert.deepEqual(buildMacroSnapshot(db).stress.map((r) => r.period), [String(year)]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM macro_signals WHERE id LIKE 'imf%'").get().n, 2);
  db.close();
});

test('The growth measured by the World Bank comes before the estimate of the IMF', () => {
  const db = freshDb(); const year = new Date().getUTCFullYear();
  store(db, [row('imf_ngdp_rpch_euro', String(year), 1.1, 'IMF real GDP growth, estimate of the year (EURO)')]);
  assert.equal(buildMacroFeatures(db).features.gdp_growth_ea_pct.value, 1.1);
  store(db, [row('wb_gdp_emu', String(year - 1), 1.4, 'Real GDP growth (EMU)')]);
  assert.equal(buildMacroFeatures(db).features.gdp_growth_ea_pct.value, 1.4);
  db.close();
});

test('BIS and IMF are asked for data that exists', async () => {
  const asked = [];
  await fetchGlobalMacroBundle({ include: ['bis_stats', 'imf_sdmx'], now: () => NOW, fetchImpl: async (url) => { asked.push(String(url)); return new Response('{}', { status: 200 }); } });
  // Names used by the BIS itself (bis-med-it/sdmx-blockchain, data/dataqueries.md) and by the list of codes of the World Economic Outlook.
  assert.ok(asked.some((u) => u.endsWith('/BIS/WS_CBPOL/1.0/M.US+XM+GB+JP+CH?lastNObservations=1&format=csv')), asked.join(' '));
  assert.ok(asked.some((u) => u.endsWith('/NGDP_RPCH/USA/FRA/DEU/EURO/CHN/JPN')), asked.join(' '));
});
