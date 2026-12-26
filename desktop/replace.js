/**
 * Replaces a small file of the application (settings, version in use) by the one just written beside it. On Windows, an antivirus reading either of them is enough for the
 * replacement to be refused for some milliseconds, and the application then showed an error box while its window was being moved.
 */
import fs from 'node:fs';

const HELD = ['EPERM', 'EBUSY', 'EACCES'];

export function replaceNow(tmp, file, { tries = 6, waitMs = 40, platform = process.platform } = {}) {
  for (let left = tries - 1; ; left -= 1) {
    try { fs.renameSync(tmp, file); return; } catch (err) { if (platform !== 'win32' || !HELD.includes(err.code)) throw err; if (!left) break; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
  }
  // Still held: its content can often be written even so. Both files are a few hundred bytes, and one that is cut is read as the default settings.
  fs.copyFileSync(tmp, file); fs.rmSync(tmp, { force: true });
}
