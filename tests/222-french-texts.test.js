import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAppContext } from '../src/app.js';
import { buildProposal } from '../src/engine/assistant.js';
import { PURCHASE_TAX_LIMIT, historicalBacktest } from '../src/engine/backtest.js';
import { crossReference } from '../src/engine/crossref.js';
import { summarizeDataQuality } from '../src/engine/dataQuality.js';
import { computeDividendYields, listDividendEvents } from '../src/engine/dividends.js';
import { computeMarketSignals } from '../src/engine/marketSignals.js';
import { computeMovers } from '../src/engine/movers.js';
import { PROVIDER_CATALOG, TEST_STATUS_MESSAGES } from '../src/ingestion/providerRegistry.js';
import { JOB_SPECS } from '../src/scheduler/scheduler.js';
import { PERMISSION_MATRIX, SCOPE_DESCRIPTIONS } from '../src/security/roles.js';
import { publisherOf } from '../src/sourceNames.js';
import { STORED_TEXTS } from '../src/storedTexts.js';
import { VALUE_LABELS, displayValue } from '../src/valueLabels.js';
import { I18N_CATALOG } from '../src/web/i18n.js';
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
  texts.push(PURCHASE_TAX_LIMIT); // named in the study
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
  const known = (text) => (text.includes('${') ? Object.keys(STORED_TEXTS).some((key) => key.startsWith(`${text.slice(0, text.indexOf('${'))}{0}`)) : Object.hasOwn(STORED_TEXTS, text));
  const incomplete = shown.map(({ text }) => text).filter((text) => !known(text));
  assert.deepEqual([...new Set(incomplete)], []);
});

test('What the settings of the notes, the operations and the test of a provider answer has its French', () => {
  const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8'); const shape = (text) => text.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}|\{\d\}/g, '{}'); const french = new Set(Object.keys(STORED_TEXTS).map(shape));
  const sentences = (source, pattern) => [...source.matchAll(pattern)].map((match) => match.at(-1));
  const settings = sentences(read('vault/settings.js'), /(?:errors\.push|out\.push|httpError)\((?:\d+, )?(['`])((?:(?!\1).)+)\1/g); const operations = sentences(read('operations/catalogue.js'), /bad\((['`])((?:(?!\1).)+)\1/g);
  const provider = [...Object.values(TEST_STATUS_MESSAGES), ...sentences(read('ingestion/providerRegistry.js'), /httpError\(4\d\d, (['`])((?:(?!\1).)+)\1/g)]; const retention = read('db/retentionReport.js').match(/warnings: ?\[([^\]]*)\]/)[1]; const warnings = sentences(retention, /(['`])((?:(?!\1).)+)\1/g);
  const counts = [settings, operations, provider, warnings].map((list) => list.length); assert.ok(counts[0] >= 28 && counts[1] >= 9 && counts[2] >= 12 && counts[3] >= 5, `${counts} sentences found`);
  const forPrograms = /route|endpoint|JSON|must be an (?:object|array)/; assert.deepEqual([...new Set([...settings, ...operations, ...provider, ...warnings])].filter((text) => !french.has(shape(text)) && !forPrograms.test(text)), []);
  assert.equal(sentenceOf('fr-FR')('Synchronization interval: integer between 5 and 60 minutes.'), 'Intervalle de synchronisation : nombre entier entre 5 et 60 minutes.');
});

/** The function of the pages that shows a sentence of the engine or of the server, for one language. */
function sentenceOf(locale) {
  const core = fs.readFileSync(path.join(ROOT, 'web', 'client', '00-core.js'), 'utf8');
  const body = core.slice(core.indexOf('let sentences = null;'), core.indexOf('/** Name of a macroeconomic indicator:'));
  const fmt = (n, digits) => new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
  const dateFr = (day) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(day));
  return new Function('I18N', 'locale', 'storedText', 'fmt', 'dateFr', 'publisherOf', `${body}; return storedSentence;`)(I18N_CATALOG, locale, (value) => I18N_CATALOG[locale][`value.${value}`] ?? value, fmt, dateFr, publisherOf);
}

test('A sentence shows in the language of the page, with the names, the numbers and the dates that it holds; an unknown one stays as it is', () => {
  const [french, english] = [sentenceOf('fr-FR'), sentenceOf('en')];
  assert.equal(french('Company not found: $&.PA'), 'Société introuvable : $&.PA');
  assert.equal(french('Limit of 50 rules reached.'), 'Vous avez atteint la limite de 50 règles.');
  assert.equal(french('Scope read:data required.'), 'Cette clé n’a pas le droit de lire ces données.', 'the whole sentence first');
  assert.equal(french('Scope write:vault required.'), 'Cette clé n’a pas le droit nécessaire : write:vault.');
  assert.equal(french('Close below P10 (153.15 EUR) at the 3M horizon'), 'Clôture sous P10 (153,15 EUR) à l’échéance de 3 mois');
  assert.equal(french('WATCH on LVMH (MC.PA) targeting 442.4 EUR at 3M (-1.3%), invalidated below 364.93 EUR.'), 'SURVEILLER : LVMH (MC.PA), valeur centrale 442,4 EUR à 3 mois (-1,3 %), à revoir sous 364,93 EUR.');
  assert.match(french('Verified reference price on 2026-11-30: 193.54 EUR (source: quotes_fallback:chart-json).'), /\(source : Yahoo Finance\)/, 'a source by its name');
  for (const text of ['Company not found: AIR.PA', 'Something new', 'Name required (1 to 120 characters).', 'Close < 12.5 EUR (2 consecutive sessions)']) assert.equal(english(text), text);
  assert.equal(french('Something new'), 'Something new');
});

test('The reasons, the risks and the limits of a forecast that the engine has just made all have their French', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-reasons-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(dir, 'db.sqlite'), vaultPath: path.join(dir, 'v'), vaultBackupDir: path.join(dir, 'b') } });
  t.after(() => { ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const french = sentenceOf('fr-FR');
  const texts = [];
  for (const ticker of ['AIR.PA', 'MC.PA']) {
    const { forecast, recommendation } = await ctx.pipeline.runForCompany(ticker, { horizon: '3M' });
    texts.push(recommendation.thesis, recommendation.invalidation_level, ...forecast.invalidation.map((item) => item.condition), ...recommendation.arguments.map((item) => item.text), ...recommendation.risks.map((item) => item.description));
  }
  assert.ok(texts.length >= 14, `${texts.length} sentences`);
  assert.deepEqual(texts.filter((text) => french(text) === text), []);
});

