// @ts-check
/**
 * Files that another program holds for a moment. On Windows, an antivirus, Obsidian, a search index or a cloud folder reading a file is enough for its
 * replacement or its removal to be refused, often for a few milliseconds. The writing of a note was then given up until the next synchronization.
 */
import fs from 'node:fs';
import { settle, settleNow } from './durableFile.js';

const HELD = new Set(['EPERM', 'EACCES', 'EBUSY']);
/** @param {unknown} err */
const isHeld = (err) => HELD.has(String(/** @type {{ code?: string } | null} */ (err)?.code));
/** @param {number} ms */
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
/** @param {number} ms */
const pauseNow = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** 1.3 s in all: longer, the file is refused for another reason (read-only, rights) and the person must know. */
const WAITS_MS = [10, 20, 40, 80, 160, 320, 640];
/** The waiting in vain of a folder in one minute. A folder that refuses everything must not take a second for each of a thousand notes, while its lock is held. */
const MINUTE_MS = 60_000;
const WAITED_AT_MOST_MS = 5_000;

/**
 * Tries again for a moment what Windows refuses because a file is held. Elsewhere, such a refusal is final: one try.
 * One object for each folder: it counts the time already spent waiting there for nothing. A busy antivirus that ends by letting every note go costs nothing.
 */
export class Patience {
  #spent = 0;
  #since = 0;

  /** @param {{ platform?: string, waits?: number[], atMostMs?: number }} [options] */
  constructor({ platform = process.platform, waits = WAITS_MS, atMostMs = WAITED_AT_MOST_MS } = {}) { this.waits = platform === 'win32' ? waits : []; this.atMostMs = atMostMs; }

  /** @template T @param {() => T} work @returns {Promise<T>} */
  async try(work) {
    let waited = 0;
    for (let i = 0; ; i += 1) {
      try { const result = work(); this.#spent = Math.max(0, this.#spent - waited); return result; }
      catch (err) { if (!isHeld(err) || i >= this.waits.length || !this.#mayWait(this.waits[i])) throw err; }
      waited += this.waits[i]; await pause(this.waits[i]);
    }
  }

  /** @param {number} ms */
  #mayWait(ms) {
    if (Date.now() - this.#since > MINUTE_MS) { this.#since = Date.now(); this.#spent = 0; }
    if (this.#spent + ms > this.atMostMs) return false;
    this.#spent += ms; return true;
  }
}

/** Tries of a finished copy: a large file that was just written is read by the antivirus for longer than a note. Two seconds, on Windows. */
const COPY_TRIES = 10;
/** @param {string} platform @param {number} attempt @param {unknown} err */
const isFinal = (platform, attempt, err) => platform !== 'win32' || attempt >= COPY_TRIES || !isHeld(err);

/** Gives a finished copy its name, once it is on the disk. */
export async function finishCopy(/** @type {string} */ part, /** @type {string} */ dest, { rename = fs.renameSync, waitMs = 200, platform = String(process.platform) } = {}) {
  await settle(part);
  for (let attempt = 1; ; attempt += 1) {
    try { rename(part, dest); return; }
    catch (err) { if (isFinal(platform, attempt, err)) throw err; await pause(waitMs); }
  }
}

/** The same for the restoration of the database, which happens before anything else runs. */
export function finishCopyNow(/** @type {string} */ part, /** @type {string} */ dest, { rename = fs.renameSync, waitMs = 200, platform = String(process.platform) } = {}) {
  settleNow(part);
  for (let attempt = 1; ; attempt += 1) {
    try { rename(part, dest); return; }
    catch (err) { if (isFinal(platform, attempt, err)) throw err; pauseNow(waitMs); }
  }
}
