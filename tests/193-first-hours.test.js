import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { runInitialLoad } from '../src/db/realWorkspace.js';
import { commandCenter } from '../src/routes/command.js';
import { I18N_CATALOG } from '../src/web/i18n.js';

test('The home page can follow the first collection, step by step, until the end', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-first-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipRecovery: true, configOverrides: { dbPath: path.join(dir, 'a.db'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'backups'), enableLiveFetch: false, enableLlm: false, enableScheduler: false, seedDemoData: false } });
  try {
    const system = () => commandCenter(ctx).system; assert.deepEqual([system().sequence, system().last_bar], [null, null], 'a new installation: no price, and it says so');
    const seen = []; ctx.scheduler.runJob = async (name) => { seen.push(system().sequence); if (name === 'forecast_run') throw new Error('down'); return { status: 'ok' }; };
    await runInitialLoad(ctx.scheduler, { jobs: ['ingest_quote_history', 'not_a_job', 'forecast_run', 'weekly_report'], first: true });
    assert.deepEqual(seen, [{ first: true, missed: false, step: 1, total: 3, job: 'ingest_quote_history' }, { first: true, missed: false, step: 2, total: 3, job: 'forecast_run' }, { first: true, missed: false, step: 3, total: 3, job: 'weekly_report' }]); assert.equal(system().sequence, null, 'finished, even when a step failed');
  } finally { ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Every step of the first collection has a name in both languages', async () => {
  const { INITIAL_LOAD_JOBS } = await import('../src/db/realWorkspace.js');
  for (const [locale, texts] of Object.entries(I18N_CATALOG)) for (const job of INITIAL_LOAD_JOBS) assert.ok(texts[`job.${job}`], `${locale} ${job}`);
});

test('A message that sends to an operation uses its real name', () => {
  for (const texts of Object.values(I18N_CATALOG)) assert.ok(texts['cc.noPricesLive'].includes(texts['ops.op.collect.title']), texts['cc.noPricesLive']);
});
