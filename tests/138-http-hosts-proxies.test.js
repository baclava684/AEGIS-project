import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createAppContext } from '../src/app.js';
import { loadConfig, productionConfigErrors } from '../src/config.js';
import { allowedHosts, isAllowedHost } from '../src/http/hosts.js';
import { getClientIp } from '../src/http/request.js';
import { createHttpServer } from '../src/server.js';

async function serve(configOverrides, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-hosts-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, skipBootstrapSync: true,
    configOverrides: { dbPath: path.join(dir, 'db.sqlite'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'backup'), ...configOverrides } });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const { port } = server.address();
  /** `fetch` does not let a test choose the Host header. */
  const get = (route, headers = {}, { method = 'GET', body } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: route, method, headers: { connection: 'close', ...headers } }, (res) => { let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text })); });
    req.on('error', reject); req.end(body);
  });
  try { await run({ get, port, ctx }); } finally {
    server.closeAllConnections(); await new Promise((resolve) => { server.close(resolve); }); ctx.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('Host: a foreign name is refused on every route, before any data is read', () => serve({}, async ({ get, ctx }) => {
  for (const route of ['/', '/app.js', '/health', '/aegis.html', '/api/v1/paper', '/api/v1/companies/AIR.PA', '/api/v1/journal']) {
    const res = await get(route, { host: 'evil.example' });
    assert.equal(res.status, 421, route); assert.equal(JSON.parse(res.text).code, 'unknown_host'); assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.doesNotMatch(res.text, /evil|human_notes|AIR/, 'nothing about the data, nor the name received');
  }
  const write = await get('/api/v1/auth/login', { host: 'evil.example', 'content-type': 'application/json' }, { method: 'POST', body: JSON.stringify({ api_key: ctx.config.defaultAdminApiKey }) });
  assert.equal(write.status, 421); assert.equal(write.headers['set-cookie'], undefined);
}));

test('Host: refusals are logged once per name, without filling the database', () => serve({}, async ({ get, ctx }) => {
  const count = () => ctx.db.prepare("SELECT COUNT(*) AS n FROM errors WHERE job = 'http'").get().n; const before = count();
  for (let i = 0; i < 3; i += 1) await get('/health', { host: 'nas.home' });
  assert.equal(count(), before + 1);
  for (let i = 0; i < 40; i += 1) await get('/health', { host: `n${i}.evil.example` });
  assert.ok(count() - before <= 20, `${count() - before} rows`);
}));

test('Host: loopback, any port, IP addresses and the names of the configuration are accepted', () => serve({ siteUrl: 'https://aegis.example.org', allowedHosts: ['nas.local', 'https://second.example.org:8443/x', 'café.example'] }, async ({ get, port }) => {
  for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, 'LOCALHOST', 'localhost.', '127.0.0.1', '[::1]:3000', '[::1]', '192.168.1.20:3000', '[fd00::12]:3000',
    'aegis.example.org', 'AEGIS.example.org:443', 'nas.local:3000', 'second.example.org', 'xn--caf-dma.example']) assert.equal((await get('/health', { host })).status, 200, host);
  for (const host of ['evil.example', 'aegis.example.org.evil.example', 'xaegis.example.org', 'localhost.evil.example', '127.0.0.1.evil.example', 'evil.example:3000', '127.0.0.1@evil.example', 'local host', '[::1', '[evil]', '*', 'evil.example#localhost']) {
    const res = await get('/health', { host }); assert.ok([400, 421].includes(res.status), `${host}: ${res.status}`);
  }
}));

