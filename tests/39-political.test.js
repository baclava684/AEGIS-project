import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { parseDelimited, parseHatvpCatalog, normalizeUsDisclosure, persistPolitical, listPolitical, fetchHatvpCatalog } from '../src/ingestion/political.js';

const headers = 'civilite;prenom;nom;classement;type_mandat;qualite;type_document;departement;date_publication;date_depot;nom_fichier;url_dossier;open_data;statut_publication;id_origine;url_photo';
// Fixtures fictives de schéma (colonnes contrôlées contre le catalogue officiel), pas de déclaration réelle.
const row = 'Mme;Alice;TEST;test123;depute;Députée;dia;75;2026-12-10;2026-11-01;test-dia123.pdf;/pages_nominatives/test-alice;test.xml;Livrée;123;';
const now = '2026-12-14T12:00:00Z';
const us = (more = {}) => ({ source: 'house_clerk', source_id: 'document-1:line-1', person_id: 'fixture', person_name: 'Fixture Test', document_type: 'PTR', record_kind: 'transaction', ticker: 'TEST', ticker_verified: true, asset_name: 'Fixture Inc', transaction_type: 'purchase', transaction_date: '2026-11-01', filing_date: '2026-11-10', amount_min: 1001, amount_max: 15000, currency: 'USD', source_url: 'https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/2026/fixture.pdf', reviewed: true, lawful_access_confirmed: true, ...more });

test('HATVP : CSV cité/CRLF/multiligne, schéma et documents sans fausses opérations', () => {
  assert.deepEqual(parseDelimited('a;b\r\n"bonjour;monde";"deux\n""lignes"""'), [['a','b'],['bonjour;monde','deux\n"lignes"']]);
  assert.throws(() => parseDelimited('a;"inachevé'), /terminé/);
  assert.throws(() => parseHatvpCatalog('prenom;nom\na;b'), /Schéma/);
  const result = parseHatvpCatalog(`${headers}\n${row}\n${row.replace('test-dia123.pdf','').replace('Livrée','En cours')}\n${row.replace('2026-12-10','2027-01-01')}`, { retrievedAt: now });
  assert.equal(result.items.length,1);
  assert.equal(result.skipped,2);
  const item = result.items[0];
  assert.equal(item.person_name, 'Alice TEST');
  assert.equal(item.ticker,null);
  assert.equal(item.record_kind,'document');
  assert.equal(item.transaction_date,null);
  assert.equal(item.amount_min,null);
  assert.equal(item.filing_date,'2026-11-01');
  assert.equal(item.publication_date,'2026-12-10');
  assert.match(item.source_url,/^https:\/\/www.hatvp.fr\/pages_nominatives\//);
  assert.equal(parseHatvpCatalog(`${headers}\n${row.replace('/pages_nominatives/test-alice','https://evil.invalid/a')}`, { retrievedAt: now }).items.length,0);
});

test('US : accès et revue explicites, fourchettes jamais converties en montant exact, ticker vérifié', () => {
  const normalized = normalizeUsDisclosure(us(), { retrievedAt: now });
  assert.equal(normalized.amount_min,1001);
  assert.equal(normalized.amount_max,15000);
  assert.equal(normalized.verification_status,'human_reviewed');
  assert.equal(normalized.publication_date,null);
  for (const patch of [{reviewed:false},{lawful_access_confirmed:false},{ticker_verified:false},{amount_min:20000},{amount_max:NaN},{transaction_date:'2026-02-30'},{transaction_date:'2027-01-01'},{source_url:'https://disclosures-clerk.house.gov.evil.invalid/a'},{person_name:42},{record_kind:'document'}]) {
    assert.throws(() => normalizeUsDisclosure(us(patch),{retrievedAt:now}), JSON.stringify(patch));
  }
});

test('Politique : upsert déterministe, dates séparées, recherche SQL liée et atomicité', () => {
  const db = openDatabase(':memory:'); migrateUp(db);
  try {
    const item = normalizeUsDisclosure(us(),{retrievedAt:now});
    persistPolitical(db,[item]); persistPolitical(db,[item]);
    assert.equal(listPolitical(db).meta.total,1);
    assert.equal(listPolitical(db,{ticker:'test'}).data[0].transaction_date,'2026-11-01');
    assert.equal(listPolitical(db,{country:'FR'}).meta.total,0);
    assert.equal(listPolitical(db,{personId:item.person_id}).meta.total,1);
    assert.equal(listPolitical(db,{search:"' OR 1=1 --"}).meta.total,0);
    assert.throws(() => persistPolitical(db,[{...item,id:'other',source_id:'other'}, {...item,id:'bad',source:'invalid'}]));
    assert.equal(listPolitical(db).meta.total,1,'import rollback complet');
    const changed = {...item,role:'Role revu',retrieved_at:'2026-12-14T13:00:00Z'};
    persistPolitical(db,[changed]);
    const saved = listPolitical(db).data[0];
    assert.equal(saved.created_at,now);
    assert.equal(saved.updated_at,changed.retrieved_at);
    assert.equal(saved.role,'Role revu');
  } finally { db.close(); }
});

test('HATVP : requête officielle bornée, timeout et échecs visibles', async () => {
  const result = await fetchHatvpCatalog({ fetchImpl: async (url, options) => {
    assert.equal(url,'https://www.hatvp.fr/livraison/opendata/liste.csv');
    assert.equal(options.redirect,'error');
    assert.ok(options.signal);
    return new Response(`${headers}\n${row}`);
  } });
  assert.equal(result.items.length,1);
  await assert.rejects(fetchHatvpCatalog({ fetchImpl: async () => new Response('',{status:503}) }),/indisponible/);
  await assert.rejects(fetchHatvpCatalog({ fetchImpl: async () => new Response('schéma incorrect') }),/Schéma/);
  await assert.rejects(fetchHatvpCatalog({ fetchImpl: async () => new Response(new Uint8Array(32_000_001)) }),/volumineux/);
});

test('HATVP : retrait du catalogue désactive la lecture sans détruire l’historique', () => {
  const db=openDatabase(':memory:');migrateUp(db);
  try {
    const first=parseHatvpCatalog(`${headers}\n${row}`,{retrievedAt:now}).items;
    const next=parseHatvpCatalog(`${headers}\n${row.replace('test-dia123.pdf','test-diam124.pdf')}`,{retrievedAt:now}).items;
    persistPolitical(db,first,{catalogSnapshot:true});
    persistPolitical(db,next,{catalogSnapshot:true});
    assert.equal(listPolitical(db).meta.total,1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM political_disclosures').get().n,2);
    assert.throws(()=>persistPolitical(db,[],{catalogSnapshot:true}),/incomplet/);
    assert.equal(listPolitical(db).meta.total,1,'snapshot vide ne retire pas les documents valides');
  } finally {db.close();}
});
