import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseForm4Xml, fetchForm4, configureSecContact, createInsiderAdapter } from '../src/ingestion/insider.js';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';
import { invokeMcpTool } from '../src/mcp/tools.js';

// Fixture synthétique de schéma : jamais présentée comme déclaration réelle.
const tx = (price = '12.50') => `<nonDerivativeTransaction>
  <transactionDate><value>2026-12-10</value></transactionDate>
  <transactionCoding><transactionCode>P</transactionCode></transactionCoding>
  <transactionAmounts><transactionShares><value>10</value><footnoteId id="F1"/></transactionShares>
  <transactionPricePerShare><value>${price}</value></transactionPricePerShare></transactionAmounts>
  <ownershipNature><directOrIndirectOwnership><value>D</value></directOrIndirectOwnership></ownershipNature>
</nonDerivativeTransaction>`;
const owner = (id = '0000000002') => `<reportingOwner><reportingOwnerId><rptOwnerCik>${id}</rptOwnerCik><rptOwnerName>Test &amp; Co</rptOwnerName></reportingOwnerId><reportingOwnerRelationship><isOfficer>true</isOfficer><officerTitle>CEO</officerTitle></reportingOwnerRelationship></reportingOwner>`;
const fixture = (transactions = tx(), owners = owner()) => `<ownershipDocument><issuer><issuerCik>0000000001</issuerCik><issuerName>Fixture Inc</issuerName><issuerTradingSymbol>TEST</issuerTradingSymbol></issuer>${owners}<nonDerivativeTable>${transactions}</nonDerivativeTable></ownershipDocument>`;
const context = { accessionNumber: '0000000001-26-000001', filingDate: '2026-12-11', filingUrl: 'https://www.sec.gov/Archives/fixture.xml' };

test('Form 4 : champs SEC réels, nombres, entités, dates distinctes et plan inconnu', () => {
  const [row] = parseForm4Xml(fixture(), context);
  assert.equal(row.reporting_owner_name, 'Test & Co');
  assert.equal(row.is_officer, 1);
  assert.equal(row.ownership_nature, 'Direct');
  assert.equal(row.shares, 10);
  assert.equal(row.total_value, 125);
  assert.equal(row.is_10b5_plan, null);
  assert.equal(row.transaction_date, '2026-12-10');
  assert.equal(row.filing_date, '2026-12-11');
  assert.equal(row.issuer_name, 'Fixture Inc');
  assert.equal(parseForm4Xml(fixture(tx('inconnu')), context)[0].price_per_share, null);
  assert.equal(parseForm4Xml(fixture(tx('0')), context)[0].total_value, 0);
  assert.equal(parseForm4Xml(fixture().replace('2026-12-10', '2026-02-30'), context).length, 0);
  assert.throws(() => parseForm4Xml('<!DOCTYPE x><ownershipDocument/>'), /Unsupported/);
  assert.throws(() => parseForm4Xml('<html/>'), /Missing/);
});

test('Form 4 : lignes identiques préservées, co-déclarants et dérivés séparés', () => {
  const xml = fixture(tx() + tx(), owner() + owner('0000000003')).replace('</ownershipDocument>', `<derivativeTable>${tx().replaceAll('nonDerivativeTransaction', 'derivativeTransaction')}</derivativeTable><aff10b5One>1</aff10b5One></ownershipDocument>`);
  const rows = parseForm4Xml(xml, context);
  assert.equal(rows.length, 6);
  assert.equal(new Set(rows.map((r) => `${r.reporting_owner_cik}:${r.transaction_index}`)).size, 6);
  assert.equal(rows[4].instrument_type, 'derivative');
  assert.equal(rows[0].is_10b5_plan, 1);
});

test('EDGAR : sélection ownership XML via index JSON, chemins sûrs, User-Agent et panne', async () => {
  configureSecContact('test@example.org');
  const urls = [];
  const result = await fetchForm4('1', context.accessionNumber, { fetchImpl: async (url, options) => {
    urls.push(url);
    assert.match(options.headers['User-Agent'], /test@example.org/);
    assert.equal(options.redirect, 'error');
    return new Response(url.endsWith('index.json') ? JSON.stringify({ directory: { item: [{ name: '../bad.xml' }, { name: 'form4.xml' }] } }) : fixture());
  } });
  assert.equal(urls.length, 2);
  assert.match(result.url, /\/1\/000000000126000001\/form4.xml$/);
  await assert.rejects(fetchForm4('1', context.accessionNumber, { fetchImpl: async () => ({ ok: false, status: 403 }) }), /HTTP 403/);
  configureSecContact('');
  await assert.rejects(fetchForm4('1', context.accessionNumber), /SEC_CONTACT_EMAIL/);
});

