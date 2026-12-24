/**
 * What this computer can run. Only measures and arithmetic: no model name, no promise of speed. A value that cannot be read is `null`.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';

const MB = 1024 * 1024;

/** @returns {Promise<Array<{ name: string, memory_mb: number | null, free_mb: number | null }> | null>} `null`: not known */
function nvidiaGpus(run) {
  return new Promise((resolve) => {
    run('nvidia-smi', ['--query-gpu=name,memory.total,memory.free', '--format=csv,noheader,nounits'], { timeout: 4000, windowsHide: true }, (err, stdout) => {
      if (err) { resolve(null); return; }
      const mb = (value) => (Number.isFinite(Number.parseFloat(value)) ? Number.parseFloat(value) : null);
      resolve(String(stdout).trim().split('\n').filter(Boolean).map((line) => { const [name, total, free] = line.split(',').map((v) => v.trim()); return { name, memory_mb: mb(total), free_mb: mb(free) }; }));
    });
  });
}

function diskFreeMb(dir) {
  try { const s = fs.statfsSync(dir); return Math.floor((s.bavail * s.bsize) / MB); } catch { return null; }
}

/** @param {{ dir?: string, run?: typeof execFile, platform?: string }} [options] `dir`: folder of the data */
export async function readHardware({ dir = '.', run = execFile, platform = process.platform } = {}) {
  const cpus = os.cpus();
  const appleSilicon = platform === 'darwin' && process.arch === 'arm64';
  const gpus = await nvidiaGpus(run);
  return {
    platform, arch: process.arch, cpu: { model: cpus[0]?.model?.trim() || null, threads: cpus.length || null },
    memory_mb: Math.floor(os.totalmem() / MB), disk_free_mb: diskFreeMb(dir),
    // Only NVIDIA and Apple are recognised. For the others, "unknown" is said, not "none".
    gpus, unified_memory: appleSilicon, gpu_known: gpus !== null || appleSilicon,
  };
}

/** Memory a model can take without disturbing the rest: 80% of the video memory, 65% of a memory shared with the screen, half of the ordinary memory. */
export function memoryBudget(hardware) {
  const gpu = Math.max(0, ...(hardware.gpus || []).map((g) => g.memory_mb || 0));
  return { gpu_mb: hardware.unified_memory ? Math.floor(hardware.memory_mb * 0.65) : Math.floor(gpu * 0.8), cpu_mb: Math.floor(hardware.memory_mb * 0.5) };
}

/**
 * Memory needed: the file of the model, 10% of working memory, and the context. The last one depends on the architecture: 0.12 MB per token is a prudent
 * value for models of 7 to 14 billion parameters. An estimate, shown as such.
 */
export function estimateMemoryMb(sizeBytes, contextTokens) {
  return Number.isFinite(sizeBytes) && sizeBytes > 0 ? Math.ceil((sizeBytes / MB) * 1.1 + contextTokens * 0.12) : null;
}

/** @returns {{ verdict: 'gpu' | 'cpu' | 'too_large' | 'unknown', needed_mb: number | null }} `cpu`: works, slowly */
export function fitModel(model, hardware, contextTokens) {
  const needed = estimateMemoryMb(model.size_bytes, contextTokens);
  if (needed === null) return { verdict: 'unknown', needed_mb: null };
  const budget = memoryBudget(hardware);
  if (needed <= budget.gpu_mb) return { verdict: 'gpu', needed_mb: needed };
  return { verdict: needed <= budget.cpu_mb ? 'cpu' : 'too_large', needed_mb: needed };
}

/** Largest model file to look for on this computer, in GB. */
export function largestModelGb(hardware, contextTokens) {
  const budget = memoryBudget(hardware);
  const file = (mb) => Math.max(0, Math.floor(((mb - contextTokens * 0.12) / 1.1 / 1024) * 10) / 10);
  return { gpu: budget.gpu_mb ? file(budget.gpu_mb) : null, cpu: file(budget.cpu_mb) };
}
