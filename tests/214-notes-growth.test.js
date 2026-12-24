import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { latestNotes, linkNames, sortNotes } from '../src/vault/companyContext.js';
import { NOTE_SECTIONS, readVaultSource } from '../src/vault/dbNotes.js';
import { ObsidianVaultClient } from '../src/vault/vaultClient.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

const forecast = (day, status = 'open') => ({ id: `fc_${day}_AIR_PA`, ticker: 'AIR.PA', issued_at: `${day}T06:30:00.000Z`, status });
const notesOf = (rows) => {
  const db = freshDb();
  addCompany(db, 'AIR.PA');
  const source = { ...readVaultSource(db, 'Europe/Paris'), ...rows };
  const [news, reports] = ['newsNotes', 'reportNotes'].map((name) => [...NOTE_SECTIONS.find((section) => section.name === name)(source)]);
  return { news, reports };
};
const item = { id: 'n1', date: '2026-03-10', title: 'Order', source: 'x', url: null, impact: 'moyen', sentiment: 0, regulation: 0, summary: 's', updated: '2026-03-10T10:00:00Z', tickers_json: '["AIR.PA"]', sectors_json: '[]' };
const report = { id: 'r1', week_iso: '2026-W11', published_at: '2026-03-13T18:00:00Z', status: 'published', markdown: '# r' };

test('A new forecast does not write past news and past reports again', () => {
  const before = [forecast('2026-03-12'), forecast('2026-03-10'), forecast('2026-03-09'), forecast('2026-03-06'), forecast('2026-03-05')];
  const first = notesOf({ newsList: [item], reports: [report], forecasts: before });
  assert.deepEqual(first.news[0].links, ['AIR.PA', 'fc_2026-03-10_AIR_PA', 'fc_2026-03-09_AIR_PA', 'fc_2026-03-06_AIR_PA'], 'the three latest that had not read it');
  assert.deepEqual(notesOf({ newsList: [item], reports: [report], forecasts: [forecast('2026-06-01'), forecast('2026-05-29'), ...before] }), first);
  assert.deepEqual(notesOf({ newsList: [item], reports: [], forecasts: [forecast('2026-03-10', 'resolved'), forecast('2026-03-09')] }).news[0].links, ['AIR.PA', 'fc_2026-03-09_AIR_PA'], 'open ones only');
});

test('A symbol is recognised as a whole in a link', () => {
  for (const link of ['AIR.PA', '01_Entreprises/AIR.PA', 'AIR.PA.md', 'DIV--AIR.PA--2025-final', 'AIR.PA|Airbus']) assert.equal(linkNames('AIR.PA')(link), true, link);
  for (const [ticker, link] of [['A', 'AIR.PA'], ['A', 'SECTEUR--Aero'], ['A', 'fc_2026-03-10_A_PA'], ['PA', 'AIR.PA'], ['AIR', 'AIR.PA'], ['AIR.PA', 'AIRXPA'], ['AIR.PA', 'FAIR.PA']]) assert.equal(linkNames(ticker)(link), false, `${ticker} in ${link}`);
});

test('Recent news are dated by what they tell, not by the last time the file was written', () => {
  const news = (file, extra = {}) => ({ id: file, type: 'news', path: `09_Actualites/${file}.md`, updated: '2026-06-25T18:00:00Z', ...extra });
  const now = new Date('2026-06-26T08:00:00Z');
  const { recent_news: recent } = sortNotes([news('NEWS--2025-12-23--old'), news('NEWS--2026-06-01--a'), news('NEWS--2026-06-20--b'), news('mine', { meta: { created: '2026-06-24' } }), news('undated', { updated: null })], now);
  assert.deepEqual(recent.map((note) => note.id), ['mine', 'NEWS--2026-06-20--b', 'NEWS--2026-06-01--a', 'undated']);
});

test('The five analyses are the company and the latest ones', () => {
  const notes = [...Array.from({ length: 9 }, (_, i) => ({ id: `f${i}`, type: 'forecast', status: 'open', path: `05_Previsions/FC--2026-03-0${i + 1}--AIR.PA--x.md` })), { id: 'c', type: 'company', path: '01_Entreprises/AIR.PA.md', updated: '2026-01-01' }];
  assert.deepEqual(sortNotes(notes).analyses.map((note) => note.id), ['c', 'f8', 'f7', 'f6', 'f5']);
});

test('A page gets the ten latest notes, every one with personal notes, and the full counts', () => {
  const lessons = Array.from({ length: 40 }, (_, i) => ({ id: `l${i}`, human_notes: i === 33 ? 'mine' : '' }));
  const short = latestNotes({ ticker: 'AIR.PA', total_related_notes: 40, lessons, recent_news: [] });
  assert.deepEqual([short.lessons.length, short.lessons.at(-1).id, short.counts, short.total_related_notes], [11, 'l33', { lessons: 40, recent_news: 0 }, 40]);
});

test('The vault reads only the notes of the stock asked for', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-context-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const vault = new ObsidianVaultClient({ vaultPath: path.join(dir, 'v'), backupDir: path.join(dir, 'b') });
  for (const [id, ticker] of [['one', 'A'], ['two', 'AIR.PA']]) await vault.upsertNote({ id, type: 'lesson', ticker, filename: `${id}.md`, links: [ticker], tags: [], autoBody: id });
  const read = async (ticker) => (await vault.getCompanyContext(ticker)).lessons.map((note) => note.id);
  assert.deepEqual([await read('A'), await read('AIR.PA')], [['one'], ['two']]);
});
