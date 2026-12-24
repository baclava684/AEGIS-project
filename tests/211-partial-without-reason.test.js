import test from 'node:test';
import assert from 'node:assert/strict';
import { ingestDiscordMessage } from '../src/engine/discord.js';
import { createLlmRouter } from '../src/engine/llm.js';
import { JobScheduler } from '../src/scheduler/scheduler.js';
import { addCompany, freshDb } from './helpers/market-fixture.js';

const logger = { info() {}, warn() {}, error() {} };
const jobs = (db, rest = {}) => new JobScheduler({ db, vault: {}, ingestion: {}, pipeline: {}, logger, ...rest });
const send = (db, text) => assert.equal(ingestDiscordMessage(db, { author: 'a', raw_text: text, posted_at: '2026-03-02T10:00:00Z' }, { knownTickers: ['AIR.PA', 'AAPL'] }).accepted, true, text);

test('Discord: a forecast that waits for a person does not make the job partial at every run', async () => {
  const db = freshDb();
  addCompany(db, 'AIR.PA');
  send(db, '$AIR.PA cours 150, on regarde 2026-03-16');
  const run = await jobs(db).runJob('discord_ingest');
  assert.deepEqual([run.status, run.details.resolution, run.details.pending], ['ok', { due: 1, resolved: 0, skipped: 1, to_review: 1 }, []]);
});

test('Discord: a close that should be there and is missing still does, and says why; one that cannot be there yet does not', async (t) => {
  const db = freshDb();
  for (const ticker of ['AIR.PA', 'AAPL']) addCompany(db, ticker);
  send(db, 'Achat $AAPL à 150, objectif 170 pour le 2026-03-16');
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-16T19:00:00Z') });
  assert.equal((await jobs(db).runJob('discord_ingest')).status, 'ok', 'New York has not closed');
  send(db, 'Achat $AIR.PA à 150, objectif 170 pour le 2026-03-16');
  t.mock.timers.setTime(Date.parse('2026-03-16T19:30:00Z'));
  const scheduler = jobs(db);
  const run = await scheduler.runJob('discord_ingest');
  assert.deepEqual([run.status, run.details.pending.map((row) => row.ticker)], ['degraded', ['AIR.PA']]);
  assert.deepEqual(scheduler.getJobsStatus().discord_ingest.reasons, [{ code: 'price_awaited', count: 1 }]);
});

test('Language models: a provider kept in reserve is not a failure, one that fails is', async () => {
  const provider = (id) => ({ id, name: id, keyless: true, baseUrl: `https://${id}.example/v1`, model: 'm', models: ['m'], priority: 1 });
  const answer = { ok: true, status: 200, headers: new Headers(), json: async () => ({ choices: [{ message: { content: '{"narrative":"x","tilt":0}' } }] }), text: async () => '' };
  const run = async (health) => {
    const db = freshDb();
    addCompany(db, 'AIR.PA');
    return jobs(db, { pipeline: { llm: { getHealth: () => health }, runForCompany: async () => ({ forecast: { degraded: false } }) } }).runJob('llm_analyze');
  };
  const router = createLlmRouter({ providers: [provider('first'), provider('reserve')], fetchImpl: async () => answer });
  await router.analyzeLayer('macro', { ticker: 'AIR.PA', direction: 0 });
  const health = router.getHealth();
  assert.equal(health.sourcesUnverified.length, 1, JSON.stringify(health.sourcesUnverified));
  assert.equal((await run(health)).status, 'ok');
  assert.equal((await run({ ...health, sourcesDown: ['llm_first'] })).status, 'degraded');
});
