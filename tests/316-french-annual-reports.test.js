/** Annual accounts read from the reports themselves, in the official French archive: figures tagged inside a page of several tens of megabytes. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { accountsOfReport, annualReports, fetchFollowedFrenchReports, frenchReportsUrl, pageText, reportYearEnd, reportsToRead, takesThePlace } from '../src/ingestion/frenchReports.js';
import { readInlineReport, writtenNumber } from '../src/ingestion/inlineXbrl.js';
import { fetchFollowedEsef } from '../src/ingestion/esefFollowed.js';
import { IngestionService } from '../src/ingestion/connectors.js';
import { zipEntries } from '../src/ingestion/zip.js';
import { publisherOf } from '../src/sourceNames.js';
import { LATEST_PERIOD_FIRST } from '../src/engine/yearBefore.js';
import { buildZip } from './helpers/zip.js';

const LEI = '969500N6BAT2PU986341'; const OTHER = '969500WV1U1WQ059L135';
const HEAD = `xmlns="http://www.w3.org/1999/xhtml" xmlns:ix="http://www.xbrl.org/2013/inlineXBRL" xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:xbrldi='http://xbrl.org/2006/xbrldi' xmlns:iso4217="http://www.xbrl.org/2003/iso4217" xmlns:ixt="http://www.xbrl.org/inlineXBRL/transformation/2022-02-16" xmlns:ifrs-full="https://xbrl.ifrs.org/taxonomy/2024-03-27/ifrs-full" xmlns:own="https://example.org/own"`;
const context = (id, period, { lei = LEI, member = '' } = {}) => `<xbrli:context id="${id}"><xbrli:entity><xbrli:identifier scheme="http://standards.iso.org/iso/17442">${lei}</xbrli:identifier>${member && `<xbrli:segment><xbrldi:explicitMember dimension="ifrs-full:SegmentsAxis">own:${member}</xbrldi:explicitMember></xbrli:segment>`}</xbrli:entity><xbrli:period>${period.includes('/') ? `<xbrli:startDate>${period.split('/')[0]}</xbrli:startDate><xbrli:endDate>${period.split('/')[1]}</xbrli:endDate>` : `<xbrli:instant>${period}</xbrli:instant>`}</xbrli:period></xbrli:context>`;
const UNITS = '<xbrli:unit id="EUR"><xbrli:measure>\n iso4217:EUR </xbrli:measure></xbrli:unit><xbrli:unit id="PS"><xbrli:divide><xbrli:unitNumerator><xbrli:measure>iso4217:EUR</xbrli:measure></xbrli:unitNumerator><xbrli:unitDenominator><xbrli:measure>xbrli:shares</xbrli:measure></xbrli:unitDenominator></xbrli:divide></xbrli:unit><xbrli:unit id="N"><xbrli:measure>xbrli:shares</xbrli:measure></xbrli:unit><xbrli:unit id="T"><xbrli:measure>own:tonne</xbrli:measure></xbrli:unit>';
const figure = (name, ref, text, { unit = 'EUR', scale = 3, format = 'ixt:num-comma-decimal', more = 'decimals="-3"' } = {}) => `<td><ix:nonFraction name="ifrs-full:${name}" contextRef="${ref}" unitRef="${unit}" scale="${scale}" format="${format}" ${more}>${text}</ix:nonFraction></td>`;
/** The report of a year, written as companies write it. */
const report = (year, body = '', { lei = LEI } = {}) => `<?xml version="1.0"?><html ${HEAD}><head><title/><style>@font-face{src:url(data:font/woff2;base64,${'QUJD'.repeat(500)})}</style></head><body><ix:header><ix:resources>${context('Y', `${year}-01-01/${year}-12-31`, { lei })}${context('P', `${year - 1}-01-01/${year - 1}-12-31`, { lei })}${context('E', `${year}-12-31`, { lei })}${context('S', `${year}-01-01/${year}-12-31`, { lei, member: 'Wine' })}${UNITS}</ix:resources></ix:header>
<!-- ${figure('Revenue', 'Y', '1')} -->${figure('Revenue', 'S', '99 999')}${figure('Revenue', 'Y', '312&#160;747')}${figure('Revenue', 'P', '300 000')}${figure('ProfitLossFromOperatingActivities', 'Y', '<span>31</span> <span>274,7</span>')}
${figure('CashFlowsFromUsedInOperatingActivities', 'Y', '20 000')}${figure('PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities', 'Y', '5 000')}${figure('CashAndCashEquivalents', 'E', '10 000')}${figure('Borrowings', 'E', '40 000')}
${figure('BasicEarningsLossPerShare', 'Y', '1,72', { unit: 'PS', scale: 0, more: 'decimals="2"' })}${body}</body></html>`;
const read = (page, names) => Object.values(readInlineReport([page], names.map((name) => `ifrs-full:${name}`)).facts).map(({ value, dimensions }) => [value, dimensions.period]);

