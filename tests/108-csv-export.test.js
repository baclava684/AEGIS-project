import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CSV_PROFILES, cellText, csvCell, csvFilename, csvProfile, toCsv } from '../src/web/csvCore.js';
import * as engineCsv from '../src/engine/csv.js';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';

test('csvCell : RFC 4180, donnée manquante vide, types', () => {
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(undefined), '');
  assert.equal(csvCell(Number.NaN), '', 'NaN = donnée manquante, jamais 0');
  assert.equal(csvCell(Infinity), '');
  assert.equal(csvCell(0), '0');
  assert.equal(csvCell(-1.5), '-1.5');
  assert.equal(csvCell(-1.5, { separator: ';', decimal: ',' }), '-1,5');
  assert.equal(csvCell(-1.5, { decimal: ',' }), '"-1,5"', 'virgule décimale citée si la virgule sépare');
  assert.equal(csvCell(true), 'true');
  assert.equal(csvCell(new Date('2026-12-21T10:00:00Z')), '2026-12-21T10:00:00.000Z');
  assert.equal(csvCell(new Date('invalid')), '');
  assert.equal(csvCell({ a: 1 }), '"{""a"":1}"');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('a;b'), 'a;b', 'le point-virgule n’est pas spécial en profil csv');
  assert.equal(csvCell('a;b', { separator: ';' }), '"a;b"');
  assert.equal(csvCell('dit "oui"'), '"dit ""oui"""');
  assert.equal(csvCell('ligne\nsuivante'), '"ligne\nsuivante"');
});

