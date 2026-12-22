import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  isValidIsin, isValidLei, parseGleifRecords, lookupLeiByIsin, parseOpenFigi, mapIsinsToFigi,
} from '../src/ingestion/identifiers.js';

// Réponses réelles GLEIF / OpenFIGI (LVMH, FR0000121014) relevées le 2026-12-16.
const GLEIF = JSON.parse(fs.readFileSync(new URL('./fixtures/gleif-lvmh.json', import.meta.url), 'utf8'));
const FIGI = JSON.parse(fs.readFileSync(new URL('./fixtures/openfigi-lvmh.json', import.meta.url), 'utf8'));

test('ISIN / LEI : formats et somme de contrôle', () => {
  assert.equal(isValidIsin('FR0000121014'), true);
  assert.equal(isValidIsin('FR0000121015'), false);
  assert.equal(isValidIsin('xx'), false);
  assert.equal(isValidLei('IOG4E947OATN0KJYSD45'), true);
  assert.equal(isValidLei('123'), false);
});

test('GLEIF : parse la réponse réelle LVMH', () => {
  assert.deepEqual(parseGleifRecords(GLEIF), [{
    lei: 'IOG4E947OATN0KJYSD45', legal_name: 'LVMH MOET HENNESSY LOUIS VUITTON', status: 'ACTIVE', jurisdiction: 'FR',
  }]);
  assert.deepEqual(parseGleifRecords({}), []);
});

test('GLEIF : lookupLeiByIsin utilise fetchText, refuse un ISIN invalide, null si inconnu', async () => {
  let called;
  const fetchText = async (url) => { called = url; return JSON.stringify(GLEIF); };
  const r = await lookupLeiByIsin({ isin: 'fr0000121014', fetchText });
  assert.equal(r.lei, 'IOG4E947OATN0KJYSD45');
  assert.match(called, /filter\[isin\]=FR0000121014/);
  await assert.rejects(() => lookupLeiByIsin({ isin: 'FR1', fetchText }), /[Ii]nvalid ISIN/);
  const none = await lookupLeiByIsin({ isin: 'FR0000121014', fetchText: async () => '{"data":[]}' });
  assert.equal(none.lei, null);
  assert.equal(none.legal_name, null);
});

test('OpenFIGI : parse la réponse réelle et renvoie null pour un job sans résultat', () => {
  const rows = parseOpenFigi(FIGI, [{ isin: 'FR0000121014', exchCode: 'FP' }]);
  assert.equal(rows[0].figi, 'BBG000BC7Q05');
  assert.equal(rows[0].composite_figi, 'BBG000BC7PK5');
  assert.equal(rows[0].ticker, 'MC');
  assert.equal(rows[0].security_type, 'Common Stock');
  const miss = parseOpenFigi([{ warning: 'No identifier found.' }], [{ isin: 'FR0000121014', exchCode: 'FP' }]);
  assert.equal(miss[0].figi, null);
});

test('OpenFIGI : lots de 10, pause sans clé, en-tête clé optionnel, échec de lot isolé', async () => {
  const mk = (n) => `FR00001210${String(n).padStart(2, '0')}`;
  const jobs = Array.from({ length: 23 }, () => ({ isin: 'FR0000121014', exchCode: 'FP' }));
  const bodies = [];
  const sleeps = [];
  const post = async (url, body, opts) => {
    bodies.push({ n: body.length, headers: opts.headers });
    if (bodies.length === 2) throw new Error('boom');
    return JSON.stringify(body.map(() => FIGI[0]));
  };
  const r = await mapIsinsToFigi({ jobs, post, sleep: async (ms) => sleeps.push(ms) });
  assert.deepEqual(bodies.map((b) => b.n), [10, 10, 3]);
  assert.deepEqual(sleeps, [2500, 2500]);
  assert.equal(r.items.length, 13);
  assert.equal(r.failed_isins.length, 10);
  assert.equal(bodies[0].headers['X-OPENFIGI-APIKEY'], undefined);

  const sleeps2 = [];
  const bodies2 = [];
  await mapIsinsToFigi({
    jobs: jobs.slice(0, 11), apiKey: 'k', sleep: async (ms) => sleeps2.push(ms),
    post: async (u, b, o) => { bodies2.push(o.headers); return JSON.stringify(b.map(() => FIGI[0])); },
  });
  assert.deepEqual(sleeps2, []);
  assert.equal(bodies2[0]['X-OPENFIGI-APIKEY'], 'k');
  void mk;
});

test('OpenFIGI : ISIN invalide listé en échec sans appel réseau ; POST assaini via fetchImpl', async () => {
  let calls = 0;
  const fetchImpl = async (url, init) => {
    calls += 1;
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    return { ok: true, text: async () => JSON.stringify(FIGI) };
  };
  const r = await mapIsinsToFigi({ jobs: [{ isin: 'BAD', exchCode: 'FP' }, { isin: 'FR0000121014', exchCode: 'FP' }], fetchImpl });
  assert.equal(calls, 1);
  assert.deepEqual(r.failed_isins, ['BAD']);
  assert.equal(r.items[0].figi, 'BBG000BC7Q05');
  const bad = await mapIsinsToFigi({
    jobs: [{ isin: 'FR0000121014' }],
    fetchImpl: async () => { throw new Error('secret https://x?key=abc'); },
  });
  assert.deepEqual(bad.failed_isins, ['FR0000121014']);
});
