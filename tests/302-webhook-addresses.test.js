import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import dns from 'node:dns';
import https from 'node:https';
import { createAlertWebhook, guardedLookup, isForbiddenAddress, testAlertWebhook, validateWebhookUrl } from '../src/engine/alertNotify.js';
import { freshDb } from './helpers/market-fixture.js';

/**
 * A webhook must not reach the local network of the computer. First and last address of each block that is not public, written again from the registries of IANA (special-purpose addresses), and
 * the public addresses beside them. One error in the size of a block was noticed by no test.
 */
const BLOCKS = [['0.0.0.0', '0.255.255.255'], ['10.0.0.0', '10.255.255.255'], ['100.64.0.0', '100.127.255.255'], ['127.0.0.0', '127.255.255.255'], ['169.254.0.0', '169.254.255.255'], ['172.16.0.0', '172.31.255.255'], ['192.0.0.0', '192.0.0.255'],
  ['192.0.2.0', '192.0.2.255'], ['192.88.99.0', '192.88.99.255'], ['192.168.0.0', '192.168.255.255'], ['198.18.0.0', '198.19.255.255'], ['198.51.100.0', '198.51.100.255'], ['203.0.113.0', '203.0.113.255'], ['224.0.0.0', '255.255.255.255'],
  ['::', '::1'], ['64:ff9b::', '64:ff9b::ffff:ffff'], ['64:ff9b:1::', '64:ff9b:1:ffff:ffff:ffff:ffff:ffff'], ['100::', '100::ffff:ffff:ffff:ffff'], ['2001::', '2001:1ff:ffff:ffff:ffff:ffff:ffff:ffff'], ['2001:db8::', '2001:db8:ffff:ffff:ffff:ffff:ffff:ffff'],
  ['2002::', '2002:ffff:ffff:ffff:ffff:ffff:ffff:ffff'], ['3fff::', '3fff:fff:ffff:ffff:ffff:ffff:ffff:ffff'], ['4000::', 'fbff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'], ['fc00::', 'fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'], ['fe80::', 'febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff'], ['fec0::', 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff']];
const PUBLIC = ['1.0.0.0', '9.255.255.255', '11.0.0.0', '100.63.255.255', '100.128.0.0', '126.255.255.255', '128.0.0.0', '169.253.255.255', '169.255.0.0', '172.15.255.255', '172.32.0.0', '191.255.255.255', '192.0.1.0', '192.0.3.0', '192.88.98.255', '192.88.100.0',
  '192.167.255.255', '192.169.0.0', '198.17.255.255', '198.20.0.0', '198.51.99.255', '198.51.101.0', '203.0.112.255', '203.0.114.0', '223.255.255.255', '2000::', '2001:200::', '2001:db7:ffff:ffff:ffff:ffff:ffff:ffff', '2001:db9::', '2001:ffff:ffff:ffff:ffff:ffff:ffff:ffff', '2003::', '3ffe:ffff:ffff:ffff:ffff:ffff:ffff:ffff', '3fff:1000::'];

test('Each block that is not public is refused from its first address to its last, and nothing beside it', () => {
  for (const address of BLOCKS.flat()) assert.equal(isForbiddenAddress(address), true, address);
  for (const address of PUBLIC) assert.equal(isForbiddenAddress(address), false, address);
});

test('127.0.0.1 is refused however it is written, and 8.8.8.8 is not when it is mapped', () => {
  for (const address of ['::ffff:127.0.0.1', '::ffff:7f00:1', '0:0:0:0:0:ffff:7f00:1', '0000:0000:0000:0000:0000:ffff:127.0.0.1', '::FFFF:7F00:1', '::127.0.0.1', '::7f00:1', '::ffff:0:127.0.0.1', '::ffff:0:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', '[::1]', '::1%lo', 'fe80::1%eth0', '', null, undefined, '127.1', 'x', '1.2.3']) assert.equal(isForbiddenAddress(address), true, String(address));
  for (const address of ['::ffff:8.8.8.8', '::ffff:808:808', '[2606:4700:4700::1111]']) assert.equal(isForbiddenAddress(address), false, address);
  for (const host of ['[::7f00:1]', '[::127.0.0.1]', '[::ffff:0:7f00:1]', '127.1', '0177.0.0.1', '017700000001', 'localhost', 'LOCALHOST.', 'a.localhost', 'nas.local', 'x.internal', 'x.lan', 'x.home.arpa', 'x.intranet', 'x.corp', 'nas']) assert.throws(() => validateWebhookUrl(`https://${host}/x`, 'generic'), /[Ff]orbidden/, host);
  for (const url of ['http://example.org/x', 'https://user@example.org/x', 'https://user:word@example.org/x', 'https://:word@example.org/x', 'ftp://example.org/x', 'x']) assert.throws(() => validateWebhookUrl(url, 'generic'), undefined, url);
  assert.equal(validateWebhookUrl('https://mylocal.example.org/x', 'generic'), 'https://mylocal.example.org/x');
});

test('A name is refused as soon as one of its addresses is not public, or when it has none', async (t) => {
  let given; t.mock.method(dns, 'lookup', (_name, options, callback) => { assert.equal(options.all, true); callback(given.error ?? null, given.list); });
  const ask = (list, options = {}, error = null) => { given = { list, error }; return new Promise((resolve) => { guardedLookup('hook.example.org', options, (err, ...rest) => resolve(err ? err.code ?? err.message : rest)); }); }; const good = { address: '93.184.216.34', family: 4 }; const six = { address: '2606:2800:220:1::1', family: 6 }; const bad = { address: '192.168.1.1', family: 4 };
  assert.deepEqual(await ask([good, six]), ['93.184.216.34', 4]); assert.deepEqual(await ask([good, six], { all: true }), [[good, six]]); assert.deepEqual(await ask([six], 6), ['2606:2800:220:1::1', 6]); assert.deepEqual(await ask([good], null), ['93.184.216.34', 4]);
  for (const list of [[bad], [good, bad], [bad, good], [], undefined]) assert.equal(await ask(list), 'WEBHOOK_FORBIDDEN_ADDRESS'); assert.equal(await ask([], {}, Object.assign(new Error('x'), { code: 'ENOTFOUND' })), 'ENOTFOUND');
});

/** `NODE_USE_ENV_PROXY=1`, which the guide advises behind a company proxy: the proxy resolves the name, and the check made at the connection never happens. */
test('Behind a proxy, the name is looked at before anything leaves; one that only the proxy knows is left to it', async (t) => {
  const db = freshDb(); t.after(() => db.close()); db.prepare("INSERT INTO api_keys (id, name, key_hash, scopes_json, role, active, created) VALUES ('k', 'x', 'k', '[]', 'owner', 1, 'x')").run();
  const config = { enableAlertWebhooks: true, providerSecretsKey: crypto.randomBytes(32).toString('base64'), providerSecretsKeyVersion: 1, sessionSecret: 's'.repeat(40) }; const { id } = createAlertWebhook(db, config, { ownerId: 'k', label: 'x', kind: 'generic', url: 'https://hook.example.org/x' });
  let answer; let left = 0; let asked = 0; t.mock.method(dns, 'lookup', (_name, _options, callback) => { asked += 1; callback(...answer); }); t.mock.method(https, 'request', () => { left += 1; throw new Error('left the computer'); });
  const send = async (proxy, ...given) => { answer = given; left = 0; asked = 0; if (proxy === undefined) delete process.env.NODE_USE_ENV_PROXY; else process.env.NODE_USE_ENV_PROXY = proxy; await testAlertWebhook(db, config, id, 'k'); return { left, asked }; };
  const before = process.env.NODE_USE_ENV_PROXY; t.after(() => { if (before === undefined) delete process.env.NODE_USE_ENV_PROXY; else process.env.NODE_USE_ENV_PROXY = before; });
  const inside = [null, [{ address: '192.168.1.1', family: 4 }]]; const outside = [null, [{ address: '93.184.216.34', family: 4 }]]; const unknown = [Object.assign(new Error('x'), { code: 'ENOTFOUND' })];
  assert.deepEqual(await send('1', ...inside), { left: 0, asked: 1 }, 'a name of the local network'); assert.deepEqual(await send('1', ...outside), { left: 1, asked: 1 }); assert.deepEqual(await send('1', ...unknown), { left: 1, asked: 1 }, 'only the proxy can resolve it');
  assert.deepEqual(await send(undefined, ...inside), { left: 1, asked: 0 }, 'without a proxy, the connection makes the check itself');
});
