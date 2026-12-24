import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Calls the free sources for real, and tells an outage from a change (`npm run check:sources`, every week in GitHub Actions).
 *
 * Recorded answers prove that AEGIS still reads what a source answered one day. They cannot tell that the source has changed since: three
 * Eurostat series stopped in 2026 without a failed test. An outage is not worth a warning, it ends by itself. A change needs a correction.
 *
 *  - `ok`: everything was collected;
 *  - `unavailable`: the source did not answer, limited the number of calls or had an internal error. To be tried again;
 *  - `changed`: it answered, and AEGIS can no longer use the answer.
 */

/** @typedef {{ url: string, status: number | null }} Call `status`: null without any answer */

/** No answer, too many calls, access refused to this machine, or a fault of the server: nothing that a change in AEGIS would solve. */
const isOutage = ({ status }) => status === null || status === 401 || status === 403 || status === 429 || status >= 500;

/** The collectors name what they did not obtain in three ways: whole sources, series or stocks, and stocks of a source that worked for others. */
const failuresOf = (result) => [...(result?.sourcesDown ?? []), ...(result?.failed ?? []), ...(result?.sourcesIncomplete ?? []).flatMap(({ source, failed_tickers: tickers }) => tickers.map((ticker) => `${source}:${ticker}`))];

/**
 * @param {{ result?: { items?: unknown[], written?: number, disabled?: boolean, degraded?: boolean, sourcesDown?: string[], failed?: string[],
 *   sourcesIncomplete?: Array<{ source: string, failed_tickers: string[] }> } | null, calls: Call[] }} run
 * @returns {{ state: 'ok' | 'unavailable' | 'changed' | 'disabled', failed: string[], collected: number }}
 */
export function classifyRun({ result, calls }) {
  if (result?.disabled || !calls.length) return { state: 'disabled', failed: [], collected: 0 };
  const failed = failuresOf(result);
  const collected = result?.items?.length || result?.written || 0;
  // The last answer of an address counts: a collector may try again by itself.
  const last = new Map(calls.map((call) => [call.url, call]));
  const outages = [...last.values()].filter(isOutage).length;
  if (collected && !failed.length) return { state: 'ok', failed, collected };
  // Nobody answered: some collectors stop asking after a few failures, so that there may be more failures than calls.
  if (outages === last.size) return { state: 'unavailable', failed, collected };
  // More failures than addresses out of service: at least one source answered something that is no longer understood.
  const failures = Math.max(failed.length, collected ? 0 : 1);
  return { state: failures > outages ? 'changed' : 'unavailable', failed, collected };
}

/** Calls of the collector that is running. A collector stopped for being too long goes on in the background: its calls stay its own. */
const current = new AsyncLocalStorage();

/** To be called by the observed `fetch`, before each request. @param {Call} call */
export function noteCall(call) { current.getStore()?.push(call); }

/**
 * Runs each collector once, and a second time after a pause when its source was out of service.
 * @param {Record<string, () => Promise<any>>} collectors
 * @param {{ pauseMs?: number, timeoutMs?: number, wait?: (ms: number) => Promise<void> }} [options]
 * @returns {Promise<Array<{ name: string, state: string, failed: string[], collected: number, calls: Call[] }>>} `calls`: last answer of each address
 */
export async function probeSources(collectors, { pauseMs = 60_000, timeoutMs = 240_000, wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) } = {}) {
  const once = async (collect) => {
    /** @type {Call[]} */
    const calls = []; let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('too long')), timeoutMs); });
    const result = await Promise.race([current.run(calls, collect), late]).catch(() => null).finally(() => clearTimeout(timer));
    return { ...classifyRun({ result, calls }), calls: [...new Map(calls.map((call) => [call.url, call])).values()] };
  };
  const states = new Map();
  for (const [name, collect] of Object.entries(collectors)) states.set(name, await once(collect));
  const again = [...states].filter(([, { state }]) => state === 'unavailable').map(([name]) => name);
  if (again.length) await wait(pauseMs);
  for (const name of again) {
    const second = await once(collectors[name]);
    // No call at all: the protection of AEGIS paused the source after its failures. The first outcome stands.
    if (second.state !== 'disabled') states.set(name, second);
  }
  return [...states].map(([name, outcome]) => ({ name, ...outcome }));
}
