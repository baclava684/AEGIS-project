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
  assert.deepEqual(read("Il a une idée : l’or, all in, T'es sûr ?")[0], []);
  assert.deepEqual(read('Momentum sur $T et $A, puis ALL')[0], ['A', 'T', 'ALL']);
  assert.deepEqual(read('Momentum sur AIR.PARIS')[0], []);
});

test('"Sans" excludes the stocks that follow it, and nothing else', () => {
  assert.deepEqual(read('Stratégie momentum sans levier sur AIR.PA'), [['AIR.PA'], []]);
  assert.deepEqual(read('Momentum sur MC.PA, hors AIR.PA et OR.PA, 3 ans'), [['MC.PA'], ['AIR.PA', 'OR.PA']]);
  assert.deepEqual(read("Dividendes sans l'action LVMH ni Airbus SE, sans levier"), [[], ['MC.PA', 'AIR.PA']]);
  assert.deepEqual(read('Momentum without AIR.PA.'), [[], ['AIR.PA']]);
});

const paris = [['AIR.PA', 'Airbus SE', 1, ['Airbus', 'A320']], ['TTE.PA', 'TotalEnergies SE', 1, ['Total', 'TTE']], ['MC.PA', 'LVMH Moët Hennessy Louis Vuitton', 1, ['LVMH', 'Dior']], ['OR.PA', "L'Oréal SA", 1, []], ['ORA.PA', 'ORANGE', 0, []],
  ['CDI.PA', 'CHRISTIAN DIOR SE', 0, []], ['PUB.PA', 'PUBLICIS GROUPE SA', 0, []], ['ACA.PA', 'CREDIT AGRICOLE S.A.', 0, []], ['BB.PA', 'SOCIETE BIC', 0, []], ['SK.PA', 'SEB S.A.', 0, []], ['74SW.PA', '74SOFTWARE', 0, []]]
  .map(([ticker, name, watchlist, aliases]) => ({ ticker, name, watchlist, aliases_json: JSON.stringify(aliases), sector: null }));
const inParis = (text) => { const { tickers, exclusions } = parseIdea(text, { companies: paris }); return [tickers.sort(), exclusions.sort()]; };

test('A stock is recognised by its usual name, with or without its accents and its legal form', () => {
  for (const [text, tickers, exclusions = []] of [
    ['Dividendes Airbus', ['AIR.PA']], ['momentum sur airbus et lvmh', ['AIR.PA', 'MC.PA']], ["volatilité de L’Oréal, Publicis et Crédit Agricole", ['ACA.PA', 'OR.PA', 'PUB.PA']],
    ["tendance d'Airbus, hors LVMH et L’Oréal", ['AIR.PA'], ['MC.PA', 'OR.PA']], ['BIC et SEB sur 5 ans', ['BB.PA', 'SK.PA']], ["Airbus's dividend", ['AIR.PA']], ['Christian Dior seul', ['CDI.PA']], ['Dior et Christian Dior', ['CDI.PA', 'MC.PA']],
    ['Total et Orange', ['ORA.PA', 'TTE.PA']], ['momentum sans Airbus', [], ['AIR.PA']], ['momentum sur 74Software', ['74SW.PA']],
  ]) assert.deepEqual(inParis(text), [tickers, exclusions], text);
});

test('An ordinary word is not a company', () => {
  for (const text of ['Rendement total de 5 %', 'une orange et un bic', 'un crédit et un seb', 'un aribus', 'Airbusiness', 'non-Airbus', 'publicis']) assert.deepEqual(inParis(text), [[], []], text);
});

test('A horizon given in months is read', () => {
  assert.deepEqual(['3 mois', '12 months', '18 mois', '48 mois', '2 ans', '10 years', 'un mois'].map((text) => parseIdea(`Momentum sur ${text}`, { companies: paris }).horizon), ['1A', '1A', '3A', '5A', '3A', '5A', null]);
});

test('No experiment is proposed on an excluded stock', () => {
  const db = freshDb();
  for (const ticker of ['AIR.PA', 'MC.PA']) addCompany(db, ticker);
  const { idea, actions } = buildProposal(db, 'Momentum sur MC.PA, hors AIR.PA, 3 ans');
  assert.deepEqual([idea.tickers, idea.exclusions], [['MC.PA'], ['AIR.PA']]);
  assert.equal(JSON.stringify(actions.filter((action) => action.kind !== 'save_strategy')).includes('AIR.PA'), false);
});
