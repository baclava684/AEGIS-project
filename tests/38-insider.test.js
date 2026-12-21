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
    assert.match(html, /id="nav-menu-analyses"/);
    assert.doesNotMatch(html, /c-nav__toggle|aria-expanded/, 'navigation toujours visible, sans menu déroulant');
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

// Fixture synthétique conforme au schéma SEC ownership X0508 (structure vérifiée sur un dépôt réel,
// données inventées et étiquetées comme telles) : dérivé exercé, notes de bas de page, détention indirecte.
const richXml = `<ownershipDocument><issuer><issuerCik>0000000001</issuerCik><issuerName>Fixture Inc</issuerName><issuerTradingSymbol>TEST</issuerTradingSymbol></issuer>${owner()}
<nonDerivativeTable><nonDerivativeTransaction>
  <securityTitle><value>Class A Common Stock</value></securityTitle>
  <transactionDate><value>2026-12-08</value></transactionDate>
  <deemedExecutionDate><value>2026-12-09</value></deemedExecutionDate>
  <transactionCoding><transactionFormType>4</transactionFormType><transactionCode>S</transactionCode><equitySwapInvolved>0</equitySwapInvolved><footnoteId id="F1"/></transactionCoding>
  <transactionTimeliness><value>L</value></transactionTimeliness>
  <transactionAmounts><transactionShares><value>1500</value></transactionShares>
    <transactionPricePerShare><value>150.75</value><footnoteId id="F2"/></transactionPricePerShare>
    <transactionAcquiredDisposedCode><value>D</value></transactionAcquiredDisposedCode></transactionAmounts>
  <postTransactionAmounts><sharesOwnedFollowingTransaction><value>8500</value></sharesOwnedFollowingTransaction></postTransactionAmounts>
  <ownershipNature><directOrIndirectOwnership><value>I</value></directOrIndirectOwnership><natureOfOwnership><value>By Family Trust</value><footnoteId id="F3"/></natureOfOwnership></ownershipNature>
</nonDerivativeTransaction></nonDerivativeTable>
<derivativeTable><derivativeTransaction>
  <securityTitle><value>Stock Option (Right to Buy)</value></securityTitle>
  <conversionOrExercisePrice><value>8.88</value></conversionOrExercisePrice>
  <transactionDate><value>2026-12-08</value></transactionDate>
  <transactionCoding><transactionFormType>4</transactionFormType><transactionCode>M</transactionCode><equitySwapInvolved>0</equitySwapInvolved></transactionCoding>
  <transactionTimeliness></transactionTimeliness>
  <transactionAmounts><transactionShares><value>2000</value></transactionShares><transactionPricePerShare><value>0</value></transactionPricePerShare><transactionAcquiredDisposedCode><value>A</value></transactionAcquiredDisposedCode></transactionAmounts>
  <exerciseDate><footnoteId id="F4"/></exerciseDate>
  <expirationDate><value>2029-08-26</value></expirationDate>
  <underlyingSecurity><underlyingSecurityTitle><value>Class A Common Stock</value></underlyingSecurityTitle><underlyingSecurityShares><value>2000.0</value></underlyingSecurityShares></underlyingSecurity>
  <postTransactionAmounts><sharesOwnedFollowingTransaction><value>10000</value></sharesOwnedFollowingTransaction></postTransactionAmounts>
  <ownershipNature><directOrIndirectOwnership><value>D</value></directOrIndirectOwnership></ownershipNature>
</derivativeTransaction></derivativeTable>
<footnotes>
  <footnote id="F1">The sales were effected pursuant to a Rule 10b5-1 trading plan adopted on <b>2026-06-01</b>.</footnote>
  <footnote id="F2">The price reported is a weighted-average price. Shares were sold in multiple transactions ranging from $150.30 to $151.29, inclusive.</footnote>
  <footnote id="F3">Held by a trust for the benefit of the reporting person&apos;s children.</footnote>
  <footnote id="F4">The option vests in four equal annual installments.</footnote>
</footnotes></ownershipDocument>`;

