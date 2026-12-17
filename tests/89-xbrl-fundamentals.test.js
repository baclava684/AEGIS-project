import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  parseEsefIndex, selectEsefFilings, extractEsefFundamentals, fetchEsefFundamentals,
  extractSecFundamentals, fetchSecFundamentals, parseXbrlJsonPeriod, fetchTextCapped,
} from '../src/ingestion/xbrlFundamentals.js';
import { normalizeEarnings } from '../src/ingestion/live.js';

const readJson = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
// Extrait RÉEL réduit (faits numériques utiles + quelques faits dimensionnels réels) du xBRL-JSON
// ESEF TotalEnergies FY2025, version FR (filings.xbrl.org, …/ESEF/FR/0/529900S21EQ1BO4ESM68-2025-12-31-1-fr.json),
// relevé le 2026-12-16. Le fichier complet pèse ~21,6 Mo.
const TTE_FACTS = readJson('esef-totalenergies-fy2025-extract.json');
// Réponse RÉELLE de l'index JSON:API filings.xbrl.org pour le LEI 529900S21EQ1BO4ESM68 (reformatée), relevée le 2026-12-16.
const TTE_INDEX = readJson('esef-index-totalenergies.json');
// Fixture SYNTHÉTIQUE au format companyfacts documenté par la SEC (aucune donnée réelle : pas de contact SEC disponible).
const SEC_FACTS = readJson('sec-companyfacts-synthetic.json');

const LEI = '529900S21EQ1BO4ESM68';
const FY = '2025-01-01T00:00:00/2026-01-01T00:00:00';
const ENTITY = `scheme:${LEI}`;
const clone = (o) => JSON.parse(JSON.stringify(o));
const addFact = (doc, id, concept, value, { period = FY, unit = 'iso4217:USD', decimals = -6, ...dims } = {}) => {
  doc.facts[id] = { value: String(value), decimals, dimensions: { concept, entity: ENTITY, period, unit, ...dims } };
  return doc;
};
const extractFy2025 = (doc) => extractEsefFundamentals(doc, {
  ticker: 'tte.pa', periodEnd: '2025-12-31', publishedDate: '2026-03-27', lei: LEI, filingId: `${LEI}-2025-12-31-ESEF-FR-0`,
});

test('xBRL-JSON : fin de période exclusive à minuit convertie en date de clôture inclusive', () => {
  assert.deepEqual(parseXbrlJsonPeriod(FY), { type: 'duration', start: '2025-01-01', end: '2025-12-31', days: 365 });
  assert.deepEqual(parseXbrlJsonPeriod('2026-01-01T00:00:00'), { type: 'instant', end: '2025-12-31' });
  assert.deepEqual(parseXbrlJsonPeriod('2025-12-31'), { type: 'instant', end: '2025-12-31' });
  assert.equal(parseXbrlJsonPeriod('2026-02-30T00:00:00'), null);
  assert.equal(parseXbrlJsonPeriod('2026-01-01/2025-01-01'), null);
});

test('ESEF réel TotalEnergies FY2025 : valeurs exactes du dépôt, en USD, sans mise à l’échelle', () => {
  const row = extractFy2025(TTE_FACTS);
  assert.deepEqual(row, {
    id: 'earn_TTE.PA_FY2025',
    ticker: 'TTE.PA',
    period: 'FY2025',
    date_publication: '2026-03-27',
    revenue: 201196000000, // ifrs-full:RevenueFromContractsWithCustomers (ifrs-full:Revenue non taggé)
    revenue_est: null,
    eps: 5.84, // ifrs-full:BasicEarningsLossPerShare, unité iso4217:USD/xbrli:shares
    eps_est: null,
    guidance: null,
    // Flux opérationnel présent (27 343 M$) mais capex uniquement en extension `tot:` => FCF inconnu, pas 27 343 M$.
    fcf: null,
    // Dette courante taggée (12 038 M$) mais part non courante en `LongtermBorrowings` (ambigu) => null.
    net_debt: null,
    per: null,
    ebit_margin_pct: null, // ifrs-full:ProfitLossFromOperatingActivities non taggé par TotalEnergies
    source: `live:esef:USD:${LEI}-2025-12-31-ESEF-FR-0`,
  });
  // La ligne reste acceptée par le normaliseur existant de la table earnings.
  assert.deepEqual(normalizeEarnings([row]), [row]);
});

