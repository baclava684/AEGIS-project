import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkQueue } from '../src/queue/workQueue.js';
import { migrateDown, migrateUp } from '../src/db/migrator.js';
import { freshDb } from './helpers/market-fixture.js';
import { downFrom, upFrom } from './helpers/migrations.js';

const START = Date.parse('2026-12-24T10:00:00Z');
function setup(options = {}) {
  const db = freshDb(); const clock = { at: START };
  return { db, clock, queue: new WorkQueue(db, { now: () => clock.at, random: () => 0.5, ...options }) };
}
const item = (key, more = {}) => ({ kind: 'brief', key, version: 'v1', ...more });

test('Queue: the same work asked twice is done once; a newer version replaces it', () => {
  const { queue } = setup();
  assert.equal(queue.add(item('A')), 'added'); assert.equal(queue.add(item('A')), 'known');
  const old = queue.claim(['brief']);
  assert.equal(queue.add(item('A')), 'known', 'also while it runs');
  assert.equal(queue.add(item('A', { version: 'v2' })), 'replaced');
  assert.equal(queue.done(old), false, 'the old version cannot finish the new one');
  const fresh = queue.claim(['brief']);
  assert.equal(fresh.version, 'v2'); assert.equal(queue.done(fresh), true);
  assert.equal(queue.add(item('A', { version: 'v2' })), 'known', 'also once done'); assert.equal(queue.claim(['brief']), null);
});

test('Queue: priority first, only the kinds asked, and a limit on the waiting work', () => {
  const { queue } = setup({ maxPending: 3 });
  queue.add(item('later')); queue.add(item('first', { priority: 1 })); queue.add(item('x', { kind: 'other', priority: 0 }));
  assert.equal(queue.add(item('one too many')), 'full');
  assert.equal(queue.add(item('later', { version: 'v2' })), 'replaced', 'a replacement adds nothing to the queue');
  assert.deepEqual([queue.claim(['brief']).key, queue.claim(['brief']).key, queue.claim(['brief'])], ['first', 'later', null]);
});

test('Queue: longer and longer pauses, then set aside, then back on request', () => {
  const { queue, clock } = setup();
  queue.add(item('A', { maxAttempts: 3 }));
  const pauses = [];
  for (const expected of ['pending', 'pending', 'dead']) {
    let claimed = queue.claim(['brief']); const from = clock.at;
    while (!claimed) { clock.at += 30_000; claimed = queue.claim(['brief']); }
    pauses.push(clock.at - from);
    assert.equal(queue.fail(claimed, 'AI_TIMEOUT'), expected);
  }
  assert.deepEqual(pauses, [0, 60_000, 240_000]);
  clock.at += 86_400_000; assert.equal(queue.claim(['brief']), null);
  const [dead] = queue.dead(); assert.equal(dead.last_error, 'AI_TIMEOUT'); assert.equal(queue.stats().dead, 1);
  assert.equal(queue.retry(dead.id), true); assert.equal(queue.retry(dead.id), false, 'only once');
  assert.equal(queue.fail(queue.claim(['brief']), 'BAD', { retry: false }), 'dead', 'a failure that will not change is not tried again');
});

test('Queue: postponing does not use up an attempt', () => {
  const { queue, clock } = setup();
  queue.add(item('A', { maxAttempts: 1 }));
  for (let i = 0; i < 5; i += 1) { const claimed = queue.claim(['brief']); assert.equal(claimed.attempt, 1); assert.equal(queue.postpone(claimed, 1000), true); assert.equal(queue.claim(['brief']), null); clock.at += 1000; }
});

test('Queue: work interrupted by a stop starts again; work that stops AEGIS each time ends up set aside', () => {
  const { db, queue, clock } = setup({ leaseMs: 60_000 });
  queue.add(item('A', { maxAttempts: 2 }));
  const lost = queue.claim(['brief']);
  const afterRestart = new WorkQueue(db, { now: () => clock.at, leaseMs: 60_000 });
  assert.equal(afterRestart.claim(['brief']), null, 'still given to the first worker');
  clock.at += 60_000;
  const again = afterRestart.claim(['brief']);
  assert.equal(again.attempt, 2); assert.equal(queue.done(lost), false, 'the first worker came back too late');
  clock.at += 60_000;
  assert.equal(afterRestart.claim(['brief']), null); assert.equal(afterRestart.dead()[0].last_error, 'INTERRUPTED');
});

test('Migration 042: down then up', () => {
  const db = freshDb();
  assert.deepEqual(migrateDown(db, downFrom('042').length), downFrom('042'));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE name IN ('work_items', 'ai_models', 'ai_outputs')").get().n, 0);
  assert.deepEqual(migrateUp(db), upFrom('042'));
});
