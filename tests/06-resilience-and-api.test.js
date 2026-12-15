import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { createHttpServer } from '../src/server.js';

test('Résilience, Scheduler, Sécurité API, Stratégies & MCP : source coupée -> mode dégradé ; job tué -> reprise sans doublon', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-res-'));
  let failPrimaryQuote = true;

  const ctx = await createAppContext({
    startScheduler: false,
    silentLogs: true,
    backoffMs: [10, 20, 30],
    configOverrides: {
      dbPath: path.join(tmp, 'res.db'),
      vaultPath: path.join(tmp, 'vault'),
      vaultBackupDir: path.join(tmp, 'backups'),
    },
    adapters: {
      quotes_primary: async () => {
        if (failPrimaryQuote) throw new Error('Timeout source primaire simulée');
        return { ticker: 'AIR.PA', date: '2026-12-01', close: 173.1, volume: 1200000, source: 'quotes_primary:ok' };
      },
    },
  });

  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Source primaire coupée 5 fois -> circuit breaker OPEN + bascule sur quotes_fallback + /health = degraded
    for (let i = 0; i < 5; i++) {
      const q = await ctx.ingestion.fetchQuote('AIR.PA', { forceRefresh: true });
      assert.equal(q.degraded, true);
      assert.ok(q.sourcesDown.includes('quotes_primary'));
    }
    assert.equal(ctx.ingestion.breakers.quotes_primary.state, 'OPEN');

    const healthDegraded = await (await fetch(`${base}/health`)).json();
    assert.equal(healthDegraded.status, 'degraded');
    assert.ok(healthDegraded.sources.sourcesDown.includes('quotes_primary'));

    // 2. Simulation d'un job tué brutalement (running + verrou orphelin) -> reprise au redémarrage sans doublon
    const beforeFiles = fs.readdirSync(path.join(tmp, 'vault', '01_Entreprises')).length;
    ctx.db.prepare(`
      INSERT INTO job_runs (id, job, started_at, status, attempt, rows, correlation_id)
      VALUES ('run_crashed_1', 'vault_sync', '2026-12-01T06:00:00Z', 'running', 1, 0, 'cor_crash')
    `).run();
    ctx.db.prepare(`
      INSERT OR REPLACE INTO job_locks (job, owner, acquired_at, expires_at)
      VALUES ('vault_sync', 'dead_worker', '2026-12-01T06:00:00Z', '2000-01-01T00:00:00Z')
    `).run();

    const recovery = await ctx.scheduler.recoverInterruptedJobs();
    assert.equal(recovery.recovered_count, 1);
    assert.equal(recovery.rerun_results[0].status, 'ok');
    const crashedRow = ctx.db.prepare("SELECT status FROM job_runs WHERE id = 'run_crashed_1'").get();
    assert.equal(crashedRow.status, 'recovered');
    const afterFiles = fs.readdirSync(path.join(tmp, 'vault', '01_Entreprises')).length;
    assert.equal(afterFiles, beforeFiles, 'La reprise après crash ne doit créer aucun doublon');

    // 3. Sécurité API & scopes MCP : sans clé -> 401 ; clé read:data sur write:analyses -> 403 ; clé admin -> 200
    const noKeyRes = await fetch(`${base}/api/v1/mcp/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'list_open_forecasts', arguments: {} }),
    });
    assert.equal(noKeyRes.status, 401);

    const readOnly = ctx.security.createApiKey({ name: 'Agent Lecture', scopes: ['read:data'] });
    const forbiddenRes = await fetch(`${base}/api/v1/mcp/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${readOnly.key}` },
      body: JSON.stringify({ tool: 'run_forecast', arguments: { ticker: 'AIR.PA' } }),
    });
    assert.equal(forbiddenRes.status, 403);

    const okMcpRes = await fetch(`${base}/api/v1/mcp/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ctx.config.defaultAdminApiKey}` },
      body: JSON.stringify({ tool: 'get_company_context', arguments: { ticker: 'AIR.PA' } }),
    });
    assert.equal(okMcpRes.status, 200);
    const mcpBody = await okMcpRes.json();
    assert.equal(mcpBody.result.ticker, 'AIR.PA');

    // Vérifier journalisation audit_log
    const auditCount = ctx.db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'mcp:get_company_context'").get().c;
    assert.ok(auditCount >= 1);

    // 4. Formulaire /api/v1/access-requests : honeypot -> 400 ; valide -> 201 ; 6e appel -> 429
    const hpRes = await fetch(`${base}/api/v1/access-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prenom: 'Bot', nom: 'Spam', email: 'bot@x.fr', profil: 'particulier', objectif: 'test spam', rgpd: true, _company: 'EvilCorp' }),
    });
    assert.equal(hpRes.status, 400);

    for (let i = 0; i < 4; i++) {
      const okReq = await fetch(`${base}/api/v1/access-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prenom: 'Claire', nom: 'Martin', email: `claire${i}@meridien.local`, profil: 'particulier', objectif: 'Suivi actions européennes à dividendes', rgpd: true }),
      });
      assert.equal(okReq.status, 201);
    }
    // 6e requête sur la même IP (1 honeypot + 4 valides = 5 déjà comptées) -> 429
    const rlRes = await fetch(`${base}/api/v1/access-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prenom: 'Claire', nom: 'Martin', email: 'c5@meridien.local', profil: 'particulier', objectif: 'Test rate limit', rgpd: true }),
    });
    assert.equal(rlRes.status, 429);

    // 5. Génération de stratégie via API -> persistée DB + Vault
    const stratRes = await fetch(`${base}/api/v1/strategies/propose`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ctx.config.defaultAdminApiKey}` },
      body: JSON.stringify({ name: 'Europe Dividendes Test', risk_level: 'faible', max_drawdown_pct: 12, yield_ratio: 70 }),
    });
    assert.equal(stratRes.status, 201);
    const strat = await stratRes.json();
    assert.equal(strat.status, 'proposée');
    assert.ok(fs.existsSync(path.join(tmp, 'vault', '07_Strategies', `STRAT--${strat.slug}.md`)));
  } finally {
    server.close();
    ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