test('Numbers are read as the report writes them, or not at all', () => {
  for (const [text, format, expected] of [['938 787', 'ixt:num-comma-decimal', '938787'], ['1.234,5', 'ixt4:num-comma-decimal', '1234.5'], ['1,234.5', 'ixt:num-dot-decimal', '1234.5'], ['1\u202f234', 'ixt:numcommadecimal', '1234'], ['12.5', undefined, '12.5'], ['1,72', undefined, null], ['–', 'ixt:fixed-zero', 0], ['-', 'ixt:zerodash', 0], ['five', 'ixt-sec:numwordsen', null], ['5 euros 30', 'ixt:num-unit-decimal', null], ['n/a', 'ixt:num-dot-decimal', null], ['', 'ixt:num-dot-decimal', null]]) assert.equal(writtenNumber(text, format), expected, `${text} ${format}`);
  assert.deepEqual(read(report(2025), ['Revenue']), [[312747000, '2025-01-01/2025-12-31'], [300000000, '2024-01-01/2024-12-31']], 'neither the comment nor the segment');
  assert.deepEqual(read(report(2025, figure('Assets', 'E', '7', { more: 'sign="-" decimals="0"', scale: 6 }) + figure('Equity', 'E', '7', { unit: 'T' }) + figure('Equity', 'nowhere', '7') + '<ix:nonFraction name="ifrs-full:Equity" contextRef="E" unitRef="EUR" xsi:nil="true"/>'), ['Assets', 'Equity']), [[-7000000, '2025-12-31']], 'an unknown unit, period or value is left out');
});

test('One figure can hold another, prefixes are free, and a period can be described on another page', () => {
  const nested = report(2025, `<ix:nonFraction name="ifrs-full:Assets" contextRef="E" unitRef="EUR" scale="3" format="ixt:num-comma-decimal"><ix:nonFraction name="ifrs-full:EquityAndLiabilities" contextRef="E" unitRef="EUR" scale="3" format="ixt:num-comma-decimal">5 000</ix:nonFraction></ix:nonFraction>`);
  assert.deepEqual(read(nested, ['Assets', 'EquityAndLiabilities']).map(([value]) => value), [5000000, 5000000]);
  const renamed = report(2025).replaceAll('ifrs-full:', 'i:').replace('xmlns:ifrs-full=', 'xmlns:i=').replaceAll('xbrli:', 'x:').replace('xmlns:xbrli=', 'xmlns:x=').replaceAll('<ix:', '<k:').replaceAll('</ix:', '</k:').replace('xmlns:ix=', 'xmlns:k='); assert.equal(read(renamed, ['Revenue']).length, 2);
  const [header, body] = [report(2025).replace(/<body>[\s\S]*<ix:header>/, '<body><ix:header>').replace(/<!--[\s\S]*<\/body>/, '</body>'), report(2025).replace(/<ix:header>[\s\S]*<\/ix:header>/, '')];
  assert.equal(Object.keys(readInlineReport([body, header], ['ifrs-full:Revenue']).facts).length, 2);
});