test('The pages speak French: a thing has one name, and no word of the trade when there is a common one', () => {
  const words = /(?<![\w:-])(hit rate|tickers?|watch ?list|drawdown|backfill|DB|pipeline|jobs?|scopes?|dry-run|holdout|stale|hits|retries|vault)(?![\w:-])/i;
  const shown = Object.entries(I18N_CATALOG['fr-FR']).filter(([key, text]) => typeof text === 'string' && !/^(?:obsidian\.|value\.)/.test(key)).map(([key, text]) => [key, text.replace(/\{\w+\}|<code>.*?<\/code>/g, '')]);
  assert.ok(shown.length > 1000, `${shown.length} texts`); assert.deepEqual(shown.filter(([, text]) => words.test(text)).map(([key, text]) => `${key}: ${words.exec(text)[0]}`), []);
});

test('Pages without a raw code: every colour, job and right that they list has its name', () => {
  const preferences = fs.readFileSync(path.join(ROOT, 'web', 'client', '05-preferences.js'), 'utf8');
  const colours = [...preferences.matchAll(/\{ id: '([a-z-]+)', dark: '#/g)].map((match) => match[1]);
  assert.ok(colours.length >= 8);
  for (const locale of ['fr-FR', 'en']) assert.deepEqual(colours.filter((id) => !I18N_CATALOG[locale][`settings.accent.${id}`]), []);
  assert.deepEqual(missing([...JOB_SPECS.map((job) => job.window), ...PERMISSION_MATRIX.map((row) => row.capability), ...Object.values(SCOPE_DESCRIPTIONS)]), []);
});

test('The codes that the laboratory, the cross-reference and the political catalogue store have a label', () => {
  const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
  const codes = (file, pattern) => [...read(file).matchAll(pattern)].map((found) => found[1]);
  const stored = [
    ...codes('engine/research/engine.js', /decision: (?:[^'\n,]*\? )?'([a-z_]+)'/g), ...codes('engine/research/engine.js', /passing\.length \? '[a-z_]+' : '([a-z_]+)'/g),
    ...codes('engine/crossref.js', /type: '([a-z_]+)'/g), ...codes('ingestion/political.js', /verification_status: '([a-z_]+)'/g),
  ];
  assert.ok(stored.length >= 9, stored.join());
  assert.deepEqual([...new Set(stored)].filter((code) => !Object.hasOwn(VALUE_LABELS, code)), []);
});
