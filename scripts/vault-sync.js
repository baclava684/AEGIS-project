import { createAppContext } from '../src/app.js';

const ctx = await createAppContext({ startScheduler: false, skipBootstrapSync: true });
try {
  const res = await ctx.vault.syncAllFromDb(ctx.db);
  const git = await ctx.vault.gitBackup();
  const integrity = await ctx.vault.integrityCheck();
  console.log(JSON.stringify({ sync: res, git, integrity }, null, 2));
} finally {
  ctx.close();
}
