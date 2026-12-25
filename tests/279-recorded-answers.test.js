import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { listRegulatoryPublications, persistRegulatoryPublications } from '../src/ingestion/amf.js';
import { persistMacroObservations } from '../src/ingestion/macroSeries.js';
import { RECORDINGS, replay } from './helpers/recorded-answers.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

/** Real answers recorded on 25 December 2026, replayed to our own connectors. An invented answer only confirms what its author believed. */
const answer = async (name) => { const { result, unused } = await replay(name); assert.deepEqual(unused, [], `${name}: every recorded address is still asked for`); return result; };

test('ECB: policy rates, yields and inflation of the day, with the value before', async () => {
  const items = await answer('ecb-rates');
  assert.deepEqual(items.failed_series ?? [], []);
  assert.deepEqual(items.map((i) => [i.id, i.value, i.previous_value, i.unit]), [
    ['ecb_deposit_rate_2026-12-23', 2.75, 2.5, '%'], ['ecb_mrr_rate_2026-12-23', 2.9, 2.65, '%'], ['ecb_yield_10y_aaa_2026-12-23', 3.2953301081, 3.2798342713, '%'], ['ecb_yield_2y_aaa_2026-12-23', 3.026664969, 3.0002736791, '%'],
    ['ecb_hicp_headline_2026-11', 3.7, 4, '%'], ['ecb_hicp_core_2026-11', 2.4, 2.6, '%']]);
});

test('ECB: long histories, stored once', async (t) => {
  const { items, failed } = await answer('ecb-histories'); assert.deepEqual(failed, []);
  const [rates, yields] = ['ecb_dfr', 'ecb_yc_10y'].map((id) => items.filter((i) => i.series_id === id));
  assert.deepEqual([rates.length, rates[0].period_date, rates[0].value, rates.at(-1).period_date, rates.at(-1).value], [15, '2023-05-10', 3.25, '2026-12-23', 2.75], 'one line for each change of rate');
  assert.deepEqual([yields.length, yields.at(-1).period_date, yields.at(-1).value], [15, '2026-12-23', 3.2953301081], 'the same yield as in the figures of the day');
  const db = freshDb(); t.after(() => db.close()); const count = () => db.prepare('SELECT COUNT(*) n FROM macro_observations').get().n;
  persistMacroObservations(db, items); assert.equal(count(), 30); persistMacroObservations(db, items); assert.equal(count(), 30);
});

test('Exchange rates: the ECB and its fallback give the same ones', async () => {
  const [ecb, fallback] = [await answer('ecb-exchange-rates'), await answer('frankfurter')];
  assert.deepEqual([ecb.date, ecb.base, ecb.rates], ['2026-12-24', 'EUR', { CAD: 1.5362, CHF: 0.9249, GBP: 0.83718, JPY: 173.21, USD: 1.0695 }]);
  assert.deepEqual([fallback.date, fallback.base, fallback.rates], [ecb.date, ecb.base, ecb.rates]);
});

test('Identifiers: a company by its share, a listing by its exchange, and a code that belongs to nobody', async () => {
  assert.deepEqual(await answer('gleif'), { isin: 'FR0000121014', lei: 'IOG4E947OATN0KJYSD45', legal_name: 'LVMH MOET HENNESSY LOUIS VUITTON', status: 'ACTIVE', jurisdiction: 'FR' });
  const { items, failed_isins: failed } = await answer('openfigi');
  assert.deepEqual(items.map((i) => [i.isin, i.exchCode, i.ticker, i.figi]), [['FR0000121014', null, 'MC', 'BBG000BC7Q05'], ['NL0000235190', 'FP', 'AIR', 'BBG000CSHLR0'], ['FR0000000010', null, null, null]]);
  assert.deepEqual(failed, [], 'an unknown share is an answer, not a failure');
});

test('Regulated information: each publication with its company, its language and a link that can be opened', async (t) => {
  const { records, total, truncated } = await answer('regulated-information');
  assert.deepEqual([total, truncated], [4, false]);
  assert.deepEqual(records.map((r) => [r.id, r.ticker, r.published_date, r.language]), [['170677_20261222', 'TTE.PA', '2026-12-22', 'Anglais'], ['170676_20261222', 'TTE.PA', '2026-12-22', 'Français'], ['115771_20261127', 'MC.PA', '2026-11-27', 'Anglais'], ['135771_20261127', 'MC.PA', '2026-11-27', 'Français']]);
  assert.deepEqual([records[3].title, records[3].subtype_label_en, records[3].lei], ['LVMH Acompte sur dividende 2026', 'Inside Information', 'IOG4E947OATN0KJYSD45']);
  for (const { document_url: url } of records) assert.match(url, /^https:\/\/fr\.ftp\.opendatasoft\.com\/datadila\/INFOFI\/[A-Z]+\/2026\/1[12]\/\w+\.pdf$/);
  const db = freshDb(); t.after(() => db.close()); addCompany(db, 'MC.PA'); addCompany(db, 'TTE.PA');
  assert.deepEqual([persistRegulatoryPublications(db, records), listRegulatoryPublications(db, { ticker: 'MC.PA' }).data.length], [4, 2]);
});

test('Company reports: the accounts of a year, and nothing where the company uses words of its own', async () => {
  const [row, ...others] = await answer('company-reports'); assert.equal(others.length, 0);
  assert.deepEqual([row.id, row.date_publication, row.revenue, row.eps], ['earn_TTE.PA_FY2025', '2026-03-27', 201_196_000_000, 5.84]);
  // Its investments bear a name of its own (`tot:PurchaseOfPropertyPlantAndEquipmentAndIntangibleAssets`), and its long-term debt may or may not hold the part due within the year.
  assert.deepEqual([row.fcf, row.net_debt, row.ebit_margin_pct], [null, null, null], 'unknown, not guessed');
  // Published on 27 March in French and indexed on 7 April in both languages: the first date counts, and the accounts are in dollars.
  assert.equal(row.source, 'live:esef:USD:529900S21EQ1BO4ESM68-2025-12-31-ESEF-FR-0');
});

test('Each recording says where it comes from, under which licence and when', () => {
  for (const name of Object.keys(RECORDINGS)) {
    const { source, licence, recorded, answers } = JSON.parse(fs.readFileSync(new URL(`./fixtures/live/${name}.json`, import.meta.url), 'utf8'));
    assert.ok(source && licence && /^\d{4}-\d{2}-\d{2}$/.test(recorded) && answers.length, name);
    for (const { url } of answers) assert.match(url, /^https:\/\//, name);
  }
});