test('Form 4 (schéma X0508, comparaison edgartools) : A/D, titre, délai, détention indirecte, dérivés et notes conservées', () => {
  const [sale, option] = parseForm4Xml(richXml, context);
  assert.deepEqual([sale.instrument_type, sale.transaction_code, sale.acquired_disposed, sale.security_title], ['non_derivative', 'S', 'D', 'Class A Common Stock']);
  assert.deepEqual([sale.transaction_timeliness, sale.deemed_execution_date, sale.equity_swap_involved], ['L', '2026-12-09', 0]);
  assert.deepEqual([sale.ownership_nature, sale.nature_of_ownership], ['Indirect', 'By Family Trust']);
  assert.equal(sale.price_per_share, 150.75, 'la note n’altère pas le prix déclaré');
  const saleNotes = JSON.parse(sale.footnotes_json);
  assert.deepEqual(saleNotes.map((n) => [n.id, n.fields]), [['F1', ['transactionCoding']], ['F2', ['transactionPricePerShare']], ['F3', ['natureOfOwnership']]]);
  assert.match(saleNotes[1].text, /weighted-average price.*\$150\.30 to \$151\.29/);
  assert.equal(saleNotes[0].text, 'The sales were effected pursuant to a Rule 10b5-1 trading plan adopted on 2026-06-01.', 'balises retirées, texte conservé');
  assert.equal(saleNotes[2].text, "Held by a trust for the benefit of the reporting person's children.");
  assert.equal(sale.conversion_or_exercise_price, null, 'champs de dérivé jamais renseignés pour une action');

  assert.deepEqual([option.instrument_type, option.acquired_disposed, option.conversion_or_exercise_price, option.expiration_date], ['derivative', 'A', 8.88, '2029-08-26']);
  assert.equal(option.exercise_date, null, 'date d’exercice absente (seulement une note) : null, jamais inventée');
  assert.deepEqual(JSON.parse(option.footnotes_json), [{ id: 'F4', fields: ['exerciseDate'], text: 'The option vests in four equal annual installments.' }]);
  assert.deepEqual([option.underlying_security_title, option.underlying_shares, option.transaction_timeliness], ['Class A Common Stock', 2000, null]);
  assert.equal(option.is_10b5_plan, null, 'la case document aff10b5One absente reste inconnue (la note n’est pas interprétée)');
  // Fixture historique sans ces champs : tout reste null.
  const [legacy] = parseForm4Xml(fixture(), context);
  for (const k of ['acquired_disposed', 'security_title', 'transaction_timeliness', 'nature_of_ownership', 'footnotes_json', 'exercise_date']) assert.equal(legacy[k], k === 'footnotes_json' ? JSON.stringify([{ id: 'F1', fields: ['transactionShares'], text: null }]) : null, k);
});

test('Form 4 : une réingestion complète les champs inconnus sans jamais écraser une valeur connue', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-insider-023-'));
  const ctx = await createAppContext({ startScheduler: false, skipSeed: true, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backups'), sessionSecret: 'test-only-secret' } });
  try {
    const rich = parseForm4Xml(richXml, context);
    // Ligne « ancienne » : mêmes identifiants, champs de la migration 023 inconnus.
    const legacy = rich.map((r) => ({ ...r, acquired_disposed: undefined, security_title: undefined, footnotes_json: undefined, nature_of_ownership: undefined }));
    assert.equal(ctx.ingestion.persistInsider(legacy), 2);
    const read = () => ctx.db.prepare('SELECT acquired_disposed, security_title, nature_of_ownership, footnotes_json FROM insider_transactions ORDER BY transaction_index DESC').all();
    assert.deepEqual({ ...read()[0] }, { acquired_disposed: null, security_title: null, nature_of_ownership: null, footnotes_json: null });
    assert.equal(ctx.ingestion.persistInsider(rich), 2, 'enrichissement des champs inconnus');
    assert.equal(read()[0].acquired_disposed, 'D');
    assert.equal(read()[0].nature_of_ownership, 'By Family Trust');
    // Une réingestion divergente n'écrase pas la valeur connue (amendements : formulaire 4/A distinct).
    assert.equal(ctx.ingestion.persistInsider(rich.map((r) => ({ ...r, acquired_disposed: r.acquired_disposed === 'D' ? 'A' : 'D', security_title: 'Autre' }))), 0);
    assert.equal(read()[0].acquired_disposed, 'D');
    assert.equal(read()[0].security_title, 'Class A Common Stock');
  } finally { ctx.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