test('ESEF réel : les comparatifs N-1 du même dépôt donnent FY2024 (valeurs réelles)', () => {
  const row = extractEsefFundamentals(TTE_FACTS, { ticker: 'TTE.PA', periodEnd: '2024-12-31', publishedDate: '2025-03-31' });
  assert.equal(row.period, 'FY2024');
  assert.equal(row.revenue, 214550000000);
  assert.equal(row.eps, 6.74);
  assert.equal(row.source, 'live:esef:USD');
});

test('ESEF : les faits dimensionnels (segments, composantes de capitaux propres) sont ignorés', () => {
  const doc = clone(TTE_FACTS);
  // Le fixture réel contient des faits ProfitLoss portant ifrs-full:ComponentsOfEquityAxis ; on ajoute un Revenue par segment.
  addFact(doc, 'seg_rev', 'ifrs-full:Revenue', 999000000000, { 'ifrs-full:SegmentsAxis': 'tot:IntegratedGasMember' });
  addFact(doc, 'seg_op', 'ifrs-full:ProfitLossFromOperatingActivities', 50000000000, { 'ifrs-full:SegmentsAxis': 'tot:IntegratedGasMember' });
  const row = extractFy2025(doc);
  assert.equal(row.revenue, 201196000000);
  assert.equal(row.ebit_margin_pct, null);
});

test('ESEF : devise étrangère jamais convertie ni mélangée ; devise portée par la source', () => {
  // Le fixture réel contient un dividende par action en EUR (TotalEnergies publie en USD) : ignoré.
  const doc = clone(TTE_FACTS);
  addFact(doc, 'op_eur', 'ifrs-full:ProfitLossFromOperatingActivities', 20000000000, { unit: 'iso4217:EUR' });
  assert.equal(extractFy2025(doc).ebit_margin_pct, null);
  assert.equal(extractFy2025(doc).source.split(':')[2], 'USD');

  const eur = { documentInfo: {}, facts: {} };
  addFact(eur, 'r', 'ifrs-full:Revenue', 1000000, { unit: 'iso4217:EUR' });
  addFact(eur, 'e', 'ifrs-full:BasicEarningsLossPerShare', 1.25, { unit: 'iso4217:EUR/xbrli:shares', decimals: 2 });
  addFact(eur, 'o', 'ifrs-full:ProfitLossFromOperatingActivities', 123456, { unit: 'iso4217:EUR' });
  const row = extractEsefFundamentals(eur, { ticker: 'X.PA', periodEnd: '2025-12-31', publishedDate: '2026-03-01' });
  assert.equal(row.source, 'live:esef:EUR');
  assert.equal(row.revenue, 1000000);
  assert.equal(row.eps, 1.25);
  assert.equal(row.ebit_margin_pct, 12.35);
});

test('ESEF : FCF et dette nette calculés uniquement à partir de concepts IFRS sûrs', () => {
  const doc = clone(TTE_FACTS);
  addFact(doc, 'ppe', 'ifrs-full:PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities', 10000000000);
  addFact(doc, 'int', 'ifrs-full:PurchaseOfIntangibleAssetsClassifiedAsInvestingActivities', 500000000);
  addFact(doc, 'ncb', 'ifrs-full:NoncurrentPortionOfNoncurrentBorrowings', 48995000000, { period: '2026-01-01T00:00:00' });
  const row = extractFy2025(doc);
  assert.equal(row.fcf, 27343000000 - 10000000000 - 500000000);
  // 12 038 (courant, réel) + 48 995 (non courant) − 26 202 (trésorerie, réelle) = 34 831 M$.
  assert.equal(row.net_debt, 34831000000);

  const negative = clone(doc);
  addFact(negative, 'ppe', 'ifrs-full:PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities', -10000000000);
  assert.equal(extractFy2025(negative).fcf, null, 'signe de capex ambigu => inconnu');
});

