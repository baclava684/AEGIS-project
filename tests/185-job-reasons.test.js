import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { degradedReasons } from '../src/scheduler/jobReasons.js';
import { buildHealthPayload } from '../src/routes/system.js';
import { I18N_CATALOG } from '../src/web/i18n.js';

const of = (details) => degradedReasons(JSON.stringify(details));

test('What a job recorded becomes a reason, and nothing private goes out', () => {
  assert.deepEqual(of({ sources_down: ['macro_ecb_fx', 'macro_ecb_fx'], sources_incomplete: ['news_rss'], failed_tickers: ['SECRET.PA'] }),
    [{ code: 'sources_down', items: ['macro_ecb_fx', 'news_rss'] }, { code: 'stocks_failed', count: 1 }]);
  assert.deepEqual(of({ pending: [{ id: 1, ticker: 'SECRET.PA' }], vault_pending: ['x'], failed: [{ id: 2, ticker: 'SECRET.PA' }] }).map(({ code, count }) => [code, count]), [['stocks_failed', 1], ['price_awaited', 1], ['notes_waiting', 1]]);
  assert.deepEqual(of({ failed_series: ['fred:X (no value since 2025-12)'], export_error: 'private text' }), [{ code: 'series_failed', count: 1 }, { code: 'discord_unreachable' }]);
  assert.deepEqual([of({ status: 'insufficient_history' }), of({ run_id: 'wf', tickers: 0 }), of({ status: 'waiting_for_data' }), of({ brier_alert_3w: true }), of({ vault: { created: false } })].map(([r]) => r.code),
    ['history_short', 'history_short', 'data_awaited', 'accuracy_low', 'notes_not_copied']);
  for (const nothing of [null, '', '{}', 'null', '{broken', '{"failed_tickers":[]}']) assert.deepEqual(degradedReasons(nothing), [{ code: 'not_recorded' }]);
});

test('Every reason is written in both languages', () => {
  const source = fs.readFileSync(new URL('../src/scheduler/jobReasons.js', import.meta.url), 'utf8');
  const codes = [...new Set([...source.matchAll(/'([a-z]+_[a-z_]+)'/g)].map((m) => m[1]))]
    .filter((code) => !['insufficient_history', 'skipped_insufficient_verified_history', 'waiting_for_data'].includes(code)); // statuses that are read, not reasons
  assert.equal(codes.length, 17, codes.join());
  assert.ok(Object.keys(I18N_CATALOG).length >= 2);
  for (const code of [...codes, 'failed']) for (const [locale, texts] of Object.entries(I18N_CATALOG)) assert.ok(texts[`reason.${code}`], `${locale} ${code}`);
});

test('On the demo data, every job that is incomplete says why', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-reasons-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipRecovery: true, configOverrides: { dbPath: path.join(dir, 'a.db'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'backups'),
    enableLiveFetch: false, enableLlm: false, enableScheduler: false, seedDemoData: true } });
  try {
    for (const job of ['forecast_daily', 'weekly_report', 'model_validation', 'strategy_validation', 'ingest_macro', 'integrity_check', 'healthcheck']) await ctx.scheduler.runJob(job);
    const { jobs } = buildHealthPayload(ctx);
    const incomplete = Object.entries(jobs).filter(([, job]) => job.last_status === 'degraded');
    assert.ok(incomplete.length >= 5, incomplete.map(([name]) => name).join());
    for (const [name, job] of incomplete) assert.notEqual(job.reasons[0]?.code, 'not_recorded', name);
    assert.deepEqual(jobs.forecast_daily.reasons.map((r) => r.code), ['layers_missing']); assert.ok(jobs.forecast_daily.reasons[0].items.includes('donnees_demo'));
    for (const [name, job] of Object.entries(jobs)) if (job.last_status !== 'degraded') assert.deepEqual(job.reasons, [], name);
    assert.equal(JSON.stringify(Object.values(jobs).map((job) => job.reasons)).includes('.PA'), false, 'no stock');
  } finally { ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('A collection of prices that brought every price, but not from every source, says which one did not answer', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-reasons-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipRecovery: true, configOverrides: { dbPath: path.join(dir, 'a.db'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'bk'),
    enableLiveFetch: false, enableLlm: false, enableScheduler: false, seedDemoData: true } });
  try {
    const answers = [{ degraded: true, sourcesDown: ['quotes_primary'] }, { degraded: true, sourcesDown: [], consensus: { status: 'disputed' } }, { degraded: false, sourcesDown: [] }]; let n = 0; const reasons = async () => { await ctx.scheduler.runJob('ingest_quotes'); return buildHealthPayload(ctx).jobs.ingest_quotes.reasons; };
    ctx.ingestion.fetchQuote = async () => answers[Math.min(n++, 2)];
    assert.deepEqual(await reasons(), [{ code: 'sources_down', items: ['quotes_primary'] }, { code: 'prices_disputed', count: 1 }]); assert.deepEqual(await reasons(), [], 'every source has answered');
    n = 0; ctx.ingestion.fetchQuote = async () => { if (n++) return { degraded: false, sourcesDown: [] }; throw new Error('private text'); }; assert.deepEqual(await reasons(), [{ code: 'stocks_failed', count: 1 }]);
  } finally { await ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