test('csvCell : neutralise l’injection de formule sans abîmer les nombres affichés', () => {
  for (const evil of ['=1+1', '+cmd', '-2+3', '@SUM(A1)', '\tx', '=HYPERLINK("http://x")']) {
    assert.ok(csvCell(evil).replace(/^"/, '').startsWith("'"), evil);
  }
  for (const number of ['-3,5 %', '-1 234.5', '+12,0 %', '-0,8 pts', '-42 €']) {
    assert.equal(csvCell(number), number.includes(',') ? `"${number}"` : number, number);
  }
});

test('toCsv : objets, tableaux, colonnes, en-têtes et profils', () => {
  const rows = [{ ticker: 'AIR.PA', p50: 171.5, note: null }, { ticker: 'MC.PA', p50: -2, extra: 'x' }];
  assert.equal(toCsv(rows), 'ticker,p50,note,extra\r\nAIR.PA,171.5,,\r\nMC.PA,-2,,x\r\n', 'union des clés, ordre d’apparition');
  assert.equal(toCsv(rows, { columns: ['p50', 'ticker'], header: ['Médiane', 'Titre'] }), 'Médiane,Titre\r\n171.5,AIR.PA\r\n-2,MC.PA\r\n');
  assert.equal(toCsv([[1, 'a'], [2, 'b']], { header: ['n', 'l'] }), 'n,l\r\n1,a\r\n2,b\r\n');
  assert.equal(toCsv(rows, { columns: ['ticker'], header: null }), 'AIR.PA\r\nMC.PA\r\n');
  const excel = toCsv(rows, { columns: ['ticker', 'p50'], profile: 'excel' });
  assert.ok(excel.startsWith('\ufeff'), 'BOM UTF-8 pour Excel');
  assert.equal(excel.slice(1), 'ticker;p50\r\nAIR.PA;171,5\r\nMC.PA;-2\r\n');
  assert.equal(toCsv([]), '', 'aucune ligne, aucun en-tête déduit');
  assert.equal(toCsv([], { columns: ['a'] }), 'a\r\n');
  assert.throws(() => toCsv('x'), TypeError);
  assert.throws(() => csvProfile('xlsx'), RangeError);
  assert.deepEqual(Object.keys(CSV_PROFILES), ['csv', 'excel']);
});

test('csvFilename et cellText', () => {
  const day = new Date('2026-12-21T12:00:00Z');
  assert.equal(csvFilename(['Prévisions', 'AIR.PA', null, ''], { date: day }), 'meridien-previsions-air-pa-2026-12-21.csv');
  assert.equal(csvFilename('«»', { date: day }), 'meridien-export-2026-12-21.csv');
  assert.equal(csvFilename('Architecture fournisseurs gratuits fiabilité latence', { date: day }), 'meridien-architecture-fournisseurs-gratuits-2026-12-21.csv', 'coupe sur un mot entier');
  assert.equal(csvFilename('a'.repeat(60), { date: day }), `meridien-${'a'.repeat(40)}-2026-12-21.csv`);
  assert.equal(csvFilename(['x'], { date: new Date('nope') }), 'meridien-x-date-inconnue.csv');
  assert.equal(cellText('  AIR.PA \n  Airbus\n\n EUR '), 'AIR.PA · Airbus · EUR');
  assert.equal(cellText(null), '');
  assert.equal(engineCsv.toCsv, toCsv, 'src/engine/csv.js réexporte le noyau unique');
  assert.deepEqual(engineCsv.parseCsvLine('a,"b,c"'), ['a', 'b,c']);
});

test('API : format=csv|excel sur prévisions, dividendes et export de données ; noyau servi au navigateur', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-csv-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'bk') } });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const now = new Date().toISOString();
    ctx.db.prepare(`INSERT INTO forecasts (id, ticker, horizon, issued_at, target_date, reference_price, p10, p50, p90, expected_return_pct,
      confidence, scenarios_json, drivers_json, invalidation_json, epistemic_json, sources_json, status, source, created, updated)
      VALUES ('fc_csv_1', 'AIR.PA', '3M', ?, '2027-03-21', 170, 150, 172.5, 195, 1.47, 0.55, '[]', '[]', '[]', '{}', '[]', 'open', 'test:fixture', ?, ?)`).run(now, now, now);

    const csv = await fetch(`${base}/api/v1/forecasts?format=csv&ticker=AIR.PA`);
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get('content-type'), /^text\/csv/);
    assert.match(csv.headers.get('content-disposition'), /attachment; filename="meridien-previsions-air-pa-\d{4}-\d{2}-\d{2}\.csv"/);
    const text = await csv.text();
    const [header, first] = text.split('\r\n');
    assert.ok(header.split(',').includes('ticker') && header.split(',').includes('p50'));
    assert.match(first, /AIR\.PA/);
    assert.ok(csv.headers.get('x-content-type-options'), 'en-têtes de sécurité globaux conservés');

    const excel = await fetch(`${base}/api/v1/forecasts?format=excel&ticker=AIR.PA`);
    const excelBytes = new Uint8Array(await excel.arrayBuffer());
    assert.deepEqual([...excelBytes.slice(0, 3)], [0xef, 0xbb, 0xbf], 'BOM UTF-8 (octets bruts)');
    const excelText = new TextDecoder('utf-8', { ignoreBOM: true }).decode(excelBytes);
    assert.match(excelText.split('\r\n')[1], /172,5/, 'virgule décimale en profil excel');
    assert.equal((await fetch(`${base}/api/v1/forecasts?format=xml`)).status, 400);
    const json = await (await fetch(`${base}/api/v1/forecasts?ticker=AIR.PA`)).json();
    assert.ok(Array.isArray(json.forecasts) && json.scorecard, 'le JSON par défaut est inchangé');

    for (const route of ['/api/v1/dividends', '/api/v1/dividends/yields']) {
      const res = await fetch(`${base}${route}?format=csv`);
      assert.equal(res.status, 200, route);
      assert.match(res.headers.get('content-type'), /^text\/csv/);
      assert.equal((await fetch(`${base}${route}?format=pdf`)).status, 400);
    }
    const dataExcel = await fetch(`${base}/api/v1/data/export?dataset=quotes&format=excel&ticker=AIR.PA`);
    assert.equal(dataExcel.status, 200);
    assert.match(dataExcel.headers.get('content-disposition'), /meridien-quotes-air-pa-/);
    assert.equal((await fetch(`${base}/api/v1/data/export?dataset=quotes&format=xlsx`)).status, 400);

    const core = await fetch(`${base}/csv-core.js`);
    assert.equal(core.status, 200);
    assert.match(core.headers.get('content-type'), /javascript/);
    assert.match(await core.text(), /export function toCsv/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    ctx.close();
  }
});
