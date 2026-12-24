/**
 * Is the computer free enough for background AI? Measured just before each item, when no model is running: the load read is that of the user, not ours.
 */
import os from 'node:os';

const MB = 1024 * 1024;
const SAMPLE_MS = 400;

const times = () => os.cpus().reduce((sum, { times: t }) => ({ idle: sum.idle + t.idle, all: sum.all + t.user + t.nice + t.sys + t.irq + t.idle }), { idle: 0, all: 0 });

/** Share of the processor in use during a short moment, 0 to 100; `null` when the system gives nothing. */
async function cpuPercent() {
  const before = times();
  await new Promise((resolve) => { setTimeout(resolve, SAMPLE_MS); });
  const after = times(); const all = after.all - before.all;
  return all > 0 ? Math.round(100 * (1 - (after.idle - before.idle) / all)) : null;
}

/** On macOS the "free" memory leaves out what the system gives back at once: the value would block everything. */
const freeMemoryMb = () => (process.platform === 'darwin' ? null : Math.floor(process.availableMemory() / MB));

/** @param {{ maxCpuPercent: number, minFreeMemoryMb: number }} limits @returns {Promise<{ ok: boolean, reason: string | null, cpu_percent: number | null, free_memory_mb: number | null }>} */
export async function readPressure(limits, { cpu = cpuPercent, memory = freeMemoryMb } = {}) {
  const cpuNow = await cpu(); const free = memory();
  const reason = (cpuNow !== null && cpuNow > limits.maxCpuPercent && 'cpu') || (free !== null && free < limits.minFreeMemoryMb && 'memory') || null;
  return { ok: reason === null, reason, cpu_percent: cpuNow, free_memory_mb: free };
}
