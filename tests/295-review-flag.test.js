import test from 'node:test';
import assert from 'node:assert/strict';
import { referenceLabel } from '../src/engine/pipeline/forecast.js';
import { ingestPrices } from '../src/engine/pipeline/ingest.js';
import { marketDate } from '../src/engine/marketQuotes.js';
import { addBar, addCompany, freshDb, sessions } from './helpers/market-fixture.js';

/**
 * Seen on a new installation on 25 December 2026: the page of Airbus said "verified close" and, beside it, "recorded but unattested", of the same price. The price had been attested a few
 * milliseconds after the start of the analysis, and was compared with that start. The latest session was then left out of the volatility too.
 */
test('A close attested just after the start of the analysis is attested, and counts in the measures', async (t) => {
  const db = freshDb(); t.after(() => db.close()); const T = 'AIR.PA'; addCompany(db, T); const now = new Date(); const today = marketDate(now, 'Europe/Paris');
  const days = sessions(61, new Date(now.getTime() - 86_400_000 * 2).toISOString().slice(0, 10)); const price = (i) => 100 + 5 * Math.sin(i / 3); const last = days.at(-1);
  days.slice(0, -1).forEach((d, i) => addBar(db, T, d, { open: price(i), high: price(i) + 1, low: price(i) - 1, close: price(i), source: 'quotes_history:yahoo-chart' }));
  db.prepare("UPDATE quotes_daily SET close_verified_at = ?, close_verification = 'Daily bar'").run(new Date(now.getTime() - 1000).toISOString());
  const quote = (verifiedAt) => ({ data: { ticker: T, date: last, close: 104, source: 'quotes_fallback:chart-json', close_verified_at: verifiedAt, close_verification: 'Daily bar' }, degraded: false, sourcesDown: [] });
  const run = (at) => ({ ticker: T, now: at, nowMs: at.getTime(), quoteToday: today, timezone: 'Europe/Paris' });
  const slow = { fetchQuote: async () => { await new Promise((resolve) => { setTimeout(resolve, 15); }); return quote(new Date().toISOString()); } };
  const market = await ingestPrices({ db, ingestion: slow, logger: null }, run(now)); assert.equal(market.referenceVerified, true); assert.equal(referenceLabel(market, 'Recorded but unattested'), 'Attested close');
  assert.equal(market.marketFeatures.sample_size ?? market.marketFeatures.returns.length + 1, 61, 'the 60 sessions before, and this one');
  // An analysis of the past still refuses what was attested after it.
  const past = new Date(now.getTime() - 3_600_000); const replay = await ingestPrices({ db, ingestion: { fetchQuote: async () => quote(new Date().toISOString()) }, logger: null }, run(past)); assert.equal(replay.referenceVerified, false); assert.equal(referenceLabel(replay, 'Recorded but unattested'), 'Recorded but unattested');
});