test('Host: rules without a server', () => {
  const names = allowedHosts({ host: 'mybox', allowedHosts: ['*.example.org', 'bad name', ' '] });
  assert.equal(isAllowedHost('mybox:3000', names), true, 'name given in HOST'); assert.equal(isAllowedHost('a.example.org', names), false, 'no wildcard');
  assert.equal(isAllowedHost(undefined, names), true, 'HTTP/1.0 health check: a browser always sends a name');
  for (const host of ['', 'evil.example']) assert.equal(isAllowedHost(host, allowedHosts({})), false); assert.equal(isAllowedHost('localhost', allowedHosts({})), true);
  const before = process.env.ALLOWED_HOSTS; process.env.ALLOWED_HOSTS = ' nas.local, second.example.org ,';
  try { assert.deepEqual(loadConfig().allowedHosts, ['nas.local', 'second.example.org']); } finally { if (before === undefined) delete process.env.ALLOWED_HOSTS; else process.env.ALLOWED_HOSTS = before; }
  const errors = productionConfigErrors(loadConfig({ appEnv: 'production', allowedHosts: ['*.example.org', 'nas.local'] })).filter((e) => /ALLOWED_HOSTS/.test(e));
  assert.equal(errors.length, 1); assert.match(errors[0], /\*\.example\.org/); assert.doesNotMatch(errors[0], /nas\.local/);
});

const request = (forwarded, remoteAddress = '10.0.0.1') => ({ headers: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded }, socket: { remoteAddress } });

test('Proxy: without a declared proxy, the header is ignored', () => {
  for (const trust of [false, 0, undefined]) assert.equal(getClientIp(request('203.0.113.7'), trust), '10.0.0.1');
});

test('Proxy: one proxy, the address it saw is the last one; what the client wrote before is ignored', () => {
  for (const trust of [true, 1]) {
    assert.equal(getClientIp(request('203.0.113.7'), trust), '203.0.113.7');
    assert.equal(getClientIp(request('1.2.3.4, 203.0.113.7'), trust), '203.0.113.7', 'forged on the left');
    assert.equal(getClientIp(request('evil, , 203.0.113.7 '), trust), '203.0.113.7');
    assert.equal(getClientIp(request(undefined), trust), '10.0.0.1'); assert.equal(getClientIp(request(' , '), trust), '10.0.0.1');
  }
});

test('Proxy: two proxies, the client is the second from the right', () => {
  assert.equal(getClientIp(request('203.0.113.7, 198.51.100.2'), 2), '203.0.113.7');
  assert.equal(getClientIp(request('1.2.3.4, 203.0.113.7, 198.51.100.2'), 2), '203.0.113.7', 'forged on the left');
  assert.equal(getClientIp(request('1.2.3.4'), 2), '10.0.0.1', 'shorter than declared: the request did not come through both proxies');
});

test('Proxy: ports, IPv6 and unreadable values never give a new quota', () => {
  assert.equal(getClientIp(request('203.0.113.7:51000'), 1), '203.0.113.7'); assert.equal(getClientIp(request('[2001:db8::7]:443'), 1), '2001:db8::7');
  assert.equal(getClientIp(request('2001:db8::7'), 1), '2001:db8::7'); assert.equal(getClientIp(request('unknown'), 1), '10.0.0.1'); assert.equal(getClientIp(request('203.0.113.7, x'), 1), '10.0.0.1');
});

test('Proxy: TRUST_PROXY accepts true or a number of proxies', () => {
  const before = process.env.TRUST_PROXY;
  try {
    for (const [raw, count] of [['true', 1], ['yes', 1], ['on', 1], ['1', 1], ['2', 2], ['false', 0], ['0', 0], ['', 0], ['-1', 0], ['two', 0], ['1.5', 0]]) { process.env.TRUST_PROXY = raw; assert.equal(loadConfig().trustProxy, count, raw); }
  } finally { if (before === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = before; }
});

test('Proxy: a forged header no longer resets the limit of sign-in attempts', () => serve({ trustProxy: true }, async ({ get }) => {
  const attempt = async (forwarded) => (await get('/api/v1/auth/login', { 'content-type': 'application/json', 'x-forwarded-for': forwarded }, { method: 'POST', body: '{"api_key":"wrong"}' })).status;
  const statuses = []; for (let i = 0; i < 12; i += 1) statuses.push(await attempt(`10.9.8.${i}, 203.0.113.7`));
  assert.deepEqual(statuses, [...Array(10).fill(401), 429, 429]);
  assert.equal(await attempt('203.0.113.8'), 401, 'another client keeps its own quota');
}));
