/**
 * Property-based tests (fast-check, MIT, development only): rules that must hold for any input, not only for chosen examples.
 *
 * The seed is fixed, so a run is reproducible. To explore other inputs:
 *   AEGIS_PROPERTY_SEED=$RANDOM AEGIS_PROPERTY_RUNS=5000 node --import ./tests/helpers/test-env.js --test tests/161-properties.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as fc from 'fast-check';
import { csvCell, toCsv } from '../src/web/csvCore.js';
import { parseDelimited, parseDisclosedRange } from '../src/ingestion/political.js';
import { ObsidianVaultClient, buildFrontmatter, extractBlock, parseFrontmatter } from '../src/vault/vaultClient.js';
import { projectWithCaps, roundWeights } from '../src/engine/portfolio.js';
import { projectCappedSimplex } from '../src/engine/quant/allocation.js';
import { quantile, studentTCdf, studentTQuantile } from '../src/engine/statistics.js';
import { SUPPORTED_EXCHANGES, isTradingDay, nextTradingDay, previousTradingDay } from '../src/engine/exchangeCalendar.js';
import { zonedParts, zonedTimeToUtc } from '../src/scheduler/calendar.js';
import { evaluateOrder } from '../src/risk/engine.js';
import { DEFAULT_POLICY } from '../src/risk/policy.js';
import { runEventBacktest } from '../src/engine/simulation/engine.js';

const seed = Number(process.env.AEGIS_PROPERTY_SEED || 20261223);
const scale = Number(process.env.AEGIS_PROPERTY_RUNS || 500) / 500;
const holds = (property, runs = 500) => fc.assert(property, { seed, numRuns: Math.max(1, Math.round(runs * scale)) });

const text = fc.oneof(fc.string({ unit: 'binary' }), fc.string(), fc.stringMatching(/^[=+\-@"',;:#\r\n\t 0-9a-z.%€]{0,12}$/));
const amount = (min, max, step = 100) => fc.integer({ min: min * step, max: max * step }).map((n) => n / step);
const total = (values) => values.reduce((sum, value) => sum + value, 0);

// ─── Vault: invariants 1 and 2 of AGENTS.md ───

test('Front matter: a text keeps its value and its type', async () => {
  // "123", "true" and "null" are the cases that an unquoted YAML scalar silently converts.
  const scalar = fc.oneof(text, fc.constantFrom('123', '007', '1.50', 'true', 'false', 'null', '"q"', '[a]', ' x ', 'a\rb'));
  await holds(fc.property(fc.record({ id: scalar, ticker: fc.option(scalar), tags: fc.array(scalar, { maxLength: 4 }), confidence: fc.option(amount(0, 1)) }), (generated) => {
    const meta = { ...generated }; // the generator also returns objects without a prototype
    assert.deepEqual(parseFrontmatter(`${buildFrontmatter(meta)}\nbody`), { meta, body: 'body' });
  }));
});

test('Vault: any sequence of updates keeps the HUMAN block byte for byte and never creates a second note', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-properties-'));
  let run = 0;
  try {
    const human = text.filter((value) => !value.includes('<!--'));
    const body = fc.oneof(text, fc.constantFrom('<!-- HUMAN:START -->', '<!-- HUMAN:END -->', '<!-- AUTO:END:company -->', '---\nid: other\n---'));
    await holds(fc.property(human, fc.array(body, { minLength: 1, maxLength: 4 }), fc.constantFrom('note', '2026', 'true', 'null'), async (written, bodies, id) => {
      run += 1;
      const vaultPath = path.join(dir, String(run));
      const vault = new ObsidianVaultClient({ vaultPath, mode: 'filesystem' });
      const save = (autoBody) => vault.upsertNote({ id, type: 'company', filename: 'NOTE.md', autoBody }, { skipUnchanged: true });
      const { path: relPath } = await save('first');
      const file = path.join(vaultPath, relPath);
      const [before, after] = fs.readFileSync(file, 'utf8').split('<!-- HUMAN:START -->');
      fs.writeFileSync(file, `${before}<!-- HUMAN:START -->${written}${after.slice(after.indexOf('<!-- HUMAN:END -->'))}`);
      const stored = extractBlock(fs.readFileSync(file, 'utf8'), '<!-- HUMAN:START -->', '<!-- HUMAN:END -->');
      for (const autoBody of bodies) {
        const result = await save(autoBody);
        assert.equal(result.path, relPath);
        assert.equal(extractBlock(fs.readFileSync(file, 'utf8'), '<!-- HUMAN:START -->', '<!-- HUMAN:END -->'), stored);
      }
      const content = fs.readFileSync(file, 'utf8');
      await save(bodies.at(-1));
      assert.equal(fs.readFileSync(file, 'utf8'), content, 'the same update twice changes nothing');
      assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((name) => name !== '_Index.md'), ['NOTE.md']);
    }), 40);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Vault: a note written before the fix, with an unquoted numeric identifier, can be updated again', async () => {
  const vaultPath = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-legacy-id-'));
  try {
    const vault = new ObsidianVaultClient({ vaultPath, mode: 'filesystem' });
    const save = (autoBody) => vault.upsertNote({ id: '2026', type: 'company', ticker: '7203', filename: 'NOTE.md', autoBody });
    const file = path.join(vaultPath, (await save('first')).path);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('id: "2026"', 'id: 2026').replace('ticker: "7203"', 'ticker: 7203'));
    await save('second');
    const { meta, body } = parseFrontmatter(fs.readFileSync(file, 'utf8'));
    assert.deepEqual([meta.id, meta.ticker], ['2026', '7203']);
    assert.match(body, /second/);
  } finally { fs.rmSync(vaultPath, { recursive: true, force: true }); }
});

// ─── Files read and written ───

test('CSV: an exported table is read back unchanged, in both profiles', async () => {
  const cell = text.map((value) => value.replace(/^[=+\-@\t\r]+/, '')); // formula protection is a separate property
  for (const [profile, separator] of [['csv', ','], ['excel', ';']]) {
    await holds(fc.property(fc.array(fc.tuple(cell, cell), { minLength: 1, maxLength: 5 }), (rows) => {
      const read = parseDelimited(toCsv(rows, { profile }).replace(/^\ufeff/, ''), separator);
      assert.deepEqual(read, rows.filter((row) => row.some(Boolean)));
    }));
  }
});

test('CSV: no exported text can start a formula', async () => {
  await holds(fc.property(fc.constantFrom('=', '+', '-', '@', '\t=', '\r='), fc.stringMatching(/^[a-zA-Z(][a-zA-Z0-9()!|,;" ]{0,15}$/), (start, rest) => {
    assert.match(csvCell(start + rest), /^"?'/);
  }));
});

test('Disclosed ranges: the two printed bounds are read exactly', async () => {
  const usd = (value) => `$${value.toLocaleString('en-US')}`;
  await holds(fc.property(fc.nat(1e9), fc.nat(1e9), (a, b) => {
    const [min, max] = [Math.min(a, b), Math.max(a, b)];
    const range = parseDisclosedRange(`${usd(min)} - ${usd(max)}`);
    assert.deepEqual([range.min, range.max], [min, max]);
  }));
});

// ─── Numbers ───

test('Weights: always invested, never negative, never above their cap', async () => {
  const weights = fc.array(amount(0, 1000), { minLength: 1, maxLength: 12 });
  await holds(fc.property(weights, amount(0.01, 1), (raw, cap) => {
    const limit = Math.max(cap, 1 / raw.length) + 1e-9; // a cap that forbids being invested is relaxed to equal weights
    assert.ok(Math.abs(total(roundWeights(raw)) - 1) < 1e-9);
    for (const result of [projectWithCaps(raw, raw.map(() => cap)), projectCappedSimplex(raw, cap)]) {
      assert.ok(Math.abs(total(result) - 1) < 1e-9);
      assert.ok(result.every((weight) => weight >= 0 && weight <= limit), `${result} above ${limit}`);
    }
  }));
});

test('Quantiles: ordered and inside the sample; Student quantile is the inverse of its distribution', async () => {
  const p = amount(0, 1, 1e4);
  await holds(fc.property(fc.array(amount(-1, 1, 1e4), { minLength: 1, maxLength: 50 }), p, p, (values, a, b) => {
    const low = quantile(values, Math.min(a, b));
    const high = quantile(values, Math.max(a, b));
    assert.ok(Math.min(...values) - 1e-12 <= low && low <= high + 1e-12 && high <= Math.max(...values) + 1e-12);
  }));
  await holds(fc.property(amount(0.0001, 0.9999, 1e4), fc.integer({ min: 1, max: 200 }), (probability, df) => {
    assert.ok(Math.abs(studentTCdf(studentTQuantile(probability, df), df) - probability) < 1e-7);
  }));
});

// ─── Dates ───

test('Sessions: the next and previous sessions are sessions, with none skipped', async () => {
  const day = fc.integer({ min: 0, max: 12_000 }).map((offset) => new Date(Date.UTC(2000, 0, 1) + offset * 86_400_000).toISOString().slice(0, 10));
  const between = (from, to) => { const out = []; for (let t = Date.parse(from) + 86_400_000; t < Date.parse(to); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10)); return out; };
  await holds(fc.property(fc.constantFrom(...SUPPORTED_EXCHANGES), day, (market, date) => {
    const previous = previousTradingDay(market, date);
    const next = nextTradingDay(market, date);
    assert.ok(previous <= date && date <= next && isTradingDay(market, previous) && isTradingDay(market, next));
    assert.ok(between(previous, next).every((d) => !isTradingDay(market, d)));
  }));
});

test('Time zones: a local time converted to UTC and back is unchanged, daylight saving included', async () => {
  await holds(fc.property(fc.constantFrom('Europe/Paris', 'Europe/London', 'America/New_York', 'Asia/Kolkata'), fc.integer({ min: 0, max: 18_000_000 }), (zone, minutes) => {
    const parts = zonedParts(new Date(Date.UTC(2000, 0, 1) + minutes * 60_000), zone);
    assert.deepEqual(zonedParts(zonedTimeToUtc(parts, zone), zone), parts);
  }));
});

// ─── Risk engine and simulation ───

const sector = fc.constantFrom('Energy', 'Health', null);
const holding = fc.record({ ticker: fc.constantFrom('A', 'B', 'C', 'D'), value: amount(0, 20_000), quantity: fc.nat(500), sector });
const pendingOrder = fc.record({ ticker: fc.constantFrom('A', 'B', 'C', 'D'), side: fc.constantFrom('buy', 'sell'), value: amount(0, 5000), quantity: fc.nat(200), sector });
const situation = fc.record({
  portfolio: fc.record({
    protection: fc.constantFrom('active', 'active', 'suspended', 'shutdown'), equity: amount(1000, 200_000), cash: amount(0, 100_000), buys_today: fc.nat(25),
    positions: fc.uniqueArray(holding, { selector: (p) => p.ticker, maxLength: 4 }), pending: fc.array(pendingOrder, { maxLength: 3 }),
  }),
  market: fc.record({
    price: amount(1, 500), sector, history_sessions: fc.integer({ min: 200, max: 2000 }), data_age_sessions: fc.nat(4), median_turnover: amount(0, 5_000_000),
    annual_volatility_pct: amount(5, 70), max_correlation: fc.option(fc.record({ ticker: fc.constant('B'), value: amount(-1, 1) })), last_move_pct: amount(-22, 22), source_ok: fc.constant(true),
  }),
  quantity: fc.integer({ min: 1, max: 600 }),
});

test('Risk: an accepted purchase leaves every limit respected, and a smaller one is accepted too', async () => {
  let accepted = 0;
  await holds(fc.property(situation, ({ portfolio, market, quantity }) => {
    const decide = (q) => evaluateOrder({ policy: DEFAULT_POLICY, portfolio, order: { ticker: 'A', side: 'buy', quantity: q }, market }).allowed;
    if (!decide(quantity)) return;
    accepted += 1;
    const value = quantity * market.price;
    const buys = portfolio.pending.filter((o) => o.side === 'buy');
    const share = (test) => ((total(portfolio.positions.filter(test).map((p) => p.value)) + total(buys.filter(test).map((o) => o.value)) + value) / portfolio.equity) * 100;
    assert.equal(portfolio.protection, 'active');
    assert.ok(total(buys.map((o) => o.value)) + value <= portfolio.cash);
    assert.ok(share((p) => p.ticker === 'A') <= DEFAULT_POLICY.max_position_pct + 1e-6);
    assert.ok(share(() => true) <= DEFAULT_POLICY.max_gross_exposure_pct + 1e-6);
    assert.ok(share((p) => p.sector === market.sector) <= DEFAULT_POLICY.max_sector_pct + 1e-6);
    assert.equal(decide(Math.ceil(quantity / 2)), true);
  }), 3000);
  assert.ok(accepted > 20 * Math.min(1, scale), `only ${accepted} accepted purchases: the property would prove nothing`);
});

test('Risk: one missing market fact is enough to refuse a purchase; a sale never exceeds what is held', async () => {
  const facts = ['price', 'history_sessions', 'data_age_sessions', 'median_turnover', 'annual_volatility_pct', 'last_move_pct'];
  await holds(fc.property(situation, fc.constantFrom(...facts), fc.constantFrom(null, undefined, NaN), ({ portfolio, market, quantity }, fact, missing) => {
    const buy = evaluateOrder({ policy: DEFAULT_POLICY, portfolio, order: { ticker: 'A', side: 'buy', quantity }, market: { ...market, [fact]: missing } });
    assert.equal(buy.allowed, false);
    const sell = evaluateOrder({ policy: DEFAULT_POLICY, portfolio, order: { ticker: 'A', side: 'sell', quantity }, market });
    const reserved = total(portfolio.pending.filter((o) => o.side === 'sell' && o.ticker === 'A').map((o) => o.quantity));
    const held = portfolio.positions.find((p) => p.ticker === 'A')?.quantity || 0;
    assert.equal(sell.allowed, portfolio.protection !== 'shutdown' && quantity + reserved <= held);
  }));
});

const price = amount(0.5, 500);
const bar = fc.record({ open: price, close: price, up: amount(0, 0.1), down: amount(0, 0.1), volume: fc.nat(100_000) });
const intent = fc.record({ ticker: fc.constantFrom('A', 'B'), side: fc.constantFrom('buy', 'sell'), quantity: fc.integer({ min: 1, max: 5000 }), type: fc.constantFrom('market', 'limit', 'stop'), level: price, timeInForce: fc.constantFrom('day', 'gtc') });
const session = fc.record({ A: bar, B: bar, orders: fc.array(intent, { maxLength: 3 }), targets: fc.option(fc.record({ A: amount(0, 1), B: amount(0, 1) }), { freq: 3 }) });
const costs = fc.record({ initialCash: amount(100, 1_000_000), feeBps: fc.nat(200), fixedFee: fc.nat(30), slippageBps: fc.nat(200), priceImpact: amount(0, 2), maxVolumeShare: fc.option(amount(0.01, 1)), fractional: fc.boolean() });

test('Simulation: cash and equity are exactly explained by the executions, with no short sale and no purchase on credit', async () => {
  await holds(fc.property(fc.array(session, { minLength: 2, maxLength: 10 }), costs, (sessions, config) => {
    const dates = sessions.map((_, i) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10));
    const bars = sessions.flatMap((s, i) => ['A', 'B'].map((ticker) => {
      const { open, close, up, down, volume } = s[ticker];
      return { ticker, date: dates[i], open, close, high: Math.max(open, close) * (1 + up), low: Math.min(open, close) * (1 - down), volume };
    }));
    const barOf = new Map(bars.map((b) => [`${b.ticker}|${b.date}`, b]));
    let day = 0;
    const result = runEventBacktest({ bars, ...config, strategy: () => {
      const { orders, targets } = sessions[day++];
      return { targets, orders: orders.map(({ level, ...order }) => ({ ...order, limitPrice: level, stopPrice: level })) };
    } });
    const orders = new Map(result.orders.map((o) => [o.id, o]));
    const held = { A: 0, B: 0 };
    let cash = config.initialCash;
    for (const row of result.daily) {
      for (const fill of result.fills.filter((f) => f.date === row.date)) {
        const direction = fill.side === 'buy' ? 1 : -1;
        cash -= direction * fill.notional + fill.fee;
        held[fill.ticker] += direction * fill.quantity;
        const order = orders.get(fill.order_id);
        if (fill.side === 'buy') assert.ok(cash >= -1e-6, 'a purchase cannot use money that is not there');
        assert.ok(held[fill.ticker] >= -1e-6, 'no short sale');
        assert.ok(order.filledQuantity <= order.quantity + 1e-6);
        if (order.type === 'limit') assert.ok(direction * (fill.price - order.limitPrice) <= 1e-9, 'never worse than the limit');
        if (config.maxVolumeShare !== null) assert.ok(fill.quantity <= barOf.get(`${fill.ticker}|${fill.date}`).volume * config.maxVolumeShare + 1e-6);
      }
      const value = held.A * barOf.get(`A|${row.date}`).close + held.B * barOf.get(`B|${row.date}`).close;
      const tolerance = 1e-9 * (config.initialCash + Math.abs(row.equity)) + 1e-6;
      assert.ok(Math.abs(row.cash - cash) <= tolerance);
      assert.ok(Math.abs(row.equity - cash - value) <= tolerance);
    }
  }), 400);
});
