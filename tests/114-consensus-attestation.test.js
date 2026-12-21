import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { attestConsensusClose } from '../src/ingestion/quoteHistory.js';
import { hasVerifiedClose } from '../src/engine/marketQuotes.js';
import { createAppContext } from '../src/app.js';

const AFTER_CLOSE = new Date('2026-12-16T18:00:00Z'); // 19:00 à Paris : clôture 17:30 + 1 h atteinte
const quote = (extra = {}) => ({ ticker: 'AIR.PA', date: '2026-12-16', open: 100, high: 102, low: 99, close: 101, volume: 1000, source: 'consensus:stooq+yahoo_chart', ...extra });
const consensus = (extra = {}) => ({
  status: 'consensus', spread_bps: 9.9,
  contributing: [{ provider_id: 'stooq' }, { provider_id: 'yahoo_chart' }],
  ...extra,
});

test('Attestation de consensus : deux fournisseurs distincts concordants, texte explicite', () => {
  const attested = attestConsensusClose(quote(), consensus(), { now: AFTER_CLOSE });
  assert.ok(hasVerifiedClose(attested, { now: AFTER_CLOSE }));
  assert.match(attested.close_verification, /2 fournisseurs distincts \(stooq, yahoo_chart\)/);
  assert.match(attested.close_verification, /écart maximal 9\.9 pb/);
});

test('Attestation de consensus : refusée si contestée, démonstration, trop tôt ; un seul fournisseur → attestation simple', () => {
  assert.equal(attestConsensusClose(quote(), consensus({ status: 'disputed' }), { now: AFTER_CLOSE }).close_verified_at, undefined, 'clôture contestée jamais attestée');
  assert.equal(attestConsensusClose(quote({ source: 'seed:demo' }), consensus(), { now: AFTER_CLOSE }).close_verified_at, undefined);
  assert.equal(attestConsensusClose(quote(), consensus(), { now: new Date('2026-12-16T16:00:00Z') }).close_verified_at, undefined, 'avant clôture + 1 h');
  const sameProvider = attestConsensusClose(quote(), consensus({ contributing: [{ provider_id: 'yahoo_chart' }, { provider_id: 'yahoo_chart' }] }), { now: AFTER_CLOSE });
  assert.ok(sameProvider.close_verified_at, 'un seul fournisseur : attestation ordinaire');
  assert.doesNotMatch(sameProvider.close_verification, /fournisseurs distincts/, 'jamais présentée comme un recoupement');
  assert.equal(attestConsensusClose(null, consensus()), null);
});

test('Mode consensus de bout en bout : la ligne enregistrée est attestée (défaut corrigé), une divergence ne l’est pas', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-consensus-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'bk') } });
  try {
    // Séance close depuis plus d'une heure, à la date du jour à Paris moins un jour ouvré : on fixe une date passée.
    const day = '2026-12-16';
    ctx.ingestion.adapters.quotes_primary = async (ticker) => ({ ticker, date: day, open: 100, high: 102, low: 99, close: 101, volume: 1000, currency: 'EUR', source: 'mock1' });
    ctx.ingestion.adapters.quotes_fallback = async (ticker) => ({ ticker, date: day, open: 100, high: 102, low: 99, close: 101.05, volume: 1000, currency: 'EUR', source: 'mock2' });
    const agreed = await ctx.ingestion.fetchQuote('AIR.PA', { forceRefresh: true, mode: 'consensus', maxSources: 2 });
    assert.equal(agreed.consensus.status, 'consensus');
    const row = ctx.db.prepare('SELECT source, close_verified_at, close_verification FROM quotes_daily WHERE ticker = ? AND date = ?').get('AIR.PA', day);
    assert.match(row.source, /^consensus:/);
    assert.ok(row.close_verified_at, 'ligne de consensus attestée');
    assert.match(row.close_verification, /fournisseurs distincts/);

    ctx.ingestion.adapters.quotes_fallback = async (ticker) => ({ ticker, date: day, open: 100, high: 102, low: 99, close: 140, volume: 1000, currency: 'EUR', source: 'mock2' });
    const disputed = await ctx.ingestion.fetchQuote('AIR.PA', { forceRefresh: true, mode: 'consensus', maxSources: 2 });
    assert.equal(disputed.consensus.status, 'disputed');
    assert.equal(disputed.degraded, true);
    const after = ctx.db.prepare('SELECT close_verified_at FROM quotes_daily WHERE ticker = ? AND date = ? AND source NOT LIKE ?').all('AIR.PA', day, 'consensus:%');
    assert.ok(after.every((r) => r.close_verified_at === null), 'clôture contestée : aucune attestation');
  } finally { ctx.close(); }
});
