import test from 'node:test';
import assert from 'node:assert/strict';
import { AMOUNT, amountValue, isAmbiguous, isTime } from '../src/engine/amounts.js';
import { extractDiscordForecast, hasExplicitReferencePrice, ingestDiscordMessage } from '../src/engine/discord.js';
import { extractDiscordMessage } from '../src/engine/discordImport.js';
import { addBar, addCompany, freshDb } from './helpers/market-fixture.js';

const read = (text, postedAt = '2026-03-02T10:00:00Z') => {
  const f = extractDiscordForecast(text, { author: 'a', sourceSlug: 's', postedAt, knownTickers: ['MC.PA', 'AIR.PA'] });
  return [f.direction, f.reference_price, f.target_price, f.deadline, f.needs_human_review];
};

test('A price above a thousand is read whole, however it is spaced', () => {
  for (const space of [' ', '\u00A0', '\u202F', "'"]) assert.deepEqual(read(`Achat $MC.PA à 1${space}200 €, objectif 1${space}400,50 à 12 mois`), ['bull', 1200, 1400.5, '2027-03-02', 0], JSON.stringify(space));
  assert.deepEqual(read('Achat $MC.PA à 612,40, objectif 700 à 6 mois'), ['bull', 612.4, 700, '2026-09-02', 0]);
  assert.equal(new RegExp(`^(?:${AMOUNT})$`).test('1 20'), false);
  assert.deepEqual(['1 200', '12,5', '0,125', '12 345 678,9'].map(amountValue), [1200, 12.5, 0.125, 12345678.9]);
});

test('"1,200" can be 1.2 or 1,200: a person decides', () => {
  assert.equal(read('Achat $MC.PA à 1,200, objectif 1,400 à 6 mois')[4], 1);
  assert.equal(read('Achat $MC.PA à 1100, objectif 1.400 à 6 mois')[4], 1);
  assert.deepEqual(['1,200', '12.345', '0,125', '612,40', '1 200'].map(isAmbiguous), [true, true, false, false, false]);
});

test('An hour is not a price', () => {
  assert.deepEqual(read('Achat $AIR.PA à 9h05 ce matin, entrée 150, objectif 170, 6 mois'), ['bull', 150, 170, '2026-09-02', 0]);
  assert.equal(read('Achat $AIR.PA à 10:30, objectif 170, 6 mois')[1], null);
  assert.deepEqual(['h05', ' h', ':30', ' heures', ' €', 'h2o'].map(isTime), [true, true, true, false, false, false]);
});

test('What the author does decides, not the horizon nor the mood', () => {
  assert.equal(read('Vente $AIR.PA à 150, objectif 130, position long terme, 6 mois')[0], 'bear');
  assert.equal(read('Vente $AIR.PA à 150 après le rebond, objectif 130, 6 mois')[0], 'bear');
  assert.equal(read('Achat $AIR.PA à 150 après la baisse, objectif 170, court terme, 1 mois')[0], 'bull');
  assert.equal(read('$AIR.PA entrée 150, haussier, 6 mois')[0], 'bull');
  assert.deepEqual([read('$AIR.PA entrée 150, rebond puis repli, 6 mois')[0], read('$AIR.PA entrée 150, rebond puis repli, 6 mois')[4]], ['neutral', 1]);
});

test('A date before the message is not when the forecast is due', () => {
  assert.equal(read('Achat AIR.PA à 150 après les résultats du 2026-02-19, objectif 180 à 12 mois')[3], '2027-03-02');
  assert.equal(read('Achat AIR.PA à 150 (résultats du 2026-02-19), objectif 180 pour le 2026-06-30')[3], '2026-06-30');
  assert.deepEqual(read('Achat AIR.PA à 150 après les résultats du 2026-02-19, objectif 180').slice(3), [null, 1]);
});

test('A price far from the last close goes to a person; a split is taken into account; without a close, nothing is said', () => {
  const db = freshDb();
  addCompany(db, 'MC.PA');
  const send = (text, posted = '2026-03-02T10:00:00Z') => ingestDiscordMessage(db, { author: 'a', raw_text: text, posted_at: posted }, { knownTickers: ['MC.PA'] }).forecast.needs_human_review;
  assert.equal(send('Achat $MC.PA à 60, objectif 70 à 6 mois'), 0, 'no close known');
  addBar(db, 'MC.PA', '2026-02-27', { close: 600 });
  assert.equal(send('Achat $MC.PA à 60, objectif 70 à 6 mois'), 1);
  assert.equal(send('Achat $MC.PA à 590, objectif 700 à 6 mois'), 0);
  assert.equal(send('Achat $MC.PA à 60, objectif 70 à 6 mois', '2026-05-04T10:00:00Z'), 0, 'the close is two months old');
});

test('A row stored with a misread price no longer counts', () => {
  assert.equal(hasExplicitReferencePrice({ raw_text: 'Achat $MC.PA à 1 200 €', reference_price: 1 }), false);
  assert.equal(hasExplicitReferencePrice({ raw_text: 'Achat $MC.PA à 1 200 €', reference_price: 1200 }), true);
});

test('Import by hand: the same amounts', () => {
  const { levels } = extractDiscordMessage('Achat 1 200 €, stop 1 100, objectif 1 400,50. Entrée 9h05', { companies: [{ ticker: 'MC.PA', name: 'LVMH' }] });
  assert.deepEqual(levels.map((l) => [l.kind, l.value]), [['entry', 1200], ['stop', 1100], ['target', 1400.5]]);
});

test('A very long message is read quickly', () => {
  const started = performance.now();
  for (const text of ['à 1' + ' 200'.repeat(50_000), 'à '.repeat(50_000), `à ${'9'.repeat(100_000)}`]) extractDiscordForecast(text, { author: 'a', postedAt: '2026-03-02T10:00:00Z' });
  assert.ok(performance.now() - started < 2_000, `${Math.round(performance.now() - started)} ms`);
});