test('ESEF : concepts absents => null, jamais 0 ; aucun fait utile => pas de ligne', () => {
  const doc = { documentInfo: {}, facts: {} };
  addFact(doc, 'r', 'ifrs-full:Revenue', 5000000);
  const row = extractEsefFundamentals(doc, { ticker: 'ABC.PA', periodEnd: '2025-12-31', publishedDate: '2026-04-01' });
  assert.equal(row.revenue, 5000000);
  for (const k of ['eps', 'fcf', 'net_debt', 'ebit_margin_pct', 'revenue_est', 'eps_est', 'per', 'guidance']) assert.equal(row[k], null, k);
  assert.equal(extractEsefFundamentals({ facts: {} }, { ticker: 'ABC.PA', periodEnd: '2025-12-31', publishedDate: '2026-04-01' }), null);
  // Doublons incohérents : la valeur est inconnue plutôt que choisie arbitrairement.
  addFact(doc, 'r2', 'ifrs-full:Revenue', 6000000);
  assert.equal(extractEsefFundamentals(doc, { ticker: 'ABC.PA', periodEnd: '2025-12-31', publishedDate: '2026-04-01' }), null);
  // Doublon cohérent à la précision déclarée : conservé.
  const ok = { documentInfo: {}, facts: {} };
  addFact(ok, 'a', 'ifrs-full:Revenue', 5000000, { decimals: -6 });
  addFact(ok, 'b', 'ifrs-full:Revenue', 5000123, { decimals: 0 });
  assert.equal(extractEsefFundamentals(ok, { ticker: 'ABC.PA', periodEnd: '2025-12-31', publishedDate: '2026-04-01' }).revenue, 5000123);
});

test('ESEF : point-in-time — jamais de date antérieure à la clôture ni de date manquante', () => {
  assert.equal(extractEsefFundamentals(TTE_FACTS, { ticker: 'TTE.PA', periodEnd: '2025-12-31', publishedDate: '2025-12-31' }).date_publication, '2025-12-31');
  assert.equal(extractEsefFundamentals(TTE_FACTS, { ticker: 'TTE.PA', periodEnd: '2025-12-31', publishedDate: '2025-06-30' }), null);
  assert.equal(extractEsefFundamentals(TTE_FACTS, { ticker: 'TTE.PA', periodEnd: '2025-12-31', publishedDate: null }), null);
  // Fait d'une autre entité (LEI différent) ignoré quand le LEI est fourni.
  assert.equal(extractEsefFundamentals(TTE_FACTS, { ticker: 'TTE.PA', periodEnd: '2025-12-31', publishedDate: '2026-03-27', lei: 'AAAAAAAAAAAAAAAAAA00' }), null);
});

test('Index ESEF réel : doublons FR/GB résolus de façon déterministe, date publique la plus ancienne', () => {
  const filings = parseEsefIndex(TTE_INDEX);
  assert.equal(filings.length, 8);
  const selected = selectEsefFilings(filings);
  assert.deepEqual(selected.map((f) => [f.periodEnd, f.fxoId, f.publishedDate, f.duplicates]), [
    // FR (published 2026-03-27) plus ancien que GB (indexé le 2026-04-07, published null).
    ['2025-12-31', `${LEI}-2025-12-31-ESEF-FR-0`, '2026-03-27', 2],
    ['2024-12-31', `${LEI}-2024-12-31-ESEF-FR-0`, '2025-03-31', 2],
    // Aucun `published` : date d'indexation la plus ancienne (GB, 2024-04-02 11:37).
    ['2023-12-31', `${LEI}-2023-12-31-ESEF-FR-0`, '2024-04-02', 2],
    ['2022-12-31', `${LEI}-2022-12-31-ESEF-FR-0`, '2023-03-28', 2],
  ]);
  assert.equal(selected[0].jsonUrl, `/${LEI}/2025-12-31/ESEF/FR/0/${LEI}-2025-12-31-1-fr.json`);
  // Ordre d'entrée sans effet ; un dépôt en erreur cède la place même s'il est plus récent.
  assert.deepEqual(selectEsefFilings([...filings].reverse()), selected);
  const withError = filings.map((f) => (f.country === 'FR' ? { ...f, errorCount: 3 } : f));
  assert.equal(selectEsefFilings(withError)[0].country, 'GB');
  assert.equal(selectEsefFilings(withError)[0].publishedDate, '2026-03-27');
});

