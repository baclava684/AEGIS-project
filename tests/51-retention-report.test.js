import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { queueSecFilings } from '../src/ingestion/secQueue.js';
import { inspectRetention,reportRetentionFile } from '../src/db/retentionReport.js';

const accession='0000000001-26-000001';
function fixture(db) {
  migrateUp(db);
  db.exec("INSERT INTO companies (id,ticker,name,sector,country,source,created,updated) VALUES ('fixture','FIXTURE','Fixture','Fixture','US','test:fixture','2026-12-14','2026-12-14')");
  queueSecFilings(db,'1','FIXTURE',[{accessionNumber:accession,filingDate:'2026-12-11',formType:'4'}]);
  db.exec("UPDATE sec_filing_queue SET queued_at='2020-01-01T00:00:00Z',state='needs_review'");
  const put=db.prepare(`INSERT INTO sec_filing_observations (attempt_id,accession_number,cik,ticker,form_type,filing_date,observed_at,status)
    VALUES (?,?,'1','FIXTURE','4','2026-12-11',?,'discovered')`);
  let i=0;
  for(const [date,acc] of [['2020-01-01T00:00:00Z',accession],['2026-12-04T00:00:00Z','0000000001-26-000002'],['2026-12-04T01:00:00+02:00','0000000001-26-000003'],['2026-12-14T23:00:00Z','0000000001-26-000004'],['2026-12-15T00:00:00Z','0000000001-26-000005'],['2026-02-30T00:00:00Z','0000000001-26-000006'],['2026-12-01T12:00:00','0000000001-26-000007']])put.run(`fixture:${i++}`,acc,date);
}
const options={asOf:'2026-12-14',olderThanDays:10};
const hash=(file)=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

test('Rétention : seuil UTC explicite, dates invalides/futures séparées et travail ancien protégé',()=>{
  const db=openDatabase(':memory:');fixture(db);
  try {
    const report=inspectRetention(db,options);
    assert.equal(report.dry_run,true);assert.equal(report.rows_deleted,0);assert.equal(report.writes_performed,false);
    assert.equal(report.policy.threshold_at,'2026-12-04T00:00:00.000Z');
    assert.deepEqual(report.observations.age,{examined:7,older_than_threshold:2,within_threshold:2,future:1,unknown_timestamp:2});
    assert.equal(report.observations.linked_to_unfinished_queue,1,'CIK historique non paddé relié à la file canonique');
    assert.equal(report.queue.by_state.needs_review,1);assert.equal(report.queue.age.older_than_threshold,1);
    assert.equal(report.queue.protected_from_deletion,true);assert.equal(report.observations.approved_for_deletion,0);
    assert.equal(report.policy.approved_for_deletion,false);assert.equal(report.storage.estimated_deletion_savings_bytes,null);
    assert.ok(report.storage.allocated_bytes>=report.storage.reusable_bytes);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sec_filing_observations').get().n,7);
    assert.equal(db.isTransaction,false);
  } finally {db.close();}
});

test('Rétention : aucun seuil inventé, tables absentes inconnues plutôt que vides et paramètres refusés',()=>{
  const db=openDatabase(':memory:');
  try {
    const report=inspectRetention(db,{asOf:'2026-12-14'});
    assert.equal(report.policy.older_than_days,null);assert.equal(report.policy.threshold_at,null);
    assert.equal(report.queue.available,false);assert.equal(report.queue.examined,null);assert.equal(report.queue.by_state,null);
    assert.equal(report.observations.age,null);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE type='table'").get().n,0);
    for(const bad of [{asOf:'2026-02-30'},{olderThanDays:0},{olderThanDays:3651},{sampleLimit:0},{sampleLimit:5001},{sampleLimit:1.5}])assert.throws(()=>inspectRetention(db,bad),/[Ii]nvalid/);
    db.exec('BEGIN');assert.throws(()=>inspectRetention(db),/transaction/);db.exec('ROLLBACK');
    fixture(db);
    assert.equal(inspectRetention(db,{asOf:'2026-12-14'}).observations.age.older_than_threshold,null);
  } finally {db.close();}
});

test('Rétention : limite de lecture explicite, troncature sans extrapolation ni contenu nominatif',()=>{
  const db=openDatabase(':memory:');fixture(db);
  try {
    const report=inspectRetention(db,{...options,sampleLimit:2});
    assert.equal(report.observations.examined,2);assert.equal(report.observations.truncated,true);
    assert.equal(report.sampling.global_row_counts_computed,false);
    const serialized=JSON.stringify(report);
    assert.ok(!serialized.includes('0000000001-26-000001'));assert.ok(!serialized.includes('FIXTURE'));
    assert.ok(!serialized.includes('Fixture'));assert.ok(!serialized.includes('primary_document'));
  } finally {db.close();}
});

test('Rétention : inspection fichier read-only, schéma/contenu inchangés et aucune base manquante créée',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aegis-retention-')),file=path.join(dir,'fixture.sqlite');
  let db=openDatabase(file);fixture(db);
  const schema=db.prepare('PRAGMA schema_version').get().schema_version;db.close();
  try {
    const before=hash(file),report=reportRetentionFile(file,options);
    assert.equal(report.queue.examined,1);assert.equal(hash(file),before);
    assert.equal(report.files.main.present,true);assert.ok(report.files.main.bytes>0);
    assert.ok(!JSON.stringify(report).includes(dir));
    db=openDatabase(file);assert.equal(db.prepare('PRAGMA schema_version').get().schema_version,schema);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sec_filing_queue').get().n,1);db.close();
    const missing=path.join(dir,'missing.sqlite');assert.throws(()=>reportRetentionFile(missing,options));assert.equal(fs.existsSync(missing),false);
  } finally {if(db.isOpen)db.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('Rétention CLI : succès JSON, erreurs fermées, aucun --apply/--delete et chemin non divulgué',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aegis-retention-cli-')),file=path.join(dir,'fixture.sqlite');
  const db=openDatabase(file);fixture(db);db.close();
  const command=fileURLToPath(new URL('../scripts/db-retention-report.js',import.meta.url));
  const run=(args)=>spawnSync(process.execPath,[command,...args],{encoding:'utf8'});
  try {
    const before=hash(file),result=run(['--db',file,'--as-of','2026-12-14','--older-than-days','10']);
    assert.equal(result.status,0,result.stderr);assert.equal(JSON.parse(result.stdout).observations.age.older_than_threshold,2);assert.equal(hash(file),before);
    for(const args of [['--db',file,'--apply'],['--db',file,'--delete','true'],['--db',file,'--db',file],[]])assert.equal(run(args).status,2);
    const missing=path.join(dir,'private-name.sqlite'),failed=run(['--db',missing]);
    assert.equal(failed.status,1);assert.equal(failed.stdout,'');assert.ok(!failed.stderr.includes(missing));assert.equal(fs.existsSync(missing),false);
    assert.equal(run(['--help']).status,0);
    assert.equal(run(['--db',file,'--sample-limit','5001']).status,1);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
