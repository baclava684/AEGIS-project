import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildGdeltQuery, parseGdeltArticles, fetchGdeltNews, parseSeenDate } from '../src/ingestion/gdelt.js';

// FIXTURE : « forme documentée, non capturée en réel » (GDELT DOC 2.0, mode=artlist).
// L'hôte limite à 1 requête / 5 s et réinitialise les connexions depuis le bac à sable ;
// les titres/URL ci-dessous sont des exemples, pas des articles réels.
const PAYLOAD = JSON.parse(fs.readFileSync(new URL('./fixtures/gdelt-artlist-documented.json', import.meta.url), 'utf8'));
const NOW = new Date('2026-12-16T12:00:00Z');

test('GDELT : requête avec guillemets, alias en OR et langues', () => {
  assert.equal(
    buildGdeltQuery({ ticker: 'MC.PA', name: 'LVMH Moet Hennessy', aliases: ['LVMH', 'Louis Vuitton'] }),
    '("LVMH Moet Hennessy" OR LVMH OR "Louis Vuitton") (sourcelang:french OR sourcelang:english)',
  );
  assert.equal(buildGdeltQuery({ name: 'Airbus' }), 'Airbus (sourcelang:french OR sourcelang:english)');
  assert.equal(buildGdeltQuery({}), null);
});

test('GDELT : seendate -> date, invalide/future -> null', () => {
  assert.equal(parseSeenDate('20261216T101500Z', NOW), '2026-12-16');
  assert.equal(parseSeenDate('20261399T101500Z', NOW), null);
  assert.equal(parseSeenDate('20271216T101500Z', NOW), null);
});

test('GDELT : articles -> lignes news, dédoublonnées, sans résumé inventé', () => {
  const items = parseGdeltArticles(PAYLOAD, { ticker: 'MC.PA', now: NOW });
  assert.equal(items.length, 2);
  const [a] = items;
  assert.match(a.id, /^news_[0-9a-f]{16}$/);
  assert.equal(a.date, '2026-12-16');
  assert.equal(a.source, 'live:gdelt:lesechos.fr');
  assert.equal(a.summary, a.title);
  assert.equal(a.sentiment, 0);
  assert.equal(a.impact, 'faible');
  assert.equal(a.regulation, 0);
  assert.deepEqual(a.tickers, ['MC.PA']);
  assert.equal(parseGdeltArticles(PAYLOAD, { ticker: 'MC.PA', now: NOW })[0].id, a.id);
  assert.deepEqual(parseGdeltArticles({}, { ticker: 'X' }), []);
});

test('GDELT : fetch séquentiel espacé, échec isolé, URL partagée fusionne les tickers', async () => {
  const sleeps = [];
  const urls = [];
  const fetchText = async (url) => {
    urls.push(url);
    if (urls.length === 2) throw new Error('reset');
    return JSON.stringify(PAYLOAD);
  };
  const companies = [
    { ticker: 'MC.PA', name: 'LVMH', aliases: [] },
    { ticker: 'KER.PA', name: 'Kering', aliases: [] },
    { ticker: 'RMS.PA', name: 'Hermes International', aliases: [] },
  ];
  const r = await fetchGdeltNews({ companies, fetchText, sleep: async (ms) => sleeps.push(ms), now: NOW });
  assert.deepEqual(sleeps, [5500, 5500]);
  assert.deepEqual(r.failed_tickers, ['KER.PA']);
  assert.equal(r.items.length, 2);
  assert.deepEqual(r.items[0].tickers.sort(), ['MC.PA', 'RMS.PA']);
  assert.match(urls[0], /mode=artlist.*format=json.*sort=datedesc.*timespan=3d/);
});
