/** The weekly report is kept in English and read in the language of the page. A sentence added to the report without its French fails here. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWeeklyReport } from '../src/engine/weeklyReport.js';
import { readableReport } from '../src/engine/weeklyReportReading.js';
import { seedDatabase } from '../src/db/seed.js';
import { seedDemoShowcase } from '../src/db/demoShowcase.js';
import { AMF_SOURCE, frenchTitles } from '../src/ingestion/amf.js';
import { addCompany, addSeries, freshDb, sessions } from './helpers/market-fixture.js';

/** What is left in English once the words written by others, the names and the identifiers are put aside. */
const english = (text) => text.split('\n').filter((line) => /\b(?:the|with|from|of|is|are|and|not|no|this|that|recorded|which|by|for|to|has|have|been|was|missing|provided|available|source:|dated|price|stale|demo|forecast|review|earnings|payment|announcement|dividend of|global)\b/i.test(line.replace(/«[^»]*»|\[\[[^\]]*\]\]|\*\*[^*]*\*\*(?= :)|\(source : [^)]*\)|source : [^;]*?(?=[;)]|\. |\.$)/g, '')));
/** Figures that kept their English point. */
const points = (text) => text.replace(/^#.*$/gm, '').match(/\d\.\d+ (?:%|[A-Z]{3}\b|billion|million)/g) ?? [];
const report = async (db, options = {}) => (await generateWeeklyReport(db, null, { now: new Date('2026-12-23T10:00:00Z'), ...options })).markdown;
const french = (markdown, titles) => readableReport(markdown, { language: 'fr-FR', titles });

test('No sentence of the frame is left in English, with much, little or nothing to say', async (t) => {
  const empty = freshDb(); t.after(() => empty.close()); empty.exec('DELETE FROM companies'); const nothing = french(await report(empty)); assert.deepEqual(english(nothing), []); assert.match(nothing, /Aucune société suivie ; Aucune prévision ouverte enregistrée/);
  const db = freshDb(); t.after(() => db.close()); db.exec('DELETE FROM companies'); addCompany(db, 'A.PA', { sector: 'Luxe' }); addCompany(db, 'B.PA'); addSeries(db, 'A.PA', sessions(30, '2026-12-22'), { price: 1200 }); addSeries(db, 'B.PA', sessions(30, '2026-11-02'));
  const at = '2026-12-20T08:00:00Z'; const put = (table, values) => {
    const needed = db.prepare(`PRAGMA table_info(${table})`).all().filter((c) => c.notnull && c.dflt_value === null && !Object.hasOwn(values, c.name)); const row = { ...values, ...Object.fromEntries(needed.map((c) => [c.name, c.name.endsWith('_json') ? '[]' : c.type === 'TEXT' ? 'x' : 1])) };
    db.prepare(`INSERT INTO ${table} (${Object.keys(row).join()}) VALUES (${Object.keys(row).map(() => '?').join()})`).run(...Object.values(row));
  };
  put('forecasts', { id: 'fc_1', ticker: 'A.PA', issued_at: at, horizon: '3M', target_date: '2027-03-20', p10: 900.5, p50: 1210.25, p90: 1500, confidence: 0.51, reference_price: 1200, status: 'open', created: at, updated: at });
  put('recommendations', { id: 'reco_1', ticker: 'A.PA', forecast_id: 'fc_1', action: 'surveiller', conviction: 0.51, invalidation_level: 'Close < 900.5 EUR (2 consecutive sessions)', review_date: '2027-01-15', risks_json: JSON.stringify([{ description: 'Close below P10 (900.5 EUR) at the 3M horizon', probability: 0.1, impact: 'fort' }, { description: 'Zz' }]), status: 'en_cours', created: at, updated: at });
  put('lessons', { id: 'l', date: '2026-12-21', ticker: null, description: 'Nothing.', policy_change: 'none', created: at, updated: at });
  put('earnings', { id: 'e', ticker: 'A.PA', period: '2026-H1', date_publication: '2026-10-29', revenue: 16_400_000_000, fcf: -214_050_000, ebit_margin_pct: 10.6, source: 'live:esef:EUR:DILA-x', created: at, updated: at }); put('earnings', { id: 'e2', ticker: 'B.PA', period: 'FY2025', date_publication: '2026-10-29', revenue: 950_000, fcf: 0, source: 'import:file', created: at, updated: at });
  put('dividends', { id: 'd', ticker: 'A.PA', fiscal_year: 2026, label: 'x', amount: 5.5, currency: 'EUR', ex_date: '2026-12-28', pay_date: '2026-12-30', status: 'estimated', source: 'live:yahoo-dividends', created: at, updated: at });
  for (const [id, title, language] of [['1', 'A achète B', 'Français'], ['2', 'A to buy the whole of B', 'Anglais']]) put('regulatory_publications', { id, source: AMF_SOURCE, ticker: 'A.PA', issuer_name: 'X', title, type_code: '001002', published_date: '2026-12-22', published_at_raw: '2026-12-22T07:00:00+00:00', language, retrieved_at: at, created: at, updated: at });
  const kept = await report(db, { sourcesHealth: { mode: 'local', sourcesDown: ['macro_ecb', 'macro_oecd', 'quotes_primary', 'news_rss_1'], sourcesUnverified: ['bls'], sourcesDisabled: ['quotes_fmp', 'news_fmp'] } }); const text = french(kept, frenchTitles(db, { from: '2026-12-13', to: '2026-12-23' })); assert.deepEqual([english(text), points(text)], [[], []]);
  assert.match(text, /chiffre d’affaires 16,4 milliards EUR, marge opérationnelle 10,6 %, flux de trésorerie disponible -214,1 millions EUR, objectifs « non communiqués »/); assert.match(text, /Dernier dividende enregistré : 5,5 EUR, état : estimé, source : Yahoo Finance\. Détachement : 2026-12-28/);
  assert.match(text, /- 2026-12-28 — Détachement, dividende de A\.PA : 5,5 EUR \(état : estimé, source : Yahoo Finance\)\./); assert.match(text, /- 2026-12-22 — \*\*A\.PA\*\* : A achète B\n/); assert.match(text, /Communiqués officiels de la semaine : « A achète B », le 2026-12-22 \(source : AMF\)\./); assert.match(text, /### 3\.1 A\.PA — .+ \(Luxe\)/); assert.match(text, /Sources en difficulté : ECB, OECD, première source des cours, fil d’actualités 1 ; Collecte en ligne coupée/); assert.match(text, /Sources facultatives non configurées : FMP\./);
  assert.match(text, /donne P10 900,5, P50 1210,25 et P90 1500 EUR, avec une confiance de 0,51/); assert.match(text, /La recommandation enregistrée est « Surveiller »[^;]+; elle est remise en cause par : Clôture sous 900,5 EUR \(2 séances de suite\)\. Prochain examen le 2027-01-15\./); assert.match(text, /\*\*A\.PA\*\* : Clôture sous P10 \(900,5 EUR\) [^;]+; probabilité selon le modèle : 10 % ; impact : fort/); assert.match(text, /\*\*A\.PA\*\* : Zz ; probabilité selon le modèle : non précisée ; impact : non précisé/); assert.match(text, /- 2026-12-21 — général : /);
  assert.match(text, /\*\*Créé le :\*\* 2026-12-23 10:00 UTC\n/);
  assert.match(kept, /source live:yahoo-dividends/, 'what is kept does not change'); assert.match(readableReport(kept, { language: 'en' }), /source Yahoo Finance\. Ex-dividend date/); assert.match(readableReport(kept), /A to buy the whole of B/);
});

test('The demo, with its forecasts, recommendations, strategies, lessons and risks', async (t) => {
  const db = freshDb(); t.after(() => db.close()); seedDatabase(db); await seedDemoShowcase(db); const kept = await report(db, { now: new Date() }); const text = french(kept);
  assert.deepEqual([english(text), points(text)], [[], []]); assert.equal(text.split('\n').length, kept.split('\n').length, 'line for line'); assert.equal((text.match(/^## /gm) ?? []).length, 9); assert.match(text, /\| Titre \| Société \| Action enregistrée \|/);
});

test('A sentence that is not known, or a report written by somebody else, stays as it is', () => {
  assert.equal(french('Something else. No dividend known as of the report date is available in the database.'), 'Something else. Aucun dividende connu à la date du rapport n’est enregistré.'); assert.equal(french('| a | b |\n|---|---|'), '| a | b |\n|---|---|'); assert.equal(french(null), ''); assert.equal(french('- '), '- ');
});
