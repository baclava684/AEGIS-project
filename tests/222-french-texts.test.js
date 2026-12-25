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

test('What the server refuses to a person has its French: sign-in, rights, missing things, conflicts and limits', () => {
  const files = fs.readdirSync(ROOT, { recursive: true }).filter((file) => file.endsWith('.js') && !file.includes('appClient')).map((file) => fs.readFileSync(path.join(ROOT, file), 'utf8'));
  const refusals = files.flatMap((source) => [
    ...source.matchAll(/sendJson\(res, (4\d\d), \{ error: (['`])(.+?)\2/g), ...source.matchAll(/httpError\((4\d\d), (['`])(.+?)\2/g),
    ...[...source.matchAll(/new Error\((['`])([^'`]+)\1\), \{ (?:statusCode|status): (4\d\d)/g)].map(([all, quote, text, status]) => [all, status, quote, text]),
  ]).map(([, status, , text]) => ({ status, text }));
  assert.ok(refusals.length > 150, `${refusals.length} refusals found`);
  // A person does not write addresses nor turn the bridge on: these answers are for programs.
  const forPrograms = /route|endpoint|series|circuit breaker|operation\.$|this number|Method not allowed|HTTP MCP|Content-Type|unique identifier/;
  const shown = refusals.filter(({ status, text }) => ['401', '403', '404', '409', '413', '421', '429'].includes(status) && !forPrograms.test(text));
  const known = (text) => (text.includes('${') ? Object.keys(STORED_TEXTS).some((key) => key.startsWith(`${text.slice(0, text.indexOf('${'))}{x}`)) : Object.hasOwn(STORED_TEXTS, text));
  const incomplete = shown.map(({ text }) => text).filter((text) => !known(text));
  assert.deepEqual([...new Set(incomplete)], []);
});

test('A refusal shows in the language of the page, with the name that it holds; an unknown one stays as it is', () => {
  const core = fs.readFileSync(path.join(ROOT, 'web', 'client', '00-core.js'), 'utf8');
  const body = core.slice(core.indexOf('const errorText = '), core.indexOf('/** Name of a macroeconomic indicator:'));
  const errorText = (locale) => new Function('I18N', 'locale', 'storedText', `${body}; return errorText;`)(
    { [locale]: Object.fromEntries(Object.entries(STORED_TEXTS).map(([key, [french, english]]) => [`value.${key}`, locale === 'fr' ? french : english])) }, locale,
    (value) => STORED_TEXTS[value]?.[locale === 'fr' ? 0 : 1] ?? value,
  );
  const [french, english] = [errorText('fr'), errorText('en')];
  assert.equal(french('Company not found: $&.PA'), 'Société introuvable : $&.PA');
  assert.equal(french('Limit of 50 rules reached.'), 'Vous avez atteint la limite de 50 règles.');
  assert.equal(french('Scope read:data required.'), 'Cette clé n’a pas le droit de lire ces données.', 'the whole sentence first');
  assert.equal(french('Scope write:vault required.'), 'Cette clé n’a pas le droit nécessaire : write:vault.');
  for (const text of ['Company not found: AIR.PA', 'Something new', 'Name required (1 to 120 characters).']) assert.equal(english(text), text);
  assert.equal(french('Something new'), 'Something new');
});
