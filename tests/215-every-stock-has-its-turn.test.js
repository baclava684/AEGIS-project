import test from 'node:test';
import assert from 'node:assert/strict';
import { isUsListing, visitFollowed } from '../src/ingestion/checkpoints.js';
import { IngestionService } from '../src/ingestion/connectors.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

const logger = { info() {}, warn() {}, error() {} };
const market = (tickers) => { const db = freshDb(); for (const ticker of tickers) addCompany(db, ticker); db.prepare('UPDATE companies SET watchlist = 1').run(); return db; };
const names = (prefix, n, suffix = '') => Array.from({ length: n }, (_, i) => `${prefix}${String.fromCharCode(65 + i)}${suffix}`);

test('Followed stocks: a pass goes on where the previous one stopped, and comes back to the first', async () => {
  const db = market(names('S', 5));
  const pass = async (stopAt) => { const seen = []; await visitFollowed(db, 'x', { limit: 2 }, async (ticker) => { seen.push(ticker); return ticker !== stopAt; }); return seen.join(); };
  assert.deepEqual([await pass(), await pass(), await pass(), await pass()], ['SA,SB', 'SC,SD', 'SE,SA', 'SB,SC']);
  assert.deepEqual([await pass('SD'), await pass()], ['SD', 'SE,SA'], 'the pass after a refusal starts after the stock refused');
});

test('Followed stocks: fewer than the limit are all visited once at each pass, none is not an error', async () => {
  const seen = [];
  const db = market(['AAPL', 'MC.PA', 'MSFT']);
  for (let i = 0; i < 2; i += 1) await visitFollowed(db, 'x', { limit: 12, keep: isUsListing }, async (ticker) => { seen.push(ticker); });
  assert.deepEqual(seen, ['AAPL', 'MSFT', 'AAPL', 'MSFT']);
  await visitFollowed(market([]), 'x', { limit: 12 }, async () => assert.fail('no stock'));
});

test('American accounts are read however many European stocks come first in the alphabet', async () => {
  const db = market([...names('A', 14, '.PA'), 'MSFT', 'NVDA']);
  const asked = [];
  const ingestion = new IngestionService({ db, logger, enableLiveFetch: true, adapters: { sec_companyfacts: async (ticker) => { asked.push(ticker); return []; } } });
  await ingestion.fetchEarnings();
  assert.deepEqual(asked, ['MSFT', 'NVDA']);
});

test('News: a refusal for a European stock never stops the American ones', async () => {
  const db = market([...names('A', 3, '.PA'), 'MSFT', 'NVDA']);
  const asked = [];
  const ingestion = new IngestionService({ db, logger, enableLiveFetch: true, adapters: { news_finnhub: async (ticker) => { asked.push(ticker); if (ticker.includes('.')) throw new Error('403'); return []; } } });
  await ingestion.fetchNews();
  assert.deepEqual(asked, ['MSFT', 'NVDA', 'AA.PA']);
});
