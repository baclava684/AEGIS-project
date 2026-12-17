import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildDiscoveryUrl, parseAmfIssuers, discoverParisIssuers, parseYahooValidation, validateYahooSymbol, buildUniverse } from '../src/ingestion/universe.js';

const AMF = fs.readFileSync(new URL('./fixtures/amf-universe-groupby.json', import.meta.url), 'utf8');
const YAHOO = fs.readFileSync(new URL('./fixtures/yahoo-chart-abca-5d.json', import.meta.url), 'utf8');
const yahooWith = (patch) => { const o = JSON.parse(YAHOO); Object.assign(o.chart.result[0].meta, patch); return JSON.stringify(o); };

test('URL de découverte : group_by, ticker/ISIN non nuls, fenêtre en jours', () => {
  const u = new URL(buildDiscoveryUrl({ days: 400, now: new Date('2026-12-17T00:00:00Z') }));
  assert.match(u.searchParams.get('group_by'), /iso_cd_isi/);
  assert.match(u.searchParams.get('where'), /date'2025-11-12'/);
  assert.match(u.searchParams.get('where'), /is not null/);
});

test('Fixture ODS réelle : lignes fictives (99999999 / ISIN 99…) écartées, champs normalisés', () => {
  const rows = parseAmfIssuers(AMF);
  assert.ok(rows.length >= 4);
  assert.ok(!rows.some((r) => /^9+$/.test(r.ticker_local) || r.isin.startsWith('99')));
  const abca = rows.find((r) => r.ticker_local === 'ABCA');
  assert.equal(abca.isin, 'FR0004040608');
  assert.equal(abca.market_code, '99');
  assert.ok(typeof abca.last_seen === 'string');
});

test('discoverParisIssuers : utilise fetchText injecté', async () => {
  let seen;
  const rows = await discoverParisIssuers({ fetchText: async (url) => { seen = url; return AMF; } });
  assert.match(seen, /flux-amf-new-prod/);
  assert.ok(rows.length >= 4);
});

test('Yahoo : accepte EUR + EQUITY avec clôture finie', () => {
  const v = parseYahooValidation(YAHOO, 'ABCA');
  assert.equal(v.ok, true);
  assert.equal(v.symbol, 'ABCA.PA');
  assert.equal(v.exchange, 'Paris');
  assert.equal(v.long_name, 'ABC arbitrage SA');
  assert.match(v.last_close_date, /^\d{4}-\d{2}-\d{2}$/);
});

test('Yahoo : rejets devise non EUR, type non EQUITY, résultat vide, clôtures nulles', async () => {
  assert.equal(parseYahooValidation(yahooWith({ currency: 'USD' }), 'X').reason, 'devise_USD');
  assert.equal(parseYahooValidation(yahooWith({ instrumentType: 'ETF' }), 'X').reason, 'type_ETF');
  assert.equal(parseYahooValidation('{"chart":{"result":null,"error":{"code":"Not Found"}}}', 'X').reason, 'yahoo_aucun_resultat');
  const o = JSON.parse(YAHOO); o.chart.result[0].indicators.quote[0].close = [null, null];
  assert.equal(parseYahooValidation(JSON.stringify(o), 'X').reason, 'aucune_cotation_recente');
  const r = await validateYahooSymbol({ ticker: 'ZZZ', fetchText: async () => { throw new Error('HTTP 404 de la source'); } });
  assert.deepEqual(r, { ok: false, reason: 'yahoo_introuvable' });
  const r2 = await validateYahooSymbol({ ticker: 'ZZZ', fetchText: async () => { throw new Error('Connexion ou réponse de la source indisponible.'); } });
  assert.equal(r2.reason, 'reseau');
});

const issuers = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'].map((t, i) => ({ ticker_local: t, isin: `FR000000000${i}`, lei: null, name: `Société ${t}`, country: 'FR', market_code: '99', last_seen: null }));
const ok = (t) => ({ ok: true, symbol: `${t}.PA`, currency: 'EUR', instrument_type: 'EQUITY', exchange: 'Paris', long_name: t, last_close_date: '2026-12-16' });

test('buildUniverse : dédoublonnage vs existants (ticker et ISIN), secteur null, source', async () => {
  const res = await buildUniverse({
    discover: async () => issuers, validate: async ({ ticker }) => ok(ticker),
    existingTickers: new Set(['AAA.PA']), existingIsins: new Set(['FR0000000001']),
  });
  assert.equal(res.skipped_existing, 2);
  assert.deepEqual(res.companies.map((c) => c.ticker), ['CCC.PA', 'DDD.PA', 'EEE.PA']);
  assert.equal(res.companies[0].sector, null);
  assert.equal(res.companies[0].source, 'live:amf-universe+yahoo');
  assert.equal(res.companies[0].currency, 'EUR');
});

test('buildUniverse : plafond max respecté', async () => {
  const res = await buildUniverse({ discover: async () => issuers, validate: async ({ ticker }) => ok(ticker), max: 2, concurrency: 4 });
  assert.equal(res.companies.length, 2);
});

test('buildUniverse : un échec isolé (exception ou rejet) n’arrête pas les autres', async () => {
  const res = await buildUniverse({
    discover: async () => issuers,
    validate: async ({ ticker }) => {
      if (ticker === 'BBB') throw new Error('boom');
      if (ticker === 'CCC') return { ok: false, reason: 'devise_USD' };
      return ok(ticker);
    },
  });
  assert.equal(res.companies.length, 3);
  assert.deepEqual(res.rejected.map((r) => r.reason).sort(), ['devise_USD', 'erreur_validation']);
});
