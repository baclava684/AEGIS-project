import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyRun, probeSources } from '../src/operations/sourceProbe.js';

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

test('In a group, an outage does not hide a change', () => {
  assert.equal(state({ items: [1], sourcesDown: ['oecd'] }, call('oecd', 500), call('imf', 200)), 'unavailable');
  assert.equal(state({ items: [1], sourcesDown: ['oecd', 'imf'] }, call('oecd', 500), call('imf', 200)), 'changed');
  // The collector tried again by itself, and succeeded: only the last answer of an address counts.
  assert.equal(state({ items: [1], sourcesDown: ['imf'] }, call('oecd', 500), call('oecd', 200), call('imf', 200)), 'changed');
});

test('An outage is given a second chance after a pause, a change is not', async () => {
  const calls = []; const asked = []; const waits = [];
  const collect = (name, answers) => async () => { asked.push(name); const [status, result] = answers.shift(); if (status) calls.push(call(name, status)); return result; };
  const good = { items: [1], sourcesDown: [] }; const bad = { items: [], sourcesDown: ['x'] };
  const outcomes = await probeSources({
    fine: collect('fine', [[200, good]]), back: collect('back', [[503, bad], [200, good]]), down: collect('down', [[503, bad], [503, bad]]),
    paused: collect('paused', [[503, bad], [null, bad]]), changed: collect('changed', [[400, bad]]),
  }, { calls, pauseMs: 5, wait: async (ms) => { waits.push(ms); } });
  assert.deepEqual(outcomes.map(({ name, state: s }) => [name, s]), [['fine', 'ok'], ['back', 'ok'], ['down', 'unavailable'], ['paused', 'unavailable'], ['changed', 'changed']]);
  assert.deepEqual(outcomes.map((o) => o.calls.map((c) => c.status)), [[200], [200], [503], [503], [400]], 'the last answer of each address');
  assert.deepEqual([asked, waits], [['fine', 'back', 'down', 'paused', 'changed', 'back', 'down', 'paused'], [5]]);
});

test('A source that never answers does not block the others', async () => {
  const calls = [];
  const [outcome] = await probeSources({ silent: () => { calls.push(call('silent', null)); return new Promise(() => {}); } }, { calls, timeoutMs: 20, wait: async () => {} });
  assert.equal(outcome.state, 'unavailable');
});