test('The year of a report is the one that it tells about; a half-year report has none', () => {
  const end = (...periods) => reportYearEnd({ facts: Object.fromEntries(periods.map((period, i) => [i, { dimensions: { period } }])) });
  assert.equal(end('2024-01-01/2024-12-31', '2025-01-01/2025-12-31', '2026-06-30'), '2025-12-31'); assert.equal(end('2025-05-01/2026-04-30'), '2026-04-30'); assert.equal(end('2025-01-01/2025-12-31', '2026-01-01/2026-06-30'), null); assert.equal(end('2026-01-01/2026-06-30', '2025-07-01/2026-06-30'), null, 'twelve months that end with a half-year'); assert.equal(end('2024-07-01/2025-12-31'), null, 'eighteen months'); assert.equal(end('2025-12-31'), null);
});

test('Pictures and fonts are taken out before reading', () => {
  const page = Buffer.from(report(2025)); const text = pageText(page); assert.ok(text.length < page.length - 1900); assert.match(text, /base64|woff2;\)/); assert.equal(read(text, ['Revenue']).length, 2); assert.equal(pageText(Buffer.from('é base64,QUJD" é')), 'é " é');
});

test('An archive is never believed on its sizes', () => {
  const open = (zip) => zipEntries(zip, { label: 'Test', maxEntries: 10 }); const [entry] = open(buildZip([['a.xhtml', 'x'.repeat(5000)]])); assert.equal(entry.read(5000).length, 5000); assert.throws(() => entry.read(4999), /too large/);
  assert.throws(() => open(buildZip([['a', 'x'.repeat(5000)]], { lie: 10 }))[0].read(100), /larger|too large|ERR_BUFFER_TOO_LARGE|Cannot create/); assert.throws(() => open(buildZip(Array.from({ length: 11 }, (_, i) => [`f${i}`, 'x']))), /Suspicious/); assert.throws(() => open(Buffer.from('not an archive, but long enough')), /EOCD/); assert.equal(open(buildZip([['a', 'as it is']], { method: 0 }))[0].read(100).toString(), 'as it is');
});

const listed = (date, more = {}) => ({ uin_idt_uin: `x_${date.replaceAll('-', '')}${more.id ?? ''}`, uin_dat_amf: `${date}T08:00:00+00:00`, identificationsociete_iso_nom_soc: 'TFF', identificationsociete_iso_cd_lei: LEI, informationdeposee_inf_tit_inf: 'Rapport annuel', informationdeposee_inf_stp_pri: '300005', informationdeposee_inf_stp_inf: '["300005", "003000"]', informationdeposee_inf_lng_inf: 'Français', url_de_recuperation: `https://fr.ftp.opendatasoft.com/datadila/INFOFI/${date}${more.id ?? ''}.zip`, ...more });

test('Annual reports with tagged figures, of this company only; a translation waits for its original', () => {
  const reports = annualReports({ results: [listed('2025-04-01', { url_de_recuperation: 'https://fr.ftp.opendatasoft.com/a/b.XBRI' }), listed('2026-04-20'), listed('2026-04-25', { id: 'en', informationdeposee_inf_lng_inf: 'Anglais' }), listed('2024-04-02', { url_de_recuperation: 'https://fr.ftp.opendatasoft.com/a/b.pdf' }), listed('2023-04-02', { url_de_recuperation: 'https://elsewhere.example/a.zip' }), listed('2022-04-02', { informationdeposee_inf_stp_inf: '004000' }), listed('2021-04-02', { identificationsociete_iso_cd_lei: OTHER }), listed('2020-04-02', { url_de_recuperation: 'https://fr.ftp.opendatasoft.com/a/page.xhtml', informationdeposee_inf_lng_inf: 'Anglais' })] }, LEI);
  assert.deepEqual(reports.map((report) => report.published_date), ['2026-04-25', '2026-04-20', '2025-04-01', '2020-04-02']); const dates = (states) => reportsToRead(reports, (report) => states[report.published_date] ?? null).map((report) => report.published_date);
  assert.deepEqual(dates({}), ['2026-04-20', '2025-04-01', '2020-04-02'], 'an English report alone is read'); assert.deepEqual(dates({ '2026-04-20': 'empty' }), ['2026-04-25', '2025-04-01', '2020-04-02']); assert.deepEqual(dates({ '2026-04-20': 'read', '2025-04-01': 'not received' }), ['2020-04-02']);
  assert.match(decodeURIComponent(frenchReportsUrl('https://www.info-financiere.gouv.fr/api/explore/v2.1/', LEI)), /flux-amf-new-prod\/records\?where=identificationsociete_iso_cd_lei\+=\+"969500N6BAT2PU986341"/); assert.throws(() => frenchReportsUrl('https://x', '" OR 1=1'), /LEI/); assert.throws(() => annualReports('{}', LEI), /results/);
});

