import { parseArgs } from 'node:util';

/** The person wrote the command wrong: the answer is how to write it, and nothing has been done. */
export class UsageError extends Error {}

/**
 * Runs a maintenance command (`npm run …`).
 *
 *  - An option that does not exist is refused before anything is done. `--ticker=AIR.PA` instead of `--tickers` collected five years of every share; `--database` instead of
 *    `--db` worked on the usual database.
 *  - A refusal is one sentence, not the trace of a program: these commands are used when something is wrong already. `AEGIS_TRACE=1` shows the trace.
 *
 * Exit code: 0 done, 1 failed, 2 badly written.
 *
 * @param {{ usage: string, options?: Record<string, { type: 'string' | 'boolean' }>, words?: [number, number] }} command `words`: least and most arguments without a name
 * @param {(values: Record<string, any>, words: string[]) => any} work
 * @param {string[]} [argv]
 */
export async function runCommand({ usage, options = {}, words = [0, 0] }, work, argv = process.argv.slice(2)) {
  try {
    const { values, positionals } = read(argv, options);
    if (values.help) { console.log(usage); return; }
    if (positionals.length < words[0]) throw new UsageError('Something is missing.');
    if (positionals.length > words[1]) throw new UsageError(`Not understood: ${positionals.slice(words[1]).join(' ')}`);
    await work(values, positionals);
  } catch (err) {
    const wrong = err instanceof UsageError;
    console.error(wrong ? `${err.message}\n\n${usage}` : `Error: ${err?.message || err}`);
    if (!wrong && process.env.AEGIS_TRACE === '1') console.error(err?.stack);
    process.exitCode = wrong ? 2 : 1;
  }
}

function read(argv, options) {
  let parsed;
  try { parsed = parseArgs({ args: argv, options: { ...options, help: { type: 'boolean', short: 'h' } }, allowPositionals: true }); } catch (err) {
    throw new UsageError(String(err.message).split(/\. |\n/)[0].replace(/\.$/, '') + '.');
  }
  // `--tickers=$LIST` with an empty list must not mean "all of them".
  for (const [name, value] of Object.entries(parsed.values)) if (typeof value === 'string' && !value.trim()) throw new UsageError(`Option '--${name}' is empty.`);
  return parsed;
}
