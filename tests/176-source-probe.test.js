import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyRun, noteCall, probeSources } from '../src/operations/sourceProbe.js';

const call = (url, status) => ({ url, status });
const state = (result, ...calls) => classifyRun({ result, calls }).state;

test('A source that gives everything is fine, one that is out of service is not a change', () => {
  assert.equal(state({ items: [1], sourcesDown: [] }, call('a', 200)), 'ok');
  assert.equal(state({ written: 3, sourcesDown: [] }, call('a', 200)), 'ok');
  for (const status of [null, 403, 429, 500, 503]) assert.equal(state({ items: [], sourcesDown: ['x'] }, call('a', status)), 'unavailable', String(status));
  assert.equal(state(null, call('a', 503)), 'unavailable', 'the collector threw');
  assert.equal(state({ items: [], sourcesDown: ['a', 'b', 'c'] }, call('a', null)), 'unavailable', 'the collector gave up after the first failure');
  assert.equal(state({ disabled: true, items: [] }), 'disabled');
});

test('The three failures of Eurostat in 2026 are changes', () => {
  assert.equal(state({ items: [1, 2], sourcesDown: ['unemployment'] }, call('a', 200), call('b', 200)), 'changed', 'an empty answer');
  assert.equal(state({ items: [1, 2], sourcesDown: ['inflation'] }, call('a', 400), call('b', 200)), 'changed', 'a renamed parameter');
  assert.equal(state({ items: [1, 2], sourcesDown: ['index (no value since 2025-12)'] }, call('a', 200)), 'changed', 'a frozen series');
  assert.equal(state({ items: [], sourcesDown: [] }, call('a', 200)), 'changed', 'nothing left, and nobody complains');
});

test('Every way of naming a failure counts', () => {
  // A long series, a stock of a source that worked for the others: only `sourcesDown` was read.
  assert.deepEqual(classifyRun({ result: { written: 5, sourcesDown: [], failed: ['oecd_cli_fr'] }, calls: [call('a', 200)] }), { state: 'changed', failed: ['oecd_cli_fr'], collected: 5 });
  assert.deepEqual(classifyRun({ result: { items: [1], sourcesDown: [], sourcesIncomplete: [{ source: 'dividends_yahoo', failed_tickers: ['MC.PA'] }] }, calls: [call('a', 429), call('b', 200)] }),
    { state: 'unavailable', failed: ['dividends_yahoo:MC.PA'], collected: 1 });
});

test('One answer for several series: its outage is an outage, whatever their number', () => {
  assert.equal(state({ items: [], failed: ['fr', 'de', 'us', 'g7'] }, call('oecd', 500)), 'unavailable');
  assert.equal(state({ items: [], failed: ['fr', 'de', 'us', 'g7'] }, call('oecd', 200)), 'changed');
});

test('In a group, an outage does not hide a change', () => {
  assert.equal(state({ items: [1], sourcesDown: ['oecd'] }, call('oecd', 500), call('imf', 200)), 'unavailable');
  assert.equal(state({ items: [1], sourcesDown: ['oecd', 'imf'] }, call('oecd', 500), call('imf', 200)), 'changed');
  // The collector tried again by itself, and succeeded: only the last answer of an address counts.
  assert.equal(state({ items: [1], sourcesDown: ['imf'] }, call('oecd', 500), call('oecd', 200), call('imf', 200)), 'changed');
});

test('An outage is given a second chance after a pause, a change is not', async () => {
  const asked = []; const waits = [];
  const collect = (name, answers) => async () => { asked.push(name); const [status, result] = answers.shift(); if (status) noteCall(call(name, status)); return result; };
  const good = { items: [1], sourcesDown: [] }; const bad = { items: [], sourcesDown: ['x'] };
  const outcomes = await probeSources({
    fine: collect('fine', [[200, good]]), back: collect('back', [[503, bad], [200, good]]), down: collect('down', [[503, bad], [503, bad]]),
    paused: collect('paused', [[503, bad], [null, bad]]), changed: collect('changed', [[400, bad]]),
  }, { pauseMs: 5, wait: async (ms) => { waits.push(ms); } });
  assert.deepEqual(outcomes.map(({ name, state: s }) => [name, s]), [['fine', 'ok'], ['back', 'ok'], ['down', 'unavailable'], ['paused', 'unavailable'], ['changed', 'changed']]);
  assert.deepEqual(outcomes.map((o) => o.calls.map((c) => c.status)), [[200], [200], [503], [503], [400]], 'the last answer of each address');
  assert.deepEqual([asked, waits], [['fine', 'back', 'down', 'paused', 'changed', 'back', 'down', 'paused'], [5]]);
});

test('A source that never answers does not block the others', async () => {
  const [outcome] = await probeSources({ silent: () => { noteCall(call('silent', null)); return new Promise(() => {}); } }, { timeoutMs: 20, wait: async () => {} });
  assert.equal(outcome.state, 'unavailable');
});

test('The late calls of a collector that was stopped are not blamed on the next one', async () => {
  // Seen on 2026-12-24: the ECB histories, too long, had their addresses listed under GDELT.
  const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  const [slow, next] = await probeSources({
    slow: async () => { for (const n of [1, 2, 3, 4]) { noteCall(call(`slow-${n}`, 400)); await pause(15); } return { items: [], sourcesDown: ['slow'] }; },
    next: async () => { await pause(40); noteCall(call('next', 200)); return { items: [1], sourcesDown: [] }; },
  }, { timeoutMs: 25, wait: async () => {} }).then((outcomes) => outcomes);
  assert.ok(slow.calls.every((c) => c.url.startsWith('slow')));
  assert.ok(next.calls.every((c) => c.url === 'next'), JSON.stringify(next.calls));
});

test('An internal error that is still there after the pause is a request that the source does not accept', async () => {
  const collect = (...statuses) => async () => { const status = statuses.shift(); noteCall(call('a', status)); return status === 200 ? { items: [1], sourcesDown: [] } : { items: [], sourcesDown: ['a'] }; };
  const outcomes = await probeSources({ oecd: collect(500, 500), passing: collect(500, 200), maintenance: collect(503, 503), then_closed: collect(500, 503) }, { wait: async () => {} });
  assert.deepEqual(outcomes.map((o) => o.state), ['changed', 'ok', 'unavailable', 'unavailable']);
});