test('The later version of a year takes the place of the earlier one, never the reverse; a recalled year only fills a gap', () => {
  const row = (date_publication, more = '') => ({ date_publication, source: `live:esef:EUR:DILA-1${more}` }); const [early, late, recalled] = [row('2026-03-31'), row('2026-09-01'), row('2027-03-31', ':recalled')];
  assert.equal(takesThePlace({ date_publication: '2026-04-07', source: 'live:esef:EUR:529900S21EQ1BO4ESM68-2025' }, early), true, 'the same report, added later on the other site');
  for (const [there, version, expected] of [[undefined, early, true], [early, late, true], [late, early, false], [early, early, true], [undefined, recalled, true], [early, recalled, false], [recalled, early, true]]) assert.equal(takesThePlace(there, version), expected, `${there?.date_publication} then ${version.date_publication}`);
});

test('Pages of one package can give two meanings to a name: each page is read with its own', () => {
  const [first, second] = [report(2025), report(2024)]; const facts = Object.values(readInlineReport([first, second], ['ifrs-full:Revenue']).facts).map(({ value, dimensions }) => `${value} ${dimensions.period.slice(0, 4)}`).sort(); assert.deepEqual(facts, ['300000000 2023', '300000000 2024', '312747000 2024', '312747000 2025']);
  const third = report(2023).replace(/<ix:header>[\s\S]*<\/ix:header>/, ''); assert.equal(Object.keys(readInlineReport([first, second, third], ['ifrs-full:Revenue']).facts).length, 4, 'a page without descriptions cannot choose between two');
  assert.equal(read(report(2025, figure('Assets', 'E', '7', { more: 'target="other"' })), ['Assets']).length, 0, 'a figure for another document');
});

test('What is hostile or broken takes no time', () => {
  const started = performance.now(); const deep = '<ix:nonFraction name="ifrs-full:Assets" contextRef="E" unitRef="EUR">'; read(report(2025, deep.repeat(20_000) + '1' + '</ix:nonFraction>'.repeat(20_000)), ['Assets']); read(report(2025, `<ix:nonFraction ${'a'.repeat(200_000)} name="ifrs-full:Assets">1</ix:nonFraction>`), ['Assets']); read(report(2025, deep.repeat(20_000)), ['Assets']); assert.ok(performance.now() - started < 3_000, `${Math.round(performance.now() - started)} ms`);
});

