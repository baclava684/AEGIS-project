/** Checks a finished backup in a separate thread: reading a whole database file twice froze every page for 4 seconds with 505 stocks. */
import { parentPort, workerData } from 'node:worker_threads';
import { verifyDatabase, verifyRestore } from './backup.js';

const TASKS = { verifyDatabase, verifyRestore };
parentPort.postMessage(TASKS[workerData.task](...workerData.args) ?? null);
