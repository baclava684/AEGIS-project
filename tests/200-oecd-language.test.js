import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fetchText } from '../src/ingestion/live.js';
import { fetchGlobalMacroBundle } from '../src/ingestion/macroGlobal.js';
import { fetchMacroSeries, MACRO_SERIES } from '../src/ingestion/macroSeries.js';
import { freshDb } from './helpers/market-fixture.js';

/** Like the OECD on 2026-12-24: 500 for any language, which is what Node asks for when a request names none. A real server, because `fetch` adds this header by itself. */
async function oecd(run) {
  const languages = [];
  const server = http.createServer((req, res) => {
    languages.push(req.headers['accept-language']);
    const refused = req.headers['accept-language'] === '*';
    res.writeHead(refused ? 500 : 200, { 'content-type': 'text/csv' });
    res.end(refused ? 'Internal server error' : ['REF_AREA,TIME_PERIOD,OBS_VALUE', ...['FRA', 'DEU', 'USA', 'G7', 'G4E'].map((area) => `${area},2026-11,100.5`)].join('\n'));
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const fetchImpl = (url, options) => (String(url).startsWith('https://sdmx.oecd.org') ? fetch(String(url).replace('https://sdmx.oecd.org', base), options) : Promise.reject(new Error('not asked here')));
  try { await run({ fetchImpl, languages, base }); } finally { server.close(); }
}

test('The premise: Node asks for any language when a request names none', async () => {
  await oecd(async ({ base, languages }) => {
    assert.equal((await fetch(base)).status, 500);
    assert.deepEqual(languages, ['*']);
  });
});

test('OECD: the long series and the indicators of the Macro page name a language', async () => {
  await oecd(async ({ fetchImpl, languages }) => {
    const series = MACRO_SERIES.filter((s) => s.provider === 'oecd');
    const long = await fetchMacroSeries({ fetchText, fetchImpl, series, today: '2026-12-24', sleep: async () => {} });
    assert.deepEqual([long.failed, long.items.length], [[], series.length]);
    const page = await fetchGlobalMacroBundle({ db: freshDb(), config: {}, fetchImpl, timeoutMs: 5_000 });
    assert.ok(!page.sourcesDown.some((name) => name.startsWith('oecd')), page.sourcesDown.join());
    assert.ok(page.items.some((item) => item.id.startsWith('oecd_cli_')));
    assert.ok(languages.length >= 2 && !languages.includes('*'), languages.join());
  });
});
