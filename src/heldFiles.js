// @ts-check
/**
 * Files that another program holds for a moment. On Windows, an antivirus, Obsidian, a search index or a cloud folder reading a file is enough for its
 * replacement or its removal to be refused, often for a few milliseconds. The writing of a note was then given up until the next synchronization.
 */
import fs from 'node:fs';

const HELD = new Set(['EPERM', 'EACCES', 'EBUSY']);
/** @param {any} err */
const isHeld = (err) => HELD.has(err?.code);
/** @param {number} ms */
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
/** @param {number} ms */
const pauseNow = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** 1.3 s in all: longer, the file is refused for another reason (read-only, rights) and the person must know. */
const WAITS_MS = [10, 20, 40, 80, 160, 320, 640];
/** Waits in vain, one after the other, after which there is no more waiting: a folder that refuses everything must not take a second for each of a thousand notes. */
const IN_VAIN = 3;

/**
 * Tries again for a moment what Windows refuses because a file is held. Elsewhere, such a refusal is final: one try.
 * One object for each folder: it remembers whether waiting is of any use there.
 */
export class Patience {
  #inVain = 0;

  /** @param {{ platform?: string, waits?: number[] }} [options] */
  constructor({ platform = process.platform, waits = WAITS_MS } = {}) { this.waits = platform === 'win32' ? waits : []; }

  /** @template T @param {() => T} work @returns {Promise<T>} */
  async try(work) {
    const waits = this.#inVain < IN_VAIN ? this.waits : [];
    for (let i = 0; ; i += 1) {
      try { const result = work(); this.#inVain = 0; return result; }
      catch (err) {
        if (!isHeld(err)) throw err;
        if (i >= waits.length) { if (waits.length) this.#inVain += 1; throw err; }
      }
      await pause(waits[i]);
    }
  }
}

/** Gives a finished copy its name. A large file that was just written is read by the antivirus for longer than a note: two seconds. */
export async function finishCopy(/** @type {string} */ part, /** @type {string} */ dest, { rename = fs.renameSync, waitMs = 200 } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try { rename(part, dest); return; }
    catch (err) { if (attempt >= 10 || !isHeld(err)) throw err; await pause(waitMs); }
  }
}

/** The same for the restoration of the database, which happens before anything else runs. */
export function finishCopyNow(/** @type {string} */ part, /** @type {string} */ dest, { rename = fs.renameSync, waitMs = 200 } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try { rename(part, dest); return; }
    catch (err) { if (attempt >= 10 || !isHeld(err)) throw err; pauseNow(waitMs); }
  }
}
