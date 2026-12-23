/**
 * First file run by the application: chooses the version to start, the packaged one or the last one received by update.
 *
 * It is the only code an update cannot replace, so it stays small. When it changes, or when an update needs another Electron or another
 * installer, increase SHELL here and `aegis.shell` in `package.json`: older installations then ask for the new installer.
 */
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import archive from 'original-fs';
import { pathToFileURL } from 'node:url';
import { Versions } from './updates.js';

const SHELL = 1;
app.setName('AEGIS');
if (process.env.AEGIS_USER_DATA) app.setPath('userData', path.resolve(process.env.AEGIS_USER_DATA));

/** Identity of the installed package: its commit, or its date for a package built by hand. */
function bundled() {
  try { return fs.readFileSync(path.join(import.meta.dirname, 'build', 'commit'), 'utf8').trim(); } catch { /* built by hand */ }
  try { return `build-${Math.round(archive.statSync(app.getAppPath()).mtimeMs)}`; } catch { return 'build'; }
}

// A second click on the icon must not switch the version of the instance that is running.
if (!app.requestSingleInstanceLock()) app.exit(0);
else {
  const versions = new Versions(path.join(app.getPath('userData'), 'updates')); let folder = null;
  if (app.isPackaged && process.env.AEGIS_UPDATE_SOURCE !== 'off') { try { folder = versions.start({ bundled: bundled(), shell: SHELL }); } catch { /* read-only profile: packaged version */ } }
  try { await import(folder ? pathToFileURL(path.join(folder, 'desktop', 'main.js')).href : './main.js'); } catch (err) {
    console.error(err);
    if (!folder || !versions.reject()) throw err;
    app.relaunch(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE, args: process.argv.slice(1) } : undefined); app.exit(1);
  }
}
