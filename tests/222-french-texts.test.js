import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildProposal } from '../src/engine/assistant.js';
import { historicalBacktest } from '../src/engine/backtest.js';
import { crossReference } from '../src/engine/crossref.js';
import { summarizeDataQuality } from '../src/engine/dataQuality.js';
import { computeDividendYields, listDividendEvents } from '../src/engine/dividends.js';
import { computeMarketSignals } from '../src/engine/marketSignals.js';
import { computeMovers } from '../src/engine/movers.js';
import { PROVIDER_CATALOG } from '../src/ingestion/providerRegistry.js';
import { STORED_TEXTS } from '../src/storedTexts.js';
import { displayValue } from '../src/valueLabels.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const missing = (texts) => [...new Set(texts)].filter((text) => !Object.hasOwn(STORED_TEXTS, text));

test('Every fixed sentence that a page shows as the engine wrote it has its French', () => {
  const db = freshDb();
  addCompany(db, 'AIR.PA');
  const proposal = buildProposal(db, 'momentum');
  const empty = buildProposal(db, 'hello');
  assert.deepEqual(missing([
    ...listDividendEvents(db, {}).warnings, ...computeDividendYields(db, {}).warnings, ...computeMovers(db).warnings, ...computeMarketSignals(db, { date: '2026-12-01' }).warnings,
    ...crossReference(db, 'AIR.PA').warnings, ...summarizeDataQuality(db).notes, ...proposal.missing, ...proposal.assumptions, ...empty.missing,
    ...PROVIDER_CATALOG.map((provider) => provider.pricing),
  ]), []);
});

test('Every macroeconomic indicator has its French name', () => {
  const folder = path.join(ROOT, 'ingestion');
  const sources = [...fs.readdirSync(folder).filter((name) => /^macro.*\.js$/.test(name)).map((name) => path.join(folder, name)), path.join(ROOT, 'engine', 'macroSnapshot.js')];
  const names = sources.flatMap((file) => [...fs.readFileSync(file, 'utf8').matchAll(/\b(?:label|indicator|indicatorLabel): '([^']+)'/g)].map((match) => match[1]));
  assert.ok(names.length > 40, `${names.length} names found`);
  assert.deepEqual(missing(names), []);
});

test('English does not change, and no French is left empty or equal by mistake', () => {
  for (const [english, [french, shown]] of Object.entries(STORED_TEXTS)) {
    assert.equal(shown, english);
    assert.equal(displayValue(english), english);
    assert.ok(french.trim().length > 0, english);
    if (english.length > 12) assert.notEqual(french, english);
  }
});

test('The limits of the models and of the tests on the past have their French', () => {
  const texts = ['modelRegistry.js', 'backtestSweep.js', 'validationStudy.js'].flatMap((file) => {
    const source = fs.readFileSync(path.join(ROOT, 'engine', file), 'utf8');
    return [...source.matchAll(/(?:limitations: |LIMITATIONS = Object\.freeze\()\[([^\]]*)\]/g)].flatMap(([, list]) => [...list.matchAll(/'([^']+)'/g)].map((match) => match[1]));
  });
  assert.ok(texts.length >= 11, `${texts.length} limits found`);
  assert.deepEqual(missing(texts), []);
  const db = freshDb();
  addCompany(db, 'AAA.PA');
  addCompany(db, 'BBB.PA', { currency: 'USD' });
  const run = (...tickers) => historicalBacktest(db, tickers.map((ticker) => ({ ticker, weight: 1 / tickers.length })), { now: new Date('2026-12-02T20:00:00Z') });
  assert.deepEqual(missing([run('AAA.PA'), run('AAA.PA', 'BBB.PA')].flatMap(({ period, methodology }) => [period, methodology.label])), []);
});
