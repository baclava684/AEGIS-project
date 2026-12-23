/**
 * Windows icons: the taskbar image at its exact size, and shortcuts made by hand before the application existed.
 *
 * Those shortcuts start `<project>\assets\desktop\<name>.bat` and keep the icon file chosen on the day they were made: no installer
 * ever touches them. They get the icon and the name of the application. What they open does not change, unless the script is gone.
 */
import path from 'node:path';

/** Windows draws taskbar icons at 24 px, times the scale of the screen. Any other size is resampled, therefore blurred. */
export const TASKBAR_SIZES = Object.freeze([24, 30, 36, 42, 48, 54, 60, 72]);
export const taskbarSize = (scale) => TASKBAR_SIZES.find((n) => n >= Math.round(24 * (Number(scale) || 1))) ?? TASKBAR_SIZES.at(-1);

const win = path.win32;
const LAUNCHER = /^"?([a-z]:\\[^"]*?)\\assets\\desktop\\[^\\"]+\.bat"?$/i;
/** Project folder of a former launcher shortcut, null for every other shortcut. */
export function launcherRoot(target) { return LAUNCHER.exec(String(target || '').trim())?.[1] ?? null; }
const same = (a, b) => Boolean(a && b) && win.normalize(a).replace(/\\$/, '').toLowerCase() === win.normalize(b).replace(/\\$/, '').toLowerCase();

/**
 * What to do with one shortcut, null if it is not a former launcher or is already right.
 * `workspace` is the data folder the application opens by itself; `exists` tests a path; `pinned` = taskbar, where the name is not shown.
 */
export function planRepair({ file, target, icon, exe, workspace, exists, pinned = false }) {
  const root = launcherRoot(target); if (!root) return null;
  const script = win.join(root, 'assets', 'desktop', 'AEGIS.bat');
  const next = exists(target) ? target : exists(script) ? script : exe;
  const plan = { target: next, cwd: next === exe ? win.dirname(exe) : root, icon: exe };
  if (!pinned && !/^AEGIS\b/i.test(win.basename(file))) {
    const main = win.join(win.dirname(file), 'AEGIS.lnk');
    if (!exists(main)) plan.rename = main;
    // A second icon that opens the same data is only a duplicate: recycle bin. Otherwise its name says which folder it opens.
    else if (next === exe || same(root, workspace)) return { trash: true };
    else { const named = win.join(win.dirname(file), `AEGIS - ${win.basename(root)}.lnk`); if (!exists(named)) plan.rename = named; }
  }
  return plan.rename || !same(next, target) || !same(icon, exe) ? plan : null;
}
