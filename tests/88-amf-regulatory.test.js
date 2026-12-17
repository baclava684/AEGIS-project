import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { IngestionService } from '../src/ingestion/connectors.js';
import { createLiveAdapters, fetchText } from '../src/ingestion/live.js';
import {
  amfRecordsUrl, fetchAmfPublications, listRegulatoryPublications, normalizeAmfRecord, parseAmfPage, persistRegulatoryPublications,
} from '../src/ingestion/amf.js';
import { classifyTestResponse } from '../src/ingestion/providerRegistry.js';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';

const logger = { info() {}, warn() {}, error() {} };
// Réponse réelle de l'API Explore v2.1 (flux-amf-new-prod, ISIN LVMH + TotalEnergies), relevée le 2026-12-16.
const REAL = fs.readFileSync(new URL('./fixtures/amf-info-financiere-records.json', import.meta.url), 'utf8');
const TICKERS = new Map([['FR0000121014', 'MC.PA'], ['FR0000120271', 'TTE.PA']]);
const BASE = 'https://www.info-financiere.gouv.fr/api/explore/v2.1';

test('AMF : la page réelle est normalisée avec provenance, licence et lien DILA', () => {
  const page = parseAmfPage(REAL, { retrievedAt: '2026-12-16T12:00:00.000Z', tickerByIsin: TICKERS });
  assert.equal(page.total, 12);
  assert.equal(page.received, 4);
  assert.equal(page.records.length, 4);
  for (const r of page.records) {
    assert.match(r.id, /^\d+_\d{8}$/);
    assert.ok(['MC.PA', 'TTE.PA'].includes(r.ticker));
    assert.match(r.published_date, /^2026-12-\d{2}$/);
    assert.match(r.published_at_raw, /timezone_uin_dat_amf=/, 'horodatage brut et fuseau déclaré conservés');
    assert.match(r.document_url, /^https:\/\/fr\.ftp\.opendatasoft\.com\/datadila\/INFOFI\//);
    assert.equal(r.licence, 'Licence Ouverte 2.0 (Etalab)');
    assert.ok(r.type_label_fr && r.subtype_label_fr && r.title);
    assert.ok(Array.isArray(r.subtype_codes) && r.subtype_codes.length >= 1);
  }
});

test('AMF : enregistrements incomplets ou liens hors DILA jamais complétés par défaut', () => {
  const raw = JSON.parse(REAL).results[0];
  assert.equal(normalizeAmfRecord({ ...raw, uin_idt_uin: null }), null);
  assert.equal(normalizeAmfRecord({ ...raw, informationdeposee_inf_tit_inf: '  ' }), null);
  assert.equal(normalizeAmfRecord({ ...raw, uin_dat_amf: 'hier' }), null);
  const odd = normalizeAmfRecord({ ...raw, url_de_recuperation: 'http://evil.example/x.pdf', identificationsociete_iso_cd_isi: 'XX', identificationsociete_iso_cd_lei: 'short' });
  assert.equal(odd.document_url, null);
  assert.equal(odd.isin, null);
  assert.equal(odd.ticker, null, 'ticker uniquement par correspondance ISIN');
  assert.equal(odd.lei, null);
  assert.throws(() => parseAmfPage('<html>'));
  assert.throws(() => parseAmfPage({ results: 'x' }));
  assert.equal(classifyTestResponse('amf', { status: 200, text: REAL }), 'ok');
  assert.equal(classifyTestResponse('amf', { status: 200, text: '{"total_count":0,"results":[]}' }), 'unexpected_response');
});

test('AMF : URL bornée (ISIN validés, date, tri, pagination)', () => {
  const url = new URL(amfRecordsUrl(`${BASE}/`, { isins: ['FR0000121014', 'bad', 'FR0000121014'], sinceDate: '2026-11-16', offset: 100 }));
  assert.equal(url.pathname, '/api/explore/v2.1/catalog/datasets/flux-amf-new-prod/records');
  assert.equal(url.searchParams.get('where'), 'identificationsociete_iso_cd_isi IN ("FR0000121014") AND uin_dat_amf >= date\'2026-11-16\'');
  assert.equal(url.searchParams.get('limit'), '100');
  assert.equal(url.searchParams.get('offset'), '100');
  assert.throws(() => amfRecordsUrl(BASE, { isins: ['bad'], sinceDate: '2026-11-16' }));
  assert.throws(() => amfRecordsUrl(BASE, { isins: ['FR0000121014'], sinceDate: '16/11/2026' }));
});

test('AMF : pagination jusqu’au total, puis arrêt', async () => {
  const one = JSON.parse(REAL).results[0];
  const pageOf = (n, offset) => JSON.stringify({ total_count: 150, results: Array.from({ length: n }, (_, i) => ({ ...one, uin_idt_uin: `9${offset + i}_20261216` })) });
  const offsets = [];
  const fetchImpl = async (url) => {
    const offset = Number(new URL(url).searchParams.get('offset'));
    offsets.push(offset);
    return new Response(pageOf(offset === 0 ? 100 : 50, offset), { status: 200 });
  };
  const out = await fetchAmfPublications({ baseUrl: BASE, isins: ['FR0000121014'], sinceDate: '2026-11-16', fetchText, fetchImpl, timeoutMs: 2000, tickerByIsin: TICKERS });
  assert.deepEqual(offsets, [0, 100]);
  assert.equal(out.records.length, 150);
  assert.equal(out.truncated, false);
});

test('AMF : ingestion live idempotente, filtrée par ISIN suivis, lecture API paginée', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-amf-'));
  const ctx = await createAppContext({
    startScheduler: false, silentLogs: true, skipBootstrapSync: true, skipRecovery: true,
    configOverrides: {
      dbPath: path.join(tmp, 'amf.db'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backups'),
      sessionSecret: 'test-secret-amf', enableLiveFetch: false, enableLlm: false, enableScheduler: false,
    },
  });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    // Hors mode live : aucune publication fictive.
    const local = await ctx.ingestion.fetchRegulatory();
    assert.equal(local.items.length, 0);
    assert.equal(local.local_only, true);
    assert.equal(local.degraded, false);
    let body = await (await fetch(`${base}/api/v1/regulatory-publications`)).json();
    assert.equal(body.meta.total, 0);

    const urls = [];
    const fetchImpl = async (url) => { urls.push(String(url)); return new Response(REAL, { status: 200 }); };
    const live = createLiveAdapters({ db: ctx.db, config: { ...ctx.config, amfInfoFinanciereUrl: BASE }, fetchImpl });
    const service = new IngestionService({ db: ctx.db, logger, adapters: { regulatory_amf: live.regulatory_amf } });
    const first = await service.fetchRegulatory();
    assert.equal(first.written, 4);
    assert.equal(first.degraded, false);
    const where = new URL(urls[0]).searchParams.get('where');
    const seededIsins = ctx.db.prepare("SELECT isin FROM companies WHERE isin IS NOT NULL AND isin <> ''").all().map((r) => r.isin);
    for (const isin of seededIsins) assert.ok(where.includes(`"${isin}"`), `ISIN suivi ${isin} interrogé`);
    await service.fetchRegulatory();
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM regulatory_publications').get().n, 4, 'relecture sans doublon');

    body = await (await fetch(`${base}/api/v1/regulatory-publications?ticker=mc.pa&limit=1`)).json();
    assert.equal(body.data.length, 1);
    assert.equal(body.data[0].ticker, 'MC.PA');
    assert.ok(body.meta.total >= 1);
    assert.match(body.meta.attribution, /AMF \/ DILA/);
    assert.equal((await fetch(`${base}/api/v1/regulatory-publications?ticker=%3Cx%3E`)).status, 400);
    assert.equal((await fetch(`${base}/api/v1/regulatory-publications?limit=0`)).status, 400);
    assert.equal(listRegulatoryPublications(ctx.db, { ticker: 'TTE.PA' }).data.every((r) => r.ticker === 'TTE.PA'), true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await ctx.close?.();
  }
});

test('AMF : source en échec → flux dégradé sans écriture ; désactivée → aucune requête', async () => {
  const db = openDatabase(':memory:'); migrateUp(db);
  try {
    let calls = 0;
    const failing = async () => { calls += 1; throw new Error('HTTP 503 de la source'); };
    const down = await new IngestionService({ db, logger, adapters: { regulatory_amf: failing } }).fetchRegulatory();
    assert.equal(down.degraded, true);
    assert.deepEqual(down.sourcesDown, ['regulatory_amf']);
    const off = await new IngestionService({ db, logger, enableLiveFetch: true, adapters: { regulatory_amf: failing }, configuredSources: { regulatory_amf: false } }).fetchRegulatory();
    assert.equal(off.disabled, true);
    assert.equal(calls, 1);
    assert.equal(persistRegulatoryPublications(db, [{ id: 'x', source: 'autre' }]), 0, 'source inconnue ignorée');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM regulatory_publications').get().n, 0);
  } finally { closeDatabase(db); }
});
