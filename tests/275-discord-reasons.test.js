import test from 'node:test';
import assert from 'node:assert/strict';
import { ingestDiscordMessage, whyNotCounted } from '../src/engine/discord.js';
import { handle } from '../src/routes/discord.js';
import { messagesFor } from '../src/web/i18n.js';
import { addBar, addCompany, freshDb } from './helpers/market-fixture.js';

/** Most messages give no deadline: they never count, and the page listed them as "open" without a word. */
const row = (o = {}) => ({ raw_text: 'Achat AIR.PA entrée 42 €, 6 mois', ticker: 'AIR.PA', direction: 'bull', reference_price: 42, deadline: '2027-06-01', needs_human_review: 0, status: 'open', source: 'discord:manual', ...o });

test('Each message that does not count says why, the first reason only', () => {
  assert.equal(whyNotCounted(row()), null);
  assert.equal(whyNotCounted(row({ status: 'réalisée' }), { outcomeVerified: true }), null);
  for (const [changes, reason] of [
    [{ source: 'seed:demo' }, 'demo'], [{ direction: 'neutral', deadline: null }, 'no_direction'], [{ deadline: null, needs_human_review: 1 }, 'no_deadline'], [{ reference_price: 43 }, 'price_not_in_message'],
    [{ raw_text: 'Achat 74SW.PA entrée 42 €', ticker: 'SW.PA' }, 'other_stock'], [{ needs_human_review: 1 }, 'price_to_check'], [{ status: 'réalisée' }, 'result_not_attested'], [{ status: 'non vérifiable' }, 'result_not_attested'],
  ]) assert.equal(whyNotCounted(row(changes)), reason);
});

test('The page receives the reason with each message, and has a text for it in both languages', async (t) => {
  const db = freshDb(); t.after(() => db.close());
  addCompany(db, 'AIR.PA'); addBar(db, 'AIR.PA', '2026-12-01', { close: 42 });
  const send = (raw_text) => assert.equal(ingestDiscordMessage(db, { raw_text, author: 'anna', posted_at: '2026-12-01T19:00:00Z' }, { knownTickers: ['AIR.PA'] }).accepted, true, raw_text);
  send('Achat AIR.PA entrée 42 €, 6 mois'); send('Achat AIR.PA entrée 42 €'); send('AIR.PA, entrée 42 €, 6 mois'); send('Achat AIR.PA entrée 420 €, 6 mois');

  let body = '';
  const res = { writeHead() { return this; }, setHeader() {}, end(chunk) { body += chunk ?? ''; }, getHeader() {} };
  await handle({ req: { headers: {} }, res, method: 'GET', pathname: '/api/v1/discord', db, config: { timezone: 'Europe/Paris' } });
  const { forecasts } = JSON.parse(body);
  const seen = Object.fromEntries(forecasts.map((f) => [f.raw_text, f.not_counted]));
  assert.deepEqual(seen, { 'Achat AIR.PA entrée 42 €, 6 mois': null, 'Achat AIR.PA entrée 42 €': 'no_deadline', 'AIR.PA, entrée 42 €, 6 mois': 'no_direction', 'Achat AIR.PA entrée 420 €, 6 mois': 'price_to_check' });

  for (const reason of ['demo', 'no_direction', 'no_deadline', 'price_not_in_message', 'other_stock', 'price_to_check', 'result_not_attested']) for (const locale of ['fr-FR', 'en']) assert.ok(messagesFor(locale)[`discord.why.${reason}`], `${locale} ${reason}`);
});