test('Insider : migration, persistance idempotente NULL, filtres API, validation, SPA et MCP protégé', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-insider-'));
  const ctx = await createAppContext({ startScheduler: false, skipSeed: true, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backups'), sessionSecret: 'test-only-secret' } });
  const server = createHttpServer(ctx);
  try {
    const rows = parseForm4Xml(fixture(tx('') + tx('')), context);
    assert.equal(ctx.ingestion.persistInsider(rows), 2);
    assert.equal(ctx.ingestion.persistInsider(rows), 0);
    const enriched = rows.map((row) => ({ ...row, form_type:'4/A', accepted_at:'2026-12-11T16:30:00-05:00', retrieved_at:'2026-12-14T12:00:00Z' }));
    assert.equal(ctx.ingestion.persistInsider(enriched),2);
    assert.equal(ctx.ingestion.persistInsider(enriched),0);
    assert.equal(ctx.ingestion.persistInsider(enriched.map((row)=>({...row,accepted_at:'2026-12-12T00:00:00Z',price_per_share:999}))),0);

    assert.equal(ctx.ingestion.persistInsider([{ ...rows[0], filing_date: undefined }]), 0);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const response = await fetch(`${base}/api/v1/insider?ticker=test&limit=1`);
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.meta.total, 2);
    assert.equal(payload.data.length, 1);
    assert.equal(payload.data[0].price_per_share, null);
    assert.ok(payload.data[0].created_at);
    assert.equal(payload.data[0].form_type,'4/A');
    assert.equal(payload.data[0].accepted_at,'2026-12-11T21:30:00.000Z');
    assert.equal(payload.data[0].retrieved_at,'2026-12-14T12:00:00.000Z');
    const crossPayload=await(await fetch(`${base}/api/v1/cross-ref/TEST?as_of=2026-12-14`)).json();
    assert.equal(crossPayload.entries.length,2);
    assert.equal(crossPayload.entries[0].form_type,'4/A');
    assert.equal(crossPayload.entries[0].accepted_at,'2026-12-11T21:30:00.000Z');
    assert.equal(crossPayload.entries[0].retrieved_at,'2026-12-14T12:00:00.000Z');
    assert.ok(crossPayload.entries[0].stored_at);
    for (const query of ['limit=-1', 'offset=0.5', 'limit=abc', 'min_value=oops', 'from_date=2026-02-30', 'from_date=2026-12-12&to_date=2026-01-01']) {
      assert.equal((await fetch(`${base}/api/v1/insider?${query}`)).status, 400, query);
    }
    assert.equal((await (await fetch(`${base}/api/v1/insider?exclude_10b5=true`)).json()).data.length, 0, 'un plan inconnu ne doit pas être traité comme absent');
    assert.equal((await (await fetch(`${base}/api/v1/insider/ticker/TEST`)).json()).data.length, 2);
    assert.equal((await (await fetch(`${base}/api/v1/insider/owner/0000000002`)).json()).data.length, 2);
    const html = await (await fetch(`${base}/insider`)).text();
    assert.match(html, /nav-menu-signaux/);
    assert.match(html, /aria-controls="nav-menu-analyses"/);
    await assert.rejects(invokeMcpTool({ toolName: 'list_insider_transactions', args: { ticker: 'TEST' }, principal: null, ctx }), /Scope insuffisant/);
    const mcpRows = await invokeMcpTool({ toolName: 'list_insider_transactions', args: { ticker: 'test' }, principal: { scopes: ['read:data'], actor: 'test:reader' }, ctx });
    assert.equal(mcpRows.length, 2);
    assert.ok(ctx.db.prepare("SELECT * FROM audit_log WHERE action = 'mcp:list_insider_transactions'").get());
    const partial = [...rows];
    Object.defineProperty(partial, 'failed_tickers', { value: ['MISSING'] });
    Object.defineProperty(partial, 'budget_exhausted', { value: true });
    ctx.ingestion.adapters.insider_edgar = async () => partial;
    const partialResult = await ctx.ingestion.fetchInsider();
    assert.equal(partialResult.degraded, true);
    assert.deepEqual(partialResult.sourcesIncomplete[0].failed_tickers, ['MISSING']);
    assert.equal(partialResult.sourcesIncomplete[0].reason, 'budget_exhausted');
    ctx.ingestion.adapters.insider_edgar = async () => { throw new Error('simulated outage'); };
    assert.deepEqual((await ctx.ingestion.fetchInsider()).sourcesDown, ['insider_edgar']);
    const adapter = createInsiderAdapter({ db: ctx.db, config: {} });
    assert.deepEqual(await adapter(), []);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
