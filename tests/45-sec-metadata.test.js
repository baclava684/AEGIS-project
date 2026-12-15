import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSecTimestamp, normalizeSecForm } from '../src/ingestion/secMetadata.js';
import { getForm4Filings, parseForm4Xml, createInsiderAdapter } from '../src/ingestion/insider.js';
import { openDatabase } from '../src/db/database.js';
import { migrateUp, migrateDown } from '../src/db/migrator.js';

const recent = {form:['4/A'],accessionNumber:['0000000001-26-000001'],filingDate:['2026-12-11'],acceptanceDateTime:['2026-12-11T21:30:00.000Z'],primaryDocument:['owner.xml']};
const xml='<ownershipDocument><issuer><issuerCik>1</issuerCik><issuerName>Fixture</issuerName></issuer><reportingOwner><reportingOwnerId><rptOwnerCik>2</rptOwnerCik><rptOwnerName>Fixture Owner</rptOwnerName></reportingOwnerId></reportingOwner><nonDerivativeTransaction><transactionDate><value>2026-12-10</value></transactionDate><transactionCode>P</transactionCode></nonDerivativeTransaction></ownershipDocument>';
const clientFor=(data)=>({text:async()=>JSON.stringify({filings:{recent:data}})});

test('SEC métadonnées : dates zonées seulement, calendrier strict, valeurs absentes null',()=>{
  for(const value of [undefined,null,''])assert.equal(normalizeSecTimestamp(value),null);
  assert.equal(normalizeSecTimestamp('2026-12-11T16:30:00-05:00'),'2026-12-11T21:30:00.000Z');
  for(const value of ['2026-02-30T12:00:00Z','2026-12-11T24:00:00Z','2026-12-11T12:60:00Z','2026-12-11T12:00:00',123,'garbage'])assert.throws(()=>normalizeSecTimestamp(value),/Invalid SEC timestamp/);
  assert.equal(normalizeSecForm(null),null);
  assert.equal(normalizeSecForm('4/A'),'4/A');
  assert.throws(()=>normalizeSecForm('3'),/Invalid/);
});

test('SEC submissions : alignement des colonnes optionnelles, horodatage absent sans invention',async()=>{
  const [filing]=await getForm4Filings('1',{client:clientFor(recent)});
  assert.equal(filing.acceptedAt,'2026-12-11T21:30:00.000Z');
  assert.equal(filing.formType,'4/A');
  const missing={...recent};delete missing.acceptanceDateTime;
  assert.equal((await getForm4Filings('1',{client:clientFor(missing)}))[0].acceptedAt,null);
  for(const bad of [{...recent,acceptanceDateTime:[]},{...recent,acceptanceDateTime:'bad'},{...recent,primaryDocument:[]},{...recent,acceptanceDateTime:['2026-12-11T12:00:00']}]) {
    await assert.rejects(getForm4Filings('1',{client:clientFor(bad)}),/Invalid SEC/);
  }
  const [row]=parseForm4Xml(xml,{filingDate:'2026-12-11'});
  assert.equal(row.accepted_at,null);assert.equal(row.retrieved_at,null);assert.equal(row.form_type,null);
});

test('SEC adaptateur : date de transaction, dépôt, acceptation et récupération restent distinctes',async()=>{
  const db=openDatabase(':memory:');migrateUp(db);
  try {
    db.prepare("INSERT INTO companies (id,ticker,name,sector,country,source,created,updated) VALUES ('fixture','TEST','Fixture','Fixture','US','test:fixture','2026-12-14','2026-12-14')").run();
    const before=Date.now();
    const adapter=createInsiderAdapter({db,config:{secContactEmail:'test@example.org'},fetchImpl:async(url)=>new Response(
      url.endsWith('company_tickers.json')?JSON.stringify({0:{ticker:'TEST',cik_str:1}}):
        url.includes('/submissions/')?JSON.stringify({filings:{recent}}):
          url.endsWith('index.json')?JSON.stringify({directory:{item:[{name:'owner.xml'}]}}):xml)});
    const [row]=await adapter();
    assert.equal(row.transaction_date,'2026-12-10');assert.equal(row.filing_date,'2026-12-11');
    assert.equal(row.accepted_at,'2026-12-11T21:30:00.000Z');assert.equal(row.form_type,'4/A');
    assert.ok(Date.parse(row.retrieved_at)>=before && Date.parse(row.retrieved_at)<=Date.now());
    assert.equal(row.amends_accession,undefined);
  } finally {db.close();}
});

test('Migration 011 : lignes historiques inconnues, rollback sans perte des transactions',()=>{
  const db=openDatabase(':memory:');migrateUp(db);migrateDown(db,7);
  try {
    db.exec(`INSERT INTO insider_transactions (transaction_index,instrument_type,cik,issuer_name,reporting_owner_cik,reporting_owner_name,transaction_date,filing_date,transaction_code,accession_number)
      VALUES ('non_derivative:0','non_derivative','1','Fixture','2','Fixture Owner','2026-12-10','2026-12-11','P','0000000001-26-000001')`);
    migrateUp(db);
    const row=db.prepare('SELECT * FROM insider_transactions').get();
    assert.equal(row.accepted_at,null);assert.equal(row.retrieved_at,null);assert.equal(row.form_type,null);
    assert.throws(()=>db.exec("UPDATE insider_transactions SET form_type='3'"),/CHECK/);
    assert.deepEqual(migrateDown(db,7),['017_market_alerts', '016_api_key_roles', '015_provider_registry','014_sec_shared_quota','013_sec_filing_queue','012_sec_filing_observations','011_insider_filing_metadata']);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM insider_transactions').get().n,1);
    migrateUp(db);assert.equal(db.prepare('SELECT transaction_code FROM insider_transactions').get().transaction_code,'P');
  } finally {db.close();}
});
