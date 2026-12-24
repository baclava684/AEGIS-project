/**
 * Two AEGIS on the same database would run each job twice. The service therefore waits while the port is in use, by the desktop application for example,
 * and takes over when it is free. In the other direction, the desktop application already uses an AEGIS that is running (`desktop/server-process.js`).
 */
import net from 'node:net';

/** @param {number} port @param {string} host @returns {Promise<boolean>} */
export function portIsFree(port, host) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, host, () => probe.close(() => resolve(true)));
  });
}

/**
 * @param {{ port: number, host: string, everyMs?: number, onWait?: () => void, signal?: AbortSignal | null, isFree?: typeof portIsFree }} options
 * @returns {Promise<boolean>} false when the wait was interrupted
 */
export async function waitForPort({ port, host, everyMs = 15_000, onWait = () => {}, signal = null, isFree = portIsFree }) {
  for (let tries = 0; !signal?.aborted; tries += 1) {
    if (await isFree(port, host)) return true;
    if (tries === 0) onWait();
    await new Promise((resolve) => {
      const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(undefined); };
      const timer = setTimeout(done, everyMs);
      signal?.addEventListener('abort', done);
    });
  }
  return false;
}
