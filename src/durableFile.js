// @ts-check
/**
 * Files that a power cut must not empty. A file written beside the old one, then given its name, always holds either the old text or the new one, except when the machine stops: the name can reach
 * the disk before the text. It then comes back empty, or full of zeros on Windows. The text is therefore sent to the disk first, as SQLite does.
 */
import fs from 'node:fs';

/** The disk has not kept the text. Any other refusal comes from a folder that does not know the request (some network and cloud folders): the file is written as well as it can be there. */
const LOST = new Set(['EIO', 'ENOSPC', 'EDQUOT']);
/** @param {unknown} err */
const tolerate = (err) => { if (LOST.has(String(/** @type {{ code?: string } | null} */ (err)?.code))) throw err; };

/**
 * A new file, on the disk when this ends. At once, and not in the background: a note is written under the lock of the notes, and whoever reads them would find it held for the whole time of a long
 * synchronization. One note takes less than a millisecond, some tens on a slow disk, and the pages are served between two notes.
 * @param {string} file @param {string} text
 */
export function writeSettledNow(file, text) {
  const fd = fs.openSync(file, 'wx', 0o600);
  try { fs.writeFileSync(fd, text, 'utf8'); try { fs.fsyncSync(fd); } catch (err) { tolerate(err); } } finally { fs.closeSync(fd); }
}

/** A finished copy, which can be large. Nothing is asked for a folder: its files are those of a copy, made again the next night. @param {string} file */
export async function settle(file) {
  try { const handle = await fs.promises.open(file, 'r+'); try { await handle.sync(); } finally { await handle.close(); } } catch (err) { tolerate(err); }
}

/** The same before anything else runs. @param {string} file */
export function settleNow(file) {
  try { const fd = fs.openSync(file, 'r+'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } } catch (err) { tolerate(err); }
}