function followed(companies) {
  const db = openDatabase(':memory:'); migrateUp(db); const insert = db.prepare("INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, lei, source, schema_version, created, updated) VALUES (?, ?, ?, 'x', 'FR', 'EUR', 1, ?, 'user:watchlist', 1, '2026-12-24', '2026-12-24')");
  for (const [ticker, lei] of companies) insert.run(`co_${ticker}`, ticker, ticker, lei); return db;
}
/** The archive: `lists` by LEI, `files` by address. */
function archive(lists, files) {
  const asked = { lists: 0, files: [] };
  return { asked, fetchImpl: async (address) => {
    const url = decodeURIComponent(String(address)); if (url.includes('/records?')) { asked.lists += 1; const lei = /"([A-Z0-9]{20})"/.exec(url)[1]; if (!lists[lei]) throw new Error('closed'); return new Response(JSON.stringify({ total_count: lists[lei].length, results: lists[lei] })); }
    asked.files.push(url.split('/').at(-1)); const file = files[url.split('/').at(-1)]; return file ? new Response(file) : new Response('gone', { status: 404 });
  } };
}
const collect = (db, source, today = '2026-12-26') => fetchFollowedFrenchReports({ db, baseUrl: 'https://www.info-financiere.gouv.fr/api/explore/v2.1', fetchImpl: source.fetchImpl, timeoutMs: 1000, today, pause: async () => {} });
const packed = (page) => buildZip([['r/META-INF/reportPackage.json', '{}'], ['r/reports/page.xhtml', page]]);
const service = (db, source, today) => new IngestionService({ db, logger: { info() {}, warn() {}, error() {} }, enableLiveFetch: true, adapters: { fundamentals_dila: () => collect(db, source, today), fundamentals_esef: () => fetchFollowedEsef({ db, fetchImpl: async () => { throw new Error('not asked'); }, timeoutMs: 10 }) } });
const table = (db) => db.prepare('SELECT ticker, period, date_publication, revenue FROM earnings ORDER BY ticker, period DESC').all().map((row) => Object.values(row).join(' '));

test('Followed stocks: the last two years at once, then each year by its own report; the other source is not asked for the same reports', async (t) => {
  const db = followed([['TFF.PA', LEI]]); t.after(() => db.close());
  const source = archive({ [LEI]: ['2026-03-31', '2025-03-31', '2024-03-31', '2020-03-31'].map((date) => listed(date, date === '2025-03-31' ? { url_de_recuperation: 'https://fr.ftp.opendatasoft.com/a/page.xhtml' } : {})) }, { '2026-03-31.zip': packed(report(2025)), 'page.xhtml': report(2024), '2024-03-31.zip': buildZip([['inside.xbri', packed(report(2023))]]) }); const collector = service(db, source);
  const first = await collector.fetchFundamentals(); assert.deepEqual([first.downloads, first.degraded, first.sourcesDown], [3, false, []]);
  const rows = db.prepare('SELECT period, date_publication, revenue, eps, ebit_margin_pct, fcf, net_debt, source FROM earnings ORDER BY period DESC').all().map((row) => ({ ...row }));
  assert.deepEqual(rows[0], { period: 'FY2025', date_publication: '2026-03-31', revenue: 312747000, eps: 1.72, ebit_margin_pct: 10, fcf: 15000000, net_debt: 30000000, source: 'live:esef:EUR:DILA-x_20260331' });
  assert.deepEqual(table(db), ['TFF.PA FY2025 2026-03-31 312747000', 'TFF.PA FY2024 2025-03-31 312747000', 'TFF.PA FY2023 2024-03-31 312747000', 'TFF.PA FY2022 2024-03-31 300000000'], 'the year that no report of its own gives is the one recalled, dated by the report that recalls it');
  assert.equal(publisherOf(rows[0].source), 'info-financiere.gouv.fr'); assert.equal(publisherOf(rows[3].source), 'info-financiere.gouv.fr'); assert.equal(publisherOf('live:esef:EUR:529900S21EQ1BO4ESM68-2025'), 'filings.xbrl.org');
  const second = await collector.fetchFundamentals(); assert.deepEqual([second.written, second.downloads, second.skipped], [0, 0, 3]); assert.equal(source.asked.files.length, 3);
});

