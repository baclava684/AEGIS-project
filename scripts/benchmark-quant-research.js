import { runAlphaDiscovery } from '../src/engine/research/engine.js';

// Workload borne représentant le plafond de lecture DB du moteur ; synthétique et non financier.
const barCount = 10_000;
const candidateLimit = 128;
const horizon = 5;
const seed = 20261203;
const bars = [];
let close = 100;
let calendarDay = Date.UTC(1990, 0, 1);
for (let i = 0; i < barCount; i += 1) {
  let weekday = new Date(calendarDay).getUTCDay();
  while (weekday === 0 || weekday === 6) {
    calendarDay += 86_400_000;
    weekday = new Date(calendarDay).getUTCDay();
  }
  const date = new Date(calendarDay).toISOString().slice(0, 10);
  calendarDay += 86_400_000;
  const dailyReturn = 0.00005 + Math.sin(i / 17) * 0.0007 + Math.cos(i / 131) * 0.0003;
  close *= Math.exp(dailyReturn);
  bars.push({
    ticker: 'BENCH.PA', date, open: close * 0.999, high: close * 1.01,
    low: close * 0.99, close, volume: 100_000 + i, source: 'synthetic:benchmark',
  });
}

const result = runAlphaDiscovery({
  bars,
  ticker: 'BENCH.PA',
  asOf: bars.at(-1).date,
  horizon,
  candidateLimit,
  seed,
});
console.log(JSON.stringify({
  benchmark: 'synthetic_nonproduction',
  node: process.version,
  input_rows: barCount,
  candidate_limit: candidateLimit,
  horizon,
  seed,
  status: result.status,
  compute_cost_ms: result.compute_cost_ms,
  note: 'Mesure en mémoire incluant features et validation, excluant lecture SQLite et attestation métier ; ne constitue pas une performance de marché ni un SLA.',
}, null, 2));
