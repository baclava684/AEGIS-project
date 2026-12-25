import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers/market-fixture.js';
import { extractDiscordForecast, getVerifiedContributorScore, matchesItsMessage } from '../src/engine/discord.js';

/** Ten stocks of Euronext Paris out of 527 carry a digit. `74SW.PA` (74Software) was read `SW.PA`: the message counted for Sodexo, without asking for a review. */
const read = (text, knownTickers = []) => extractDiscordForecast(text, { author: 'a', postedAt: '2026-12-01T10:00:00Z', knownTickers });
const ticker = (text, known) => read(text, known).ticker;

test('A ticker is read whole, digits included', () => {
  for (const symbol of ['74SW.PA', 'AL2SI.PA', 'ALEO2.PA', 'ALI2S.PA', 'ALN4.PA', 'ALNN6.PA', 'ALU10.PA', 'CRBP2.PA', 'NR21.PA', 'S30.PA', 'AIR.PA', 'MC.PA', 'ASML.AS', '1COV.DE', '3IN.L', 'ENEL.MI']) {
    for (const text of [`Achat ${symbol} entrée 42 € objectif 50 € d'ici 6 mois`, `$${symbol} : long, entrée 42, 6 mois`, `(${symbol}) achat à 42 €, 6 mois`]) assert.equal(ticker(text), symbol, text);
    // The price that follows the ticker alone is recognised too.
    const { reference_price, direction } = read(`Rebond de ${symbol} à 42 €, objectif 50 €, 6 mois`);
    assert.deepEqual([reference_price, direction], [42, 'bull'], symbol);
  }
  assert.equal(ticker('Je préfère 74SW.PA à SW.PA'), '74SW.PA');
  assert.equal(ticker('SW.PA plutôt que 74SW.PA'), 'SW.PA');
});

test('What only looks like a ticker is left alone', () => {
  for (const text of ['Achat ABCDEFGHI.PA', 'Filiale S.L en Espagne', 'Société S.A.L à 12', 'environ 200.L', 'air.pa', 'AIR.PARIS', 'Achat de 5M.', 'capitalisation $5B', 'gain de $200']) assert.equal(ticker(text), null, text);
});

test('Forms that only a followed stock explains', () => {
  assert.equal(ticker('Achat G.MI'), null);
  assert.equal(ticker('Achat G.MI', ['G.MI']), 'G.MI');
  assert.equal(ticker('Achat G.MI puis ENEL.MI'), 'ENEL.MI');
  for (const [text, known, expected] of [
    ['$AIR long', ['AIR.PA'], 'AIR.PA'], ['$AAPL long', [], 'AAPL'], ['$AAPL long', ['AAPL'], 'AAPL'], ['$F long', [], null], ['$F long', ['F'], 'F'], ['$BRK-B long', ['BRK-B'], 'BRK-B'],
    ['$S30 long', ['S30.PA'], 'S30.PA'], ['$74SW long', ['SW.PA', '74SW.PA'], '74SW.PA'], ['$5B puis $AAPL', [], 'AAPL'], ['$AAPL puis AIR.PA', ['AAPL'], 'AIR.PA'],
  ]) assert.equal(ticker(text, known), expected, text);
});

test('A stored message only counts for the stock it names', (t) => {
  const row = (o = {}) => ({ raw_text: 'Achat 74SW.PA entrée 42 €, 6 mois', ticker: '74SW.PA', reference_price: 42, ...o });
  assert.equal(matchesItsMessage(row()), true);
  assert.equal(matchesItsMessage(row({ ticker: 'SW.PA' })), false, 'attached to Sodexo by the former rule');
  assert.equal(matchesItsMessage(row({ reference_price: 43 })), false);
  assert.equal(matchesItsMessage(row({ raw_text: 'Achat $AIR entrée 42 €', ticker: 'AIR.PA' })), true);
  assert.equal(matchesItsMessage(row({ raw_text: 'Achat $AIR entrée 42 €', ticker: null })), false);
  assert.equal(matchesItsMessage(row({ raw_text: 'Achat Airbus entrée 42 €', ticker: 'AIR.PA' })), true, 'a message without a ticker says nothing against it');

  // The score of an author: the same resolved message, for the stock it names and for the other one.
  const db = freshDb(); t.after(() => db.close());
  const add = db.prepare(`INSERT INTO discord_forecasts (id, raw_text, author, posted_at, ticker, direction, reference_price, deadline, extraction_confidence, needs_human_review, status, resolved_price, source, created, updated,
    outcome_quote_date, outcome_quote_source, outcome_quote_verified_at, outcome_quote_verification) VALUES (?, 'Achat 74SW.PA entrée 42 €', ?, '2026-10-01T08:00:00Z', ?, 'bull', 42, '2026-11-20', 1, 0, 'réalisée', 50, 'live:discord', 'x', '2026-11-20T18:00:00Z', '2026-11-20', 'live:x', '2026-11-20T17:45:00Z', 'attested')`);
  add.run('right', 'anna', '74SW.PA'); add.run('wrong', 'paul', 'SW.PA');
  const score = (author) => { const s = getVerifiedContributorScore(db, author, { now: new Date('2026-12-01T10:00:00Z') }); return [s.n_resolved, s.n_correct, s.n_ineligible]; };
  assert.deepEqual([score('anna'), score('paul')], [[1, 1, 0], [0, 0, 1]]);
});
