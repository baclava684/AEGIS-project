#!/usr/bin/env node
/**
 * Amorçage réel : crée (ou complète) la base configurée avec la liste de suivi déclarée, puis exécute
 * toute la chaîne de collecte réelle (référentiel, 10 ans de cours, dividendes, fondamentaux, change,
 * séries macro, information réglementée, actualités) et les prévisions. Aucune donnée de démonstration.
 *
 * Usage : npm run bootstrap:real            (base DB_PATH du .env)
 *         npm run bootstrap:real -- --force (relance même si des cours réels existent déjà)
 */
import { createAppContext } from '../src/app.js';
import { INITIAL_LOAD_JOBS, needsInitialLoad, runInitialLoad } from '../src/db/realWorkspace.js';
import { countDemoRows } from '../src/db/demoData.js';

const force = process.argv.includes('--force');
const ctx = await createAppContext({
  startScheduler: false,
  configOverrides: { seedDemoData: false },
});
try {
  if (!ctx.config.enableLiveFetch) {
    console.error('ENABLE_LIVE_FETCH=false : la collecte réelle est désactivée. Activez-la dans .env puis relancez.');
    process.exitCode = 2;
  } else if (countDemoRows(ctx.db) > 0) {
    console.error('Cette base contient des données de démonstration : utilisez une nouvelle base (DB_PATH) pour le mode réel.');
    process.exitCode = 2;
  } else if (!force && !needsInitialLoad(ctx.db)) {
    console.log('Des cours réels existent déjà : rien à faire (--force pour relancer la collecte complète).');
  } else {
    console.log(`Collecte réelle : ${INITIAL_LOAD_JOBS.join(', ')}`);
    const summary = await runInitialLoad(ctx.scheduler, {
      logger: ctx.logger,
      onStep: (s) => console.log(`  ${s.status === 'failed' ? '✗' : '✓'} ${s.job} — ${s.status}${s.rows != null ? `, ${s.rows} ligne(s)` : ''} (${s.ms} ms)`),
    });
    const counts = Object.fromEntries(['companies', 'quotes_daily', 'dividends', 'earnings', 'macro_signals', 'macro_observations', 'regulatory_publications', 'news', 'forecasts']
      .map((t) => [t, ctx.db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get().c]));
    console.log(JSON.stringify({ summary, counts }, null, 2));
    if (summary.some((s) => s.status === 'failed')) process.exitCode = 1;
  }
} finally {
  await ctx.scheduler.drain?.();
  ctx.close();
}
