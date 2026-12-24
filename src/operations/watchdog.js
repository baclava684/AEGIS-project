/**
 * Watchdog of the background service: a separate thread that kills the process when its main thread stopped answering for too long. The supervisor
 * (systemd, launchd, Task Scheduler) then starts it again, and the interrupted jobs are resumed by the scheduler.
 *
 * The thread counts its own ticks, not the time: a computer that sleeps stops both threads, and waking up is never taken for a freeze.
 */
import fs from 'node:fs';
import { Worker, isMainThread, workerData } from 'node:worker_threads';

const TICK_MS = 1000;

/**
 * @param {{ minutes: number, tickMs?: number }} options `minutes`: 0 = no watchdog. A long calculation is normal in AEGIS: stay well above it.
 * @returns {{ stop: () => void } | null}
 */
export function startWatchdog({ minutes, tickMs = TICK_MS }) {
  if (!(minutes > 0)) return null;
  const beats = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(new URL(import.meta.url), { execArgv: [], workerData: { aegisWatchdog: true, beats, tickMs, limit: Math.max(2, Math.ceil((minutes * 60_000) / tickMs)) } });
  worker.on('error', () => {}); // without its watchdog, AEGIS works as before
  worker.unref();
  const beat = setInterval(() => { Atomics.add(beats, 0, 1); }, tickMs);
  beat.unref();
  return { stop: () => { clearInterval(beat); worker.terminate(); } };
}

if (!isMainThread && workerData?.aegisWatchdog) {
  const { beats, tickMs, limit } = workerData;
  let last = Atomics.load(beats, 0); let silent = 0;
  setInterval(() => {
    const now = Atomics.load(beats, 0);
    silent = now === last ? silent + 1 : 0;
    last = now;
    if (silent < limit) return;
    // Written directly: the main thread is frozen, and would never print what a worker sends to `process.stderr`.
    try { fs.writeSync(2, `${JSON.stringify({ level: 'error', job: 'watchdog', message: 'The main thread no longer answers: the process is stopped, the supervisor starts it again.' })}\n`); } catch { /* no output */ }
    process.kill(process.pid, 'SIGKILL');
  }, tickMs);
}
