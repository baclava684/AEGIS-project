import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { fetchText } from '../src/ingestion/live.js';
import {
  MACRO_SERIES, fetchMacroSeries, listMacroSeries, macroSeriesHistory, parseJsonStat, parseSdmxCsv, periodToDate, persistMacroObservations, seriesUrl,
} from '../src/ingestion/macroSeries.js';

// Réponses réelles relevées le 2026-12-16 (BCE €STR, Eurostat IPCH, OCDE indicateur avancé).
const fx = (name) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const ESTR = fx('ecb-estr-last3.csv');
const HICP_FR = fx('eurostat-hicp-fr.json');
const HICP_TWO_GEOS = fx('eurostat-hicp-ea-fr.json');
const CLI = fx('oecd-cli-fra-last3.csv');

test('Macro : parseurs sur réponses réelles (valeurs publiées, sans transformation)', () => {
  assert.deepEqual(parseSdmxCsv(ESTR), [{ period: '2026-12-11', value: 2.442 }, { period: '2026-12-14', value: 2.443 }, { period: '2026-12-15', value: 2.443 }]);
  assert.deepEqual(parseSdmxCsv(CLI).map((p) => p.period).sort(), ['2026-09', '2026-10', '2026-11']);
  assert.equal(parseSdmxCsv(CLI).find((p) => p.period === '2026-11').value, 100.8023);
  assert.deepEqual(parseJsonStat(HICP_FR), [{ period: '2026-09', value: 3.4 }, { period: '2026-10', value: 3.7 }, { period: '2026-11', value: 3.2 }]);
  assert.throws(() => parseJsonStat(HICP_TWO_GEOS), /geo not filtered/, 'deux zones mélangées : rejet plutôt qu’une série ambiguë');
  assert.throws(() => parseSdmxCsv('<html>'), /Unexpected/);
  assert.deepEqual(parseSdmxCsv('TIME_PERIOD,OBS_VALUE\n2026-01,\n2026-02,NaN\n2026-03,1.5'), [{ period: '2026-03', value: 1.5 }], 'valeur manquante jamais convertie en 0');
});

test('Macro : périodes, URL de rattrapage et de relecture', () => {
  assert.equal(periodToDate('2026-11'), '2026-11-01');
  assert.equal(periodToDate('2026-Q3'), '2026-07-01');
  assert.equal(periodToDate('2026-13'), null);
  const estr = MACRO_SERIES.find((s) => s.id === 'ecb_estr');
  assert.match(seriesUrl(estr, { since: '2000-01-01' }), /startPeriod=2000-01-01/);
  assert.match(seriesUrl(estr), /lastNObservations=15/);
  const hicp = new URL(seriesUrl(MACRO_SERIES.find((s) => s.id === 'eurostat_hicp_fr'), { since: '2000-01-01' }));
  assert.equal(hicp.searchParams.get('sinceTimePeriod'), '2000-01');
  assert.equal(hicp.searchParams.get('geo'), 'FR');
  assert.equal(new Set(MACRO_SERIES.map((s) => s.id)).size, MACRO_SERIES.length);
});

test('Macro : collecte isolée par série, rattrapage puis relecture, upsert idempotent', async () => {
  const db = openDatabase(':memory:'); migrateUp(db);
  try {
    const urls = [];
    const fetchImpl = async (url) => {
      urls.push(String(url));
      if (String(url).includes('EST/')) return new Response(ESTR, { status: 200 });
      if (String(url).includes('prc_hicp_minr') && String(url).includes('geo=FR')) return new Response(HICP_FR, { status: 200 });
      if (String(url).includes('DF_CLI')) return new Response(CLI, { status: 200 });
      return new Response('indisponible', { status: 503 });
    };
    const series = MACRO_SERIES.filter((s) => ['ecb_estr', 'eurostat_hicp_fr', 'oecd_cli_fr', 'ecb_dfr'].includes(s.id));
    const first = await fetchMacroSeries({ fetchText, fetchImpl, series, today: '2026-12-16', sleep: async () => {} });
    assert.deepEqual(first.failed, ['ecb_dfr']);
    assert.equal(persistMacroObservations(db, first.items), 9);
    assert.ok(urls.every((u) => /startPeriod|sinceTimePeriod/.test(u)), 'premier passage = historique complet');
    urls.length = 0;
    const has = (id) => db.prepare('SELECT 1 FROM macro_observations WHERE series_id = ?').get(id) !== undefined;
    const second = await fetchMacroSeries({ fetchText, fetchImpl, series, hasHistory: has, today: '2026-12-16', sleep: async () => {} });
    assert.ok(urls.filter((u) => !u.includes('DFR')).every((u) => /lastNObservations|lastTimePeriod/.test(u)), 'ensuite : relecture courte');
    persistMacroObservations(db, second.items);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM macro_observations').get().n, 9, 'aucun doublon');
    const catalogue = listMacroSeries(db);
    assert.equal(catalogue.length, MACRO_SERIES.length);
    assert.deepEqual(catalogue.find((s) => s.id === 'ecb_estr').latest.period, '2026-12-15');
    assert.equal(catalogue.find((s) => s.id === 'ecb_dfr').latest, null, 'série en échec : null, pas de valeur inventée');
    assert.deepEqual(macroSeriesHistory(db, 'eurostat_hicp_fr').map((r) => r.value), [3.4, 3.7, 3.2]);
    // Période future rejetée.
    const future = await fetchMacroSeries({ fetchText, fetchImpl, series: series.slice(0, 1), today: '2026-12-14', sleep: async () => {} });
    assert.ok(future.items.every((i) => i.period_date <= '2026-12-14'));
  } finally { closeDatabase(db); }
});

test('A grouped request that fails is not sent again for each of its series', async () => {
  const series = MACRO_SERIES.filter((s) => s.provider === 'oecd');
  assert.ok(series.length > 1);
  const flows = new Set(series.map((s) => s.flow)).size;
  let asked = 0;
  let waited = 0;
  const r = await fetchMacroSeries({ fetchText, series, today: '2026-12-16', fetchImpl: async () => { asked += 1; return new Response('slow down', { status: 429 }); }, sleep: async (ms) => { waited += ms; } });
  assert.deepEqual(r.failed, series.map((s) => s.id));
  assert.equal(asked, 3 * flows, 'three attempts per request, not per series');
  assert.ok(waited <= flows * 24_500, `${waited} ms`);
});
