import { runCommand } from '../src/cli/command.js';
import { createAppContext } from '../src/app.js';
import { ROOT_DIR } from '../src/config.js';
import { syncTechnicalMemory } from '../src/vault/techMemory.js';

await runCommand({ usage: 'Usage: npm run vault:sync   (writes every note again from the database; what a person wrote is kept)' }, async () => {
  const ctx = await createAppContext({ startScheduler: false, skipBootstrapSync: true });
  try {
    const res = await ctx.vault.syncAllFromDb(ctx.db);
    const technical = await syncTechnicalMemory(ctx.vault, { rootDir: ROOT_DIR, providers: ctx.providers });
    const git = await ctx.vault.gitBackup();
    const integrity = await ctx.vault.integrityCheck();
    console.log(JSON.stringify({ sync: res, technical, git, integrity }, null, 2));
  } finally {
    ctx.close();
  }
});
