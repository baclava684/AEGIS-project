import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { latestMacros } from '../src/engine/macroSnapshot.js';
import { createHttpServer } from '../src/server.js';
import { freshDb } from './helpers/market-fixture.js';

const NOW = '2026-12-24T10:00:00.000Z';
function record(db, rows) {
  const insert = db.prepare(`INSERT INTO macro_signals (id, theme, indicator, value, unit, period, direction, impact_duration_days, severity, sectors_json, source, schema_version, created, updated)
    VALUES (?, 'x', ?, 1, '%', ?, 0, 30, ?, '[]', 'live:test', 1, ?, ?)`);
  for (const [id, indicator, period, severity, created = '2026-12-24T06:00:00.000Z'] of rows) insert.run(id, indicator, period, severity, created, created);
}

test('Latest macro figures: one row per series, whatever its severity and its order of arrival, and nothing recorded later', () => {
  const db = freshDb();
  record(db, [['hicp_ea_2026-09', 'Inflation', '2026-09', 1], ['hicp_ea_2026-11', 'Inflation', '2026-11', 0.5], ['hicp_ea_2026-10', 'Inflation', '2026-10', 0.3], ['dfr_2026-12-23', 'Deposit rate', '2026-12-23', 0.9], ['dfr_2026-12-24', 'Deposit rate', '2026-12-24', 0.9, '2026-12-24T11:00:00.000Z']]);
  assert.deepEqual(latestMacros(db, NOW).map((m) => m.id), ['hicp_ea_2026-11', 'dfr_2026-12-23']);
  assert.deepEqual(latestMacros(db, '2026-12-24T12:00:00.000Z').map((m) => m.id), ['hicp_ea_2026-11', 'dfr_2026-12-24']);
});

test('Latest macro figures: a series that was renamed counts once, and a projection is not an observation', () => {
  const db = freshDb();
  record(db, [['cpi_us_2026-10', 'Old label', '2026-10', 1], ['cpi_us_2026-11', 'New label', '2026-11', 0.2], ['imf_ngdp_rpch_fra_2026', 'Growth, France', '2026', 0.35], ['imf_ngdp_rpch_fra_2031', 'Growth, France', '2031', 0.35], ['typed by hand 1', 'Own indicator', '2026-01', 0.1], ['typed by hand 2', 'Own indicator', '2026-02', 0.1]]);
  assert.deepEqual(latestMacros(db, NOW).map((m) => m.id), ['cpi_us_2026-11', 'imf_ngdp_rpch_fra_2026', 'typed by hand 2']);
});

test('Calendar: the latest macro figures, the most severe first', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-calendar-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipRecovery: true, configOverrides: { dbPath: path.join(dir, 'a.db'), vaultPath: path.join(dir, 'v'), vaultBackupDir: path.join(dir, 'b'), enableLiveFetch: false, enableLlm: false, enableScheduler: false, seedDemoData: false } });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  try {
    record(ctx.db, [['hicp_ea_2026-09', 'Inflation', '2026-09', 1], ['hicp_ea_2026-11', 'Inflation', '2026-11', 0.5], ['dfr_2026-12-23', 'Deposit rate', '2026-12-23', 0.9]].map((row) => [...row, '2026-01-01T00:00:00.000Z']));
    const { macro } = await (await fetch(`http://127.0.0.1:${server.address().port}/api/v1/calendar`)).json();
    assert.deepEqual(macro.map((m) => [m.indicator, m.period]), [['Deposit rate', '2026-12-23'], ['Inflation', '2026-11']]);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => { server.close(resolve); });
    ctx.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