test('Index ESEF : chemins absolus ou traversants rejetés, réponse non JSON:API refusée', () => {
  const rows = parseEsefIndex({ data: [
    { id: '1', attributes: { period_end: '2025-12-31', json_url: 'https://evil.example/x.json', date_added: '2026-01-01' } },
    { id: '2', attributes: { period_end: '2025-12-31', json_url: '//evil.example/x.json', date_added: '2026-01-01' } },
    { id: '3', attributes: { period_end: '2025-12-31', json_url: '/a/../../x.json', date_added: '2026-01-01' } },
    { id: '4', attributes: { period_end: 'bad', json_url: '/a/x.json', date_added: '2026-01-01' } },
    { id: '5', attributes: { period_end: '2025-12-31', json_url: '/a/x.json', date_added: '2026-01-02 10:00:00' } },
  ] });
  assert.deepEqual(rows.map((r) => r.id), ['5']);
  assert.throws(() => parseEsefIndex('<html>'), /JSON invalide/);
  assert.throws(() => parseEsefIndex({ errors: [] }), /data/);
});

test('fetchEsefFundamentals : requêtes séquentielles, dépôt illisible ignoré, tout en échec => erreur', async () => {
  const calls = [];
  const warnings = [];
  const fetchText = async (url, opts) => {
    calls.push(url);
    assert.ok(opts.maxBytes > 0 && opts.timeoutMs > 0);
    if (url.startsWith('https://filings.xbrl.org/api/filings?')) return JSON.stringify(TTE_INDEX);
    if (url.endsWith('-2025-12-31-1-fr.json')) return JSON.stringify(TTE_FACTS);
    throw new Error('HTTP 404 de la source');
  };
  const rows = await fetchEsefFundamentals({
    lei: LEI, ticker: 'TTE.PA', fetchText, maxFilings: 2, wait: async () => {}, logger: { warn: (m, c) => warnings.push([m, c]) },
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].period, 'FY2025');
  assert.equal(rows[0].revenue, 201196000000);
  assert.equal(calls.length, 3);
  assert.ok(decodeURIComponent(calls[0]).includes(`"val":"${LEI}"`));
  assert.equal(warnings.length, 1);

  await assert.rejects(fetchEsefFundamentals({
    lei: LEI, ticker: 'TTE.PA', wait: async () => {},
    fetchText: async (url) => (url.includes('/api/filings') ? JSON.stringify(TTE_INDEX) : Promise.reject(new Error('Timeout'))),
  }), /Aucun dépôt ESEF lisible/);
  await assert.rejects(fetchEsefFundamentals({ lei: 'pas-un-lei', ticker: 'X' }), /LEI invalide/);
  // Garde de taille même si le fetchText injecté n'en applique pas.
  await assert.rejects(fetchEsefFundamentals({ lei: LEI, ticker: 'X', maxBytes: 100, fetchText: async () => 'x'.repeat(101) }), /trop volumineuse/);
});

