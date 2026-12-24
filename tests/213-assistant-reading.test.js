import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProposal, parseIdea } from '../src/engine/assistant.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

const companies = [['AIR.PA', 'Airbus SE'], ['MC.PA', 'LVMH'], ['OR.PA', "L'Oréal SA"], ['A', 'Agilent'], ['T', 'AT&T'], ['L', 'Loews'], ['ALL', 'Allstate'], ['AAPL', 'Apple'], ['GOOGL', 'Alphabet']]
  .map(([ticker, name]) => ({ ticker, name, sector: null }));
const read = (text) => { const { tickers, exclusions } = parseIdea(text, { companies }); return [tickers, exclusions]; };

test('A symbol is recognised at the end of a sentence, in brackets, after a dollar, in small letters', () => {
  for (const text of ['Momentum on AIR.PA.', 'Momentum (AIR.PA)', 'Momentum $AIR.PA, 3 ans', 'momentum sur air.pa !', 'AIR.PA']) assert.deepEqual(read(text), [['AIR.PA'], []], text);
  assert.deepEqual(read('Momentum sur AIR.PA, MC.PA et AAPL.')[0], ['AIR.PA', 'MC.PA', 'AAPL']);
  assert.deepEqual(read('momentum sur googl')[0], ['GOOGL']);
});

test('A piece of a word, or an ordinary word, is not a symbol', () => {
  assert.deepEqual(read('Momentum sur AIR.PA pour ma société, stratégie à suivre')[0], ['AIR.PA']);
  assert.deepEqual(read("Il a une idée : L’Oréal, all in, T'es sûr ?")[0], []);
  assert.deepEqual(read('Momentum sur $T et $A, puis ALL')[0], ['A', 'T', 'ALL']);
  assert.deepEqual(read('Momentum sur AIR.PARIS')[0], []);
});

test('"Sans" excludes the stocks that follow it, and nothing else', () => {
  assert.deepEqual(read('Stratégie momentum sans levier sur AIR.PA'), [['AIR.PA'], []]);
  assert.deepEqual(read('Momentum sur MC.PA, hors AIR.PA et OR.PA, 3 ans'), [['MC.PA'], ['AIR.PA', 'OR.PA']]);
  assert.deepEqual(read("Dividendes sans l'action LVMH ni Airbus SE, sans levier"), [[], ['MC.PA', 'AIR.PA']]);
  assert.deepEqual(read('Momentum without AIR.PA.'), [[], ['AIR.PA']]);
});

test('No experiment is proposed on an excluded stock', () => {
  const db = freshDb();
  for (const ticker of ['AIR.PA', 'MC.PA']) addCompany(db, ticker);
  const { idea, actions } = buildProposal(db, 'Momentum sur MC.PA, hors AIR.PA, 3 ans');
  assert.deepEqual([idea.tickers, idea.exclusions], [['MC.PA'], ['AIR.PA']]);
  assert.equal(JSON.stringify(actions.filter((action) => action.kind !== 'save_strategy')).includes('AIR.PA'), false);
});