test('Two years filed four months apart are two years, and a late correction is read once', async (t) => {
  const db = followed([['TFF.PA', LEI]]); t.after(() => db.close()); const lists = { [LEI]: [listed('2025-05-10'), listed('2025-01-18')] };
  const source = archive(lists, { '2025-05-10.zip': packed(report(2024)), '2025-01-18.zip': packed(report(2023)), '2025-10-01.zip': packed(report(2024).replace('312&#160;747', '290&#160;000')) }); const collector = service(db, source, '2025-12-26'); await collector.fetchFundamentals();
  assert.deepEqual(table(db), ['TFF.PA FY2024 2025-05-10 312747000', 'TFF.PA FY2023 2025-01-18 312747000', 'TFF.PA FY2022 2025-01-18 300000000'], 'each dated by its own report: nothing is known before it is published');
  lists[LEI].unshift(listed('2025-10-01')); for (let day = 0; day < 3; day += 1) await collector.fetchFundamentals(); assert.equal(table(db)[0], 'TFF.PA FY2024 2025-10-01 290000000'); assert.equal(source.asked.files.length, 3, 'three documents, three downloads');
});

test('The latest report of every stock first, six files a day; what was read is remembered once it is written', async (t) => {
  const many = Array.from({ length: 5 }, (_, i) => [`S${i}.PA`, `96950000000000000${i}00`]); const db = followed(many); t.after(() => db.close());
  const source = archive(Object.fromEntries(many.map(([, lei]) => [lei, ['2026-03-31', '2025-03-31'].map((date) => listed(date, { id: lei.slice(-3), identificationsociete_iso_cd_lei: lei }))])), Object.fromEntries(many.flatMap(([, lei]) => [['2026-03-31', 2025], ['2025-03-31', 2024]].map(([date, year]) => [`${date}${lei.slice(-3)}.zip`, packed(report(year, '', { lei }))]))));
  const stopped = await collect(db, source); assert.equal(stopped.downloads, 6); assert.equal(stopped.postponed, 4); assert.deepEqual(source.asked.files.slice(0, 5).map((name) => name.slice(0, 10)), Array(5).fill('2026-03-31')); source.asked.files.length = 0; // stopped before the rows were written
  const collector = service(db, source); await collector.fetchFundamentals(); assert.equal(source.asked.files.length, 6, 'read again'); assert.equal(db.prepare("SELECT COUNT(DISTINCT ticker) AS n FROM earnings WHERE period = 'FY2025'").get().n, 5); await collector.fetchFundamentals(); assert.equal(source.asked.files.length, 10); await collector.fetchFundamentals(); assert.equal(source.asked.files.length, 10);
});

test('An empty or cut version leaves its place to another one; a file that does not come waits three days', async (t) => {
  const db = followed([['A.PA', LEI], ['B.PA', OTHER]]); t.after(() => db.close());
  const source = archive({ [LEI]: [listed('2026-04-20'), listed('2026-04-10'), listed('2026-03-31')], [OTHER]: [listed('2026-02-01', { identificationsociete_iso_cd_lei: OTHER })] }, { '2026-04-20.zip': packed('<html>only words</html>'), '2026-04-10.zip': packed(report(2025)).subarray(0, 300), '2026-03-31.zip': packed(report(2025)) }); const collector = service(db, source);
  const first = await collector.fetchFundamentals(); assert.equal(table(db)[0], 'A.PA FY2025 2026-03-31 312747000'); assert.deepEqual(first.failed, ['B.PA:2026-02-01']); assert.equal(first.degraded, true); source.asked.files.length = 0; assert.equal((await collector.fetchFundamentals()).degraded, true, 'the other source is still asked for B'); assert.deepEqual(source.asked.files, []);
});