test('fetchTextCapped : plafond de taille (déclaré ou lu en flux) et redirections refusées', async () => {
  let seen = null;
  const big = async (url, init) => { seen = init; return new Response('x'.repeat(2048)); };
  await assert.rejects(fetchTextCapped('https://filings.xbrl.org/x.json', { fetchImpl: big, maxBytes: 1024 }), /trop volumineuse/);
  assert.equal(seen.redirect, 'error');
  const declared = async () => new Response('{}', { headers: { 'content-length': '999999999' } });
  await assert.rejects(fetchTextCapped('https://filings.xbrl.org/x.json', { fetchImpl: declared, maxBytes: 1024 }), /trop volumineuse/);
  assert.equal(await fetchTextCapped('https://x.test/', { fetchImpl: async () => new Response('{"a":1}') }), '{"a":1}');
  await assert.rejects(fetchTextCapped('https://x.test/', { fetchImpl: async () => new Response('', { status: 403 }) }), /HTTP 403/);
});

test('SEC (fixture synthétique) : 10-K => FY, 10-Q => trimestre isolé, cumuls YTD et comparatifs ignorés', () => {
  const rows = extractSecFundamentals(SEC_FACTS, { ticker: 'synt' });
  assert.deepEqual(rows.map((r) => r.period), ['Q3-2025', 'FY2024', 'FY2023']);
  const [q3, fy24, fy23] = rows;
  assert.deepEqual(q3, {
    id: 'earn_SYNT_Q3-2025', ticker: 'SYNT', period: 'Q3-2025', date_publication: '2025-10-30',
    revenue: 300000000, // 3 mois, pas le cumul 9 mois (850 M)
    revenue_est: null, eps: 0.8, eps_est: null, guidance: null,
    fcf: null, // flux de trésorerie 10-Q uniquement en cumul 9 mois : pas de trimestre isolé => inconnu
    net_debt: null, per: null, ebit_margin_pct: 20, source: 'live:sec:USD:0009999999-25-000030',
  });
  assert.equal(fy24.revenue, 1000000000);
  assert.equal(fy24.eps, 2.5);
  assert.equal(fy24.fcf, 250000000);
  assert.equal(fy24.ebit_margin_pct, 20);
  // 10-K/A sans changement de valeur : la date reste celle du 10-K initial.
  assert.equal(fy24.date_publication, '2025-02-10');
  // 10-K/A corrigeant le chiffre d'affaires : valeur corrigée datée à l'amendement ;
  // le comparatif (900 M) du 10-K suivant n'écrase pas la correction.
  assert.equal(fy23.revenue, 905000000);
  assert.equal(fy23.date_publication, '2024-06-01');
  assert.equal(fy23.eps, null);
  assert.deepEqual(normalizeEarnings(rows), rows);
});

test('SEC : contact obligatoire, jamais inventé ; CIK normalisé sur 10 chiffres', async () => {
  let called = false;
  const fetchText = async () => { called = true; return JSON.stringify(SEC_FACTS); };
  await assert.rejects(fetchSecFundamentals({ cik: '320193', ticker: 'X', fetchText }), /contact SEC manquant/);
  await assert.rejects(fetchSecFundamentals({ cik: '320193', ticker: 'X', contact: '   ', fetchText }), /contact SEC manquant/);
  await assert.rejects(fetchSecFundamentals({ cik: '320193', ticker: 'X', contact: 'personne', fetchText }), /contact SEC invalide/);
  assert.equal(called, false);

  let seen = null;
  const rows = await fetchSecFundamentals({
    cik: '320193', ticker: 'synt', contact: 'ops@example.org',
    fetchText: async (url, opts) => { seen = { url, opts }; return JSON.stringify(SEC_FACTS); },
  });
  assert.equal(seen.url, 'https://data.sec.gov/api/xbrl/companyfacts/CIK0000320193.json');
  assert.equal(seen.opts.headers['User-Agent'], 'Meridien/1.0 ops@example.org');
  assert.equal(rows.length, 3);
  await assert.rejects(fetchSecFundamentals({ cik: 'abc', ticker: 'X', contact: 'ops@example.org', fetchText }), /CIK SEC invalide/);
  assert.throws(() => extractSecFundamentals({ facts: {} }, { ticker: 'X' }), /us-gaap/);
});
