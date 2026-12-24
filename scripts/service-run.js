#!/usr/bin/env node
/**
 * Entry point of the background service, started by systemd, launchd or Task Scheduler (`npm run service -- install`).
 * The same server as `npm start`, plus two things: it waits while another AEGIS uses the port, and a watchdog stops it when it is frozen.
 */
const at = process.argv.indexOf('--home');
if (at > -1 && process.argv[at + 1]) process.env.AEGIS_HOME = process.argv[at + 1]; // before the configuration is read

const { loadConfig } = await import('../src/config.js');
const { waitForPort } = await import('../src/operations/standby.js');
const { startWatchdog } = await import('../src/operations/watchdog.js');
const { Logger } = await import('../src/logger.js');

const logger = new Logger();
const config = loadConfig();
const waiting = new AbortController();
let stop = () => waiting.abort();
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());

const free = await waitForPort({
  port: config.port, host: config.host, signal: waiting.signal,
  onWait: () => logger.info('Another program uses the port: the service waits for it to be free', { job: 'service', context: { port: config.port } }),
});
if (free) {
  const { startServer } = await import('../src/server.js');
  const { shutdown } = await startServer();
  stop = shutdown;
  if (waiting.signal.aborted) shutdown(); // asked to stop during the start
  else startWatchdog({ minutes: config.serviceWatchdogMinutes });
}