test('A translation is read when its original holds nothing; a page of the site in place of a file is not a report', async (t) => {
  const db = followed([['A.PA', LEI], ['B.PA', OTHER]]); t.after(() => db.close());
  const source = archive({ [LEI]: [listed('2026-04-01', { id: 'en', informationdeposee_inf_lng_inf: 'Anglais' }), listed('2026-03-31')], [OTHER]: [listed('2026-02-01', { identificationsociete_iso_cd_lei: OTHER })] }, { '2026-03-31.zip': packed('<html>only words</html>'), '2026-04-01en.zip': packed(report(2025)), '2026-02-01.zip': '<html>Maintenance</html>' }); const collector = service(db, source);
  assert.deepEqual((await collector.fetchFundamentals()).failed, ['B.PA:2026-02-01']); assert.deepEqual(table(db), []); await collector.fetchFundamentals(); assert.deepEqual(table(db), ['A.PA FY2025 2026-04-01 312747000', 'A.PA FY2024 2026-04-01 300000000']);
});

test('The latest accounts are those of the latest period, not the ones published last', (t) => {
  const db = followed([['A.PA', LEI]]); t.after(() => db.close()); const insert = db.prepare("INSERT INTO earnings (id, ticker, period, date_publication, source, created, updated) VALUES (?, 'A.PA', ?, ?, 'test', '2026-01-01', '2026-01-01')");
  for (const [period, date] of [['FY2025', '2026-03-31'], ['FY2024', '2026-05-20'], ['2026-Q1', '2026-04-28'], ['2025-Q4', '2026-03-31'], ['2025-FY', '2026-02-01'], ['2026-H1', '2026-07-30'], ['FY2023', '2024-03-31']]) insert.run(period, period, date);
  assert.deepEqual(db.prepare(`SELECT period FROM earnings WHERE ticker = 'A.PA' ${LATEST_PERIOD_FIRST}`).all().map((row) => row.period), ['2026-H1', '2026-Q1', 'FY2025', '2025-FY', '2025-Q4', 'FY2024', 'FY2023']);
});

test('Accounts of another company are not taken, and an archive that answers nobody says so', async (t) => {
  const db = followed([['A.PA', LEI]]); t.after(() => db.close()); assert.deepEqual((await collect(db, archive({ [LEI]: [listed('2026-03-31')] }, { '2026-03-31.zip': packed(report(2025, '', { lei: OTHER })) }))).rows, []); await assert.rejects(collect(db, archive({}, {})), /answered for no company/);
});

test('Earnings per share that cannot be right are left out', () => {
  const eps = (text, options, { more = '', closeBefore = 40 } = {}) => { const page = report(2025, more).replace(/<td><ix:nonFraction name="ifrs-full:BasicEarningsLossPerShare"[\s\S]*?<\/td>/, figure('BasicEarningsLossPerShare', 'Y', text, { unit: 'PS', ...options })); return accountsOfReport(packed(page), { ticker: 'TFF.PA', lei: LEI, since: '2026-03-31', id: '1', closeBefore })[0].eps; };
  const exact = { scale: 0, more: 'decimals="2"' }; const loss = { scale: 0, more: 'decimals="2" sign="-"' }; const own = (shares) => ({ more: figure('ProfitLossAttributableToOwnersOfParent', 'Y', '1 720') + figure('WeightedAverageShares', 'Y', shares, { unit: 'N', scale: 0 }) });
  assert.equal(eps('1,72', exact), 1.72); assert.equal(eps('1,72', { scale: 3 }), null, 'to the nearest thousand, for a share'); assert.equal(eps('0,818', { ...exact, format: 'ixt:num-dot-decimal' }), null, '818 euros, for a share that is worth 40'); assert.equal(eps('1,72', exact, own('1 000 000')), 1.72, 'the profit over the number of shares agrees'); assert.equal(eps('17,2', exact, own('1 000 000')), null, 'it does not');
  assert.equal(eps('1 720', exact, own('1 000')), null, 'both have the same fault: the price decides'); assert.equal(eps('30,60', loss, { closeBefore: 2 }), -30.6, 'a company in trouble'); assert.equal(eps('116', loss, { closeBefore: 2 }), null); assert.equal(eps('1,72', { ...exact, unit: 'EUR' }), 1.72, 'tagged in euros instead of euros per share'); assert.equal(eps('818', exact, { closeBefore: null }), 818, 'without a price, nothing to compare with');
});
