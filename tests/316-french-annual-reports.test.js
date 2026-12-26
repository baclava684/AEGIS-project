/** Annual accounts read from the reports themselves, in the official French archive: figures tagged inside a page of several tens of megabytes. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { fetchFollowedFrenchReports, frenchReportsUrl, pageText, reportYearEnd, reportsByYear } from '../src/ingestion/frenchReports.js';
import { readInlineReport, writtenNumber } from '../src/ingestion/inlineXbrl.js';
import { fetchFollowedEsef } from '../src/ingestion/esefFollowed.js';
import { IngestionService } from '../src/ingestion/connectors.js';
import { zipEntries } from '../src/ingestion/zip.js';
import { publisherOf } from '../src/sourceNames.js';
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
  for (const [text, format, expected] of [['938 787', 'ixt:num-comma-decimal', '938787'], ['1.234,5', 'ixt4:num-comma-decimal', '1234.5'], ['1,234.5', 'ixt:num-dot-decimal', '1234.5'], ['1\u202f234', 'ixt:numcommadecimal', '1234'], ['12.5', undefined, '12.5'], ['–', 'ixt:fixed-zero', 0], ['-', 'ixt:zerodash', 0], ['five', 'ixt-sec:numwordsen', null], ['5 euros 30', 'ixt:num-unit-decimal', null], ['n/a', 'ixt:num-dot-decimal', null], ['', 'ixt:num-dot-decimal', null]]) assert.equal(writtenNumber(text, format), expected, `${text} ${format}`);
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

test('Reports of one year are kept together: the latest French version is read, dated from the first', () => {
  const years = reportsByYear({ results: [listed('2026-04-20'), listed('2026-03-31'), listed('2026-04-25', { id: 'en', informationdeposee_inf_lng_inf: 'Anglais' }), listed('2025-04-01', { url_de_recuperation: 'https://fr.ftp.opendatasoft.com/a/b.XBRI' }), listed('2024-04-02', { url_de_recuperation: 'https://fr.ftp.opendatasoft.com/a/b.pdf' }), listed('2023-04-02', { url_de_recuperation: 'https://elsewhere.example/a.zip' }), listed('2022-04-02', { informationdeposee_inf_stp_inf: '004000' }), listed('2021-04-02', { identificationsociete_iso_cd_lei: OTHER }), listed('2020-04-02', { url_de_recuperation: 'https://fr.ftp.opendatasoft.com/a/page.xhtml' })] }, LEI);
  assert.deepEqual(years.map(({ since, filings }) => [since, filings.map((filing) => filing.published_date)]), [['2026-03-31', ['2026-04-20', '2026-03-31', '2026-04-25']], ['2025-04-01', ['2025-04-01']], ['2020-04-02', ['2020-04-02']]]);
  assert.match(decodeURIComponent(frenchReportsUrl('https://www.info-financiere.gouv.fr/api/explore/v2.1/', LEI)), /flux-amf-new-prod\/records\?where=identificationsociete_iso_cd_lei\+=\+"969500N6BAT2PU986341"/); assert.throws(() => frenchReportsUrl('https://x', '" OR 1=1'), /LEI/); assert.throws(() => reportsByYear('{}', LEI), /results/);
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
const collect = (db, source) => fetchFollowedFrenchReports({ db, baseUrl: 'https://www.info-financiere.gouv.fr/api/explore/v2.1', fetchImpl: source.fetchImpl, timeoutMs: 1000, pause: async () => {} });
const packed = (page) => buildZip([['r/META-INF/reportPackage.json', '{}'], ['r/reports/page.xhtml', page]]);

test('Followed stocks: three years of accounts, once; the other source is not asked for the same reports', async (t) => {
  const db = followed([['TFF.PA', LEI]]); t.after(() => db.close());
  const source = archive({ [LEI]: ['2026-03-31', '2025-03-31', '2024-03-31', '2023-03-31'].map((date) => listed(date)) }, { '2026-03-31.zip': packed(report(2025)), '2025-03-31.zip': report(2024), '2024-03-31.zip': packed(report(2023)) }); const service = new IngestionService({ db, logger: { info() {}, warn() {}, error() {} }, enableLiveFetch: true, adapters: { fundamentals_dila: () => collect(db, source), fundamentals_esef: () => fetchFollowedEsef({ db, fetchImpl: async () => { throw new Error('must not be asked'); }, timeoutMs: 10 }) } });
  const first = await service.fetchFundamentals(); assert.deepEqual([first.written, first.downloads, first.degraded, first.sourcesDown], [3, 3, false, []]);
  const rows = db.prepare('SELECT period, date_publication, revenue, eps, ebit_margin_pct, fcf, net_debt, source FROM earnings ORDER BY period DESC').all().map((row) => ({ ...row }));
  assert.deepEqual(rows[0], { period: 'FY2025', date_publication: '2026-03-31', revenue: 312747000, eps: 1.72, ebit_margin_pct: 10, fcf: 15000000, net_debt: 30000000, source: 'live:esef:EUR:DILA-x_20260331' }); assert.deepEqual(rows.map((row) => row.period), ['FY2025', 'FY2024', 'FY2023']); assert.equal(publisherOf(rows[0].source), 'info-financiere.gouv.fr'); assert.equal(publisherOf('live:esef:EUR:529900S21EQ1BO4ESM68-2025'), 'filings.xbrl.org');
  const second = await service.fetchFundamentals(); assert.deepEqual([second.written, second.downloads, second.skipped], [0, 0, 3]); assert.equal(source.asked.files.length, 3);
});

test('A year without figures in its latest version is read in another one, and not again the next day', async (t) => {
  const db = followed([['TFF.PA', LEI]]); t.after(() => db.close());
  const source = archive({ [LEI]: [listed('2026-04-20'), listed('2026-03-31')] }, { '2026-04-20.zip': packed('<html>only words</html>'), '2026-03-31.zip': packed(report(2025)) });
  const result = await collect(db, source); assert.deepEqual([result.downloads, result.rows.length, result.rows[0].date_publication], [2, 1, '2026-03-31']); await collect(db, source); assert.deepEqual(source.asked.files, ['2026-04-20.zip', '2026-03-31.zip', '2026-03-31.zip'], 'the empty one is remembered; the other was not stored by this test');
});

test('Accounts of another company, a cut file, an archive that answers nobody', async (t) => {
  const db = followed([['A.PA', LEI], ['B.PA', OTHER]]); t.after(() => db.close());
  const wrong = archive({ [LEI]: [listed('2026-03-31')], [OTHER]: [] }, { '2026-03-31.zip': packed(report(2025, '', { lei: OTHER })) }); assert.deepEqual((await collect(db, wrong)).rows, []);
  const cut = archive({ [LEI]: [listed('2025-03-31')], [OTHER]: [] }, { '2025-03-31.zip': packed(report(2024)).subarray(0, 300) }); assert.deepEqual((await collect(db, cut)).failed, ['A.PA:2025-03-31']); assert.equal((await collect(db, cut)).downloads, 1, 'tried again'); await assert.rejects(collect(db, archive({}, {})), /answered for no company/);
});

test('Earnings per share that cannot be right are left out', async (t) => {
  const db = followed([['TFF.PA', LEI]]); t.after(() => db.close()); db.prepare("INSERT INTO quotes_daily (id, ticker, date, open, high, low, close, volume, source, created, updated) VALUES ('q', 'TFF.PA', '2026-03-30', 40, 40, 40, 40, 1, 'live:test', '2026-03-30', '2026-03-30')").run();
  const eps = async (text, options, more = '') => { const page = report(2025, more).replace(/<td><ix:nonFraction name="ifrs-full:BasicEarningsLossPerShare"[\s\S]*?<\/td>/, figure('BasicEarningsLossPerShare', 'Y', text, { unit: 'PS', ...options })); return (await collect(db, archive({ [LEI]: [listed('2026-03-31')] }, { '2026-03-31.zip': packed(page) }))).rows[0].eps; };
  const exact = { scale: 0, more: 'decimals="2"' }; const own = figure('ProfitLossAttributableToOwnersOfParent', 'Y', '1 720') + figure('WeightedAverageShares', 'Y', '1 000 000', { unit: 'N', scale: 0 });
  assert.equal(await eps('1,72', exact), 1.72); assert.equal(await eps('1,72', { scale: 3 }), null, 'to the nearest thousand, for a share'); assert.equal(await eps('0,818', { ...exact, format: 'ixt:num-dot-decimal' }), null, '818 euros, for a share that is worth 40'); assert.equal(await eps('1,72', exact, own), 1.72, 'the profit over the number of shares agrees'); assert.equal(await eps('17,2', exact, own), null, 'it does not'); assert.equal(await eps('1,72', { ...exact, unit: 'EUR' }), 1.72, 'tagged in euros instead of euros per share');
});
