import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { buildMacroFeatures } from '../src/engine/macroFeatures.js';
import { IngestionService } from '../src/ingestion/connectors.js';
import { fetchEurostatMacroSeries } from '../src/ingestion/macroEurostat.js';
import { parseOecdCliCsv } from '../src/ingestion/macroGlobal.js';
import { staleSeries } from '../src/ingestion/staleSeries.js';
import { freshDb } from './helpers/market-fixture.js';

// Real answers, recorded on 2026-12-23. Sources: Eurostat and OECD, reuse authorised with attribution.
// An invented answer only confirms what its author believed: a test had an "EA20" line that the OECD never sent.
const recorded = (name) => fs.readFileSync(new URL(`./fixtures/live/${name}`, import.meta.url), 'utf8');
const NOW = new Date('2026-12-23T23:00:00Z');
const quiet = { info() {}, warn() {}, error() {} };

/** Answers like Eurostat: only the recorded queries give data, whatever the order of their parameters. */
const eurostat = async (address) => {
  const url = new URL(address); const query = Object.fromEntries(url.searchParams); const dataset = url.pathname.split('/').at(-1);
  const answers = [
    ['une_rt_m', 'eurostat-unemployment-ea21.json', { geo: 'EA21', s_adj: 'SA', age: 'TOTAL', unit: 'PC_ACT', sex: 'T' }],
    ['prc_hicp_minr', 'eurostat-hicp-rate-ea.json', { geo: 'EA', coicop18: 'TOTAL', unit: 'RCH_A' }],
    ['prc_hicp_minr', 'eurostat-hicp-index-ea.json', { geo: 'EA', coicop18: 'TOTAL', unit: 'I15' }],
  ];
  const found = answers.find(([name, , expected]) => name === dataset && isDeepStrictEqual(query, { format: 'JSON', lang: 'EN', sinceTimePeriod: '2025-06', ...expected }));
  if (found) return new Response(recorded(found[1]), { status: 200 });
  return new Response('{ "error": [{"status": 400,"id": 150,"label": "INVALID_QUERY_DIMENSION"}]}', { status: 400 });
};

test('Eurostat: our three queries are the ones that Eurostat answers today', async () => {
  const items = await fetchEurostatMacroSeries({ fetchImpl: eurostat, now: () => NOW, maxObs: 1 });
  assert.deepEqual(items.failed_series, []);
  assert.deepEqual(items.map((i) => [i.id, i.value]), [['eurostat_unrate_ea_2026-10', 6.6], ['eurostat_hicp_rate_ea_2026-11', 3.7], ['eurostat_hicp_index_ea_2026-11', 134.05]]);
  assert.deepEqual(staleSeries(items, { now: NOW }), []);
});

test('Eurostat: the price index continues the frozen data set without a step', async () => {
  const items = await fetchEurostatMacroSeries({ fetchImpl: eurostat, now: () => NOW, maxObs: 0 });
  // Last value of prc_hicp_midx, read on the same day.
  assert.equal(items.find((i) => i.id === 'eurostat_hicp_index_ea_2025-12').value, 129.56);
});

test('OECD: the leading indicator shown for Europe exists in the real answer', () => {
  const rows = parseOecdCliCsv(recorded('oecd-cli-latest.csv'));
  assert.equal(rows.length, 22);
  assert.equal(rows.some((r) => /^oecd_cli_(?:ea|eur)/.test(r.id)), false, 'no indicator for the euro area');
  const db = freshDb();
  new IngestionService({ db, logger: quiet, adapters: {} }).persistMacro(rows.map((r) => ({ impact_duration_days: 30, ...r })));
  const { features } = buildMacroFeatures(db);
  assert.equal(features.oecd_cli_g4e?.value, 100.791);
  db.close();
});

test('A series that its source no longer updates is named', () => {
  const at = (id, period) => ({ id: `${id}_${period}`, period });
  const items = [at('index', '2025-11'), at('index', '2025-12'), at('rate', '2026-11'), at('gdp', '2025'), at('old_gdp', '2023'), at('quarter', '2026-Q2'), at('old_quarter', '2025-Q3'), at('daily', '2026-12-22'), at('old_daily', '2026-05-01'), at('forecast', '2027'), { id: 'x', period: 'unknown' }];
  assert.deepEqual(staleSeries(items, { now: NOW }), [{ series: 'index', period: '2025-12' }, { series: 'old_gdp', period: '2023' }, { series: 'old_quarter', period: '2025-Q3' }, { series: 'old_daily', period: '2026-05-01' }]);
});

test('A frozen series makes the collection degraded, and its last value stays with its date', async () => {
  const db = freshDb(); const warnings = [];
  const row = (id, period, value) => ({ id: `${id}_${period}`, theme: 'T', indicator: id, value, unit: 'index', period, direction: 0, impact_duration_days: 30, severity: 0, sectors_json: '[]', source: 'live:test' });
  const recent = new Date(Date.now() - 40 * 86_400_000).toISOString().slice(0, 7);
  const service = new IngestionService({ db, logger: { ...quiet, warn: (message, data) => warnings.push([message, data.context.series]) }, adapters: { macro_eurostat: async () => [row('frozen', '2024-12', 129.56), row('alive', recent, 2)] } });
  const result = await service.fetchEurostatMacro();
  assert.deepEqual([result.degraded, result.written, result.sourcesDown], [true, 2, ['macro_eurostat:frozen (no value since 2024-12)']]);
  assert.deepEqual(warnings, [['Macro series no longer updated by its source', ['macro_eurostat:frozen (no value since 2024-12)']]]);
  assert.equal(db.prepare("SELECT value FROM macro_signals WHERE id = 'frozen_2024-12'").get().value, 129.56);
  db.close();
});
