import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { createAppContext } from '../src/app.js';
import { chooseEncoding, compressedCacheStats, matchesEtag, MIN_COMPRESSED_BYTES, sendBody } from '../src/http/body.js';
import { sendJson } from '../src/http/responses.js';
import { createHttpServer } from '../src/server.js';

const ADMIN_KEY = process.env.DEFAULT_ADMIN_API_KEY;
let dir; let ctx; let server; let port;

/** Raw request: unlike fetch, nothing is decompressed or added. */
function get(url, headers = {}, { method = 'GET', at = port } = {}) {
  return new Promise((resolve, reject) => {
    http.request({ host: '127.0.0.1', port: at, path: url, method, headers }, (res) => {
      const parts = []; res.on('data', (d) => parts.push(d)); res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, raw: Buffer.concat(parts) }));
    }).on('error', reject).end();
  });
}
const plain = ({ headers, raw }) => ({ br: zlib.brotliDecompressSync, gzip: zlib.gunzipSync }[headers['content-encoding']]?.(raw) ?? raw).toString('utf8');
const nonceOf = (res) => res.headers['content-security-policy'].match(/'nonce-([^']+)'/)[1];

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-153-'));
  ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(dir, 'a.db'), vaultPath: path.join(dir, 'vault'), vaultBackupDir: path.join(dir, 'bk'), port: 0 } });
  server = createHttpServer(ctx);
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  port = server.address().port;
});
after(async () => { server.closeAllConnections(); await new Promise((resolve) => { server.close(resolve); }); ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('the encoding follows what the browser accepts', () => {
  for (const [header, expected] of [
    ['gzip, deflate, br, zstd', 'br'], ['gzip, deflate', 'gzip'], ['br;q=0.5, gzip;q=0.8', 'gzip'], ['br;q=0, gzip', 'gzip'], ['GZIP', 'gzip'], ['*', 'br'], ['br;q=0, *', 'gzip'],
    ['identity', null], ['deflate', null], ['gzip;q=0, br;q=0', null], ['', null], [undefined, null], ['gzip;q=nonsense', null], ['xbr, gzipped', null],
  ]) assert.equal(chooseEncoding(header), expected, String(header));
});

test('an ETag is compared as the standard says', () => {
  const etag = 'W/"abc"';
  for (const header of ['W/"abc"', '"abc"', '"x", W/"abc"', ' "x" , "abc" ', '*']) assert.equal(matchesEtag(header, etag), true, header);
  for (const header of [undefined, '', 'abc', '"abcd"', 'W/"x"', '"x", "y"']) assert.equal(matchesEtag(header, etag), false, String(header));
});

test('the page and its program are compressed, without changing a byte of the content', async () => {
  for (const url of ['/app.js', '/texts.js', '/texts.en.js', '/texts.fr-FR.js', '/openapi.yaml', '/aegis.html', '/csv-core.js', '/api/v1/strategies']) {
    const identity = await get(url);
    assert.equal(identity.headers['content-encoding'], undefined, url);
    for (const encoding of ['br', 'gzip']) {
      const res = await get(url, { 'Accept-Encoding': encoding });
      assert.equal(res.headers['content-encoding'], encoding, url);
      assert.equal(res.headers['content-length'], String(res.raw.length), url);
      assert.match(res.headers.vary, /accept-encoding/i, url);
      assert.equal(res.headers['content-type'], identity.headers['content-type'], url);
      assert.equal(plain(res), plain(identity), url);
      assert.ok(res.raw.length < identity.raw.length / 2, `${url} ${encoding}: ${res.raw.length} of ${identity.raw.length}`);
    }
    assert.match(identity.headers.vary, /accept-encoding/i, `${url}: a cache in between must keep the versions apart`);
  }
  const page = await get('/', { 'Accept-Encoding': 'br' });
  assert.ok(plain(page).includes(`<script nonce="${nonceOf(page)}" src="/start.js?v=`));
  const app = await get('/app.js', { 'Accept-Encoding': 'br' });
  const start = await get('/start.js', { 'Accept-Encoding': 'br' });
  for (const language of ['en', 'fr-FR']) {
    const texts = await get(`/texts.${language}.js`, { 'Accept-Encoding': 'br' }); const visit = page.raw.length + start.raw.length + texts.raw.length + app.raw.length;
    assert.ok(visit < 200 * 1024, `first visit, ${language}: ${visit} bytes`);
  }
  assert.ok(page.raw.length < 16 * 1024, `each address opened afterwards: ${page.raw.length} bytes`);
});

test('The files of the page are kept by the browser as long as they do not change', async () => {
  const page = plain(await get('/')); const named = [...page.matchAll(/(?:src|href|data-(?:app|en|fr))="(\/[^"]+\.js\?v=[0-9a-f]{16})"/g)].map(([, url]) => url); assert.deepEqual([...new Set(named.map((url) => url.split('?')[0]))].sort(), ['/app.js', '/start.js', '/texts.en.js', '/texts.fr-FR.js']);
  for (const url of named) {
    const asked = await get(url); assert.equal(asked.status, 200, url); assert.match(asked.headers['cache-control'], /immutable/, url); const [address] = url.split('?');
    for (const other of [address, `${address}?v=0123456789abcdef`]) { const answer = await get(other); assert.equal(answer.headers['cache-control'], 'no-cache', `${other}: a version that is not this one is not kept`); assert.equal(plain(answer), plain(asked)); }
  }
  assert.equal((await get('/texts.js')).status, 200, 'asked for by the applications installed before');
});

test('what gains nothing is sent as it is: small answers, pictures, fonts, sessions', async () => {
  const font = JSON.parse(fs.readFileSync('vendor/ibm-plex/manifest.json', 'utf8')).files;
  for (const url of ['/robots.txt', '/icon-192.png', `/vendor/fonts/${Object.keys(font)[0]}`, '/api/v1/auth/me']) {
    const res = await get(url, { 'Accept-Encoding': 'br, gzip' });
    assert.equal(res.headers['content-encoding'], undefined, url);
  }
  assert.ok(MIN_COMPRESSED_BYTES >= 1024);
});

test('a page that did not change answers 304, whatever the encoding', async () => {
  for (const url of ['/', '/app.js', '/texts.fr-FR.js', '/openapi.yaml', '/aegis.html', '/api/v1/strategies']) {
    const first = await get(url, { 'Accept-Encoding': 'br' });
    assert.match(first.headers.etag, /^W\/"[\w-]{20,}"$/, url);
    assert.equal((await get(url)).headers.etag, first.headers.etag, `${url}: the same content has the same ETag`);
    const again = await get(url, { 'Accept-Encoding': 'gzip', 'If-None-Match': first.headers.etag });
    assert.equal(again.status, 304, url); assert.equal(again.raw.length, 0, url);
    assert.equal(again.headers.etag, first.headers.etag, url);
    assert.equal(again.headers['cache-control'], first.headers['cache-control'], url);
    assert.equal(again.headers['content-encoding'], undefined, url); assert.equal(again.headers['content-type'], undefined, url);
    assert.equal(again.headers['x-content-type-options'], 'nosniff', url);
    assert.equal((await get(url, { 'If-None-Match': '"another"' })).status, 200, url);
  }
  assert.notEqual((await get('/')).headers.etag, (await get('/risque')).headers.etag, 'two pages, two ETags');
  assert.equal((await get('/')).headers['cache-control'], 'no-cache', 'the browser asks again each time');
});

test('the nonce is new in every answer, 304 included, and an old one opens nothing', async () => {
  const seen = new Set(); const first = await get('/'); seen.add(nonceOf(first));
  for (let i = 0; i < 3; i += 1) seen.add(nonceOf(await get('/')));
  for (let i = 0; i < 3; i += 1) {
    const res = await get('/', { 'If-None-Match': first.headers.etag });
    assert.equal(res.status, 304); seen.add(nonceOf(res));
  }
  assert.equal(seen.size, 7, 'seven answers, seven nonces');
  // After a 304, the browser joins the page it kept (old nonce) to the new policy. The page must therefore never need its nonce: its only
  // program comes from the same origin ('self'), its styles from 'unsafe-inline'. A program written inside the page would break here.
  for (const [, attributes, body] of plain(first).matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
    assert.ok(/type="application\/json"/.test(attributes) || (/src="\/[^"/]/.test(attributes) && body === ''), `program inside the page: ${attributes}`);
  }
  assert.doesNotMatch(plain(first), /\son[a-z]+="/);
  assert.match(first.headers['content-security-policy'], /script-src 'self' 'nonce-/); assert.match(first.headers['content-security-policy'], /style-src 'self' 'unsafe-inline'/);
});

test('private data never reaches the disk of the browser, and an ETag never replaces the right to read', async () => {
  const etag = (await get('/api/v1/risk')).headers.etag;
  for (const headers of [{}, { 'Accept-Encoding': 'br' }, { 'If-None-Match': etag }]) assert.equal((await get('/api/v1/risk', headers)).headers['cache-control'], 'no-store');
  const locked = createHttpServer({ ...ctx, config: { ...ctx.config, requireAuthForPrivateReads: true } });
  await new Promise((resolve) => { locked.listen(0, '127.0.0.1', resolve); }); const at = locked.address().port;
  try {
    const refused = await get('/api/v1/risk', { 'If-None-Match': etag }, { at });
    assert.equal(refused.status, 401); assert.equal(refused.headers.etag, undefined);
    assert.equal((await get('/api/v1/risk', { 'If-None-Match': '*' }, { at })).status, 401);
    assert.equal((await get('/api/v1/risk', { Authorization: `Bearer ${ADMIN_KEY}` }, { at })).status, 200);
  } finally { locked.closeAllConnections(); await new Promise((resolve) => { locked.close(resolve); }); }
});

test('an answer whose data changed has another ETag', async () => {
  const before153 = await get('/api/v1/strategies');
  ctx.db.prepare('UPDATE strategies SET name = name || \' 2\' WHERE rowid = (SELECT MIN(rowid) FROM strategies)').run();
  const now = await get('/api/v1/strategies', { 'If-None-Match': before153.headers.etag });
  assert.equal(now.status, 200); assert.notEqual(now.headers.etag, before153.headers.etag);
});

test('errors and writes have no ETag and never answer 304', async () => {
  const big = { error: 'x'.repeat(5000) };
  const small = http.createServer((req, res) => { sendJson(res, req.url === '/error' ? 404 : 200, big); });
  await new Promise((resolve) => { small.listen(0, '127.0.0.1', resolve); }); const at = small.address().port;
  try {
    for (const [url, method] of [['/error', 'GET'], ['/ok', 'POST']]) {
      const res = await get(url, { 'If-None-Match': '*', 'Accept-Encoding': 'gzip' }, { at, method });
      assert.notEqual(res.status, 304, url); assert.equal(res.headers.etag, undefined, url);
      assert.deepEqual(JSON.parse(plain(res)), big, url);
    }
  } finally { small.closeAllConnections(); await new Promise((resolve) => { small.close(resolve); }); }
});

test('HEAD gives the headers of GET, without a body', async () => {
  for (const url of ['/', '/app.js', '/api/v1/strategies', '/icon-192.png']) for (const headers of [{}, { 'Accept-Encoding': 'br' }]) {
    const [head, full] = [await get(url, headers, { method: 'HEAD' }), await get(url, headers)];
    assert.equal(head.raw.length, 0, url);
    for (const name of ['content-encoding', 'content-type', 'content-length', 'etag', 'vary', 'cache-control']) assert.equal(head.headers[name], full.headers[name], `${url} ${name}`);
    // The nonce is drawn again: the compressed size of the page changes by a few bytes, so no length is announced.
    assert.equal(full.headers['content-length'], url === '/' && headers['Accept-Encoding'] ? undefined : String(full.raw.length), url);
  }
});

test('a fixed file is compressed once, and the memory used stays bounded', async () => {
  await get('/app.js', { 'Accept-Encoding': 'br' });
  const { hits, bytes, maxBytes } = compressedCacheStats();
  await get('/app.js', { 'Accept-Encoding': 'br' });
  assert.equal(compressedCacheStats().hits, hits + 1);
  assert.ok(bytes > 0 && bytes <= maxBytes && maxBytes <= 8 * 1024 * 1024);
  // The address of the page is chosen by the visitor: it must not fill the memory.
  const { bytes: stable } = compressedCacheStats();
  for (let i = 0; i < 20; i += 1) await get(`/analyses/T${i}`, { 'Accept-Encoding': 'br' });
  assert.equal(compressedCacheStats().bytes, stable);
});

test('beyond its limit, the memory of compressed files drops the oldest', () => {
  const answer = (body) => { const out = {}; sendBody({ req: { method: 'GET', headers: { 'accept-encoding': 'gzip' } }, writeHead: (status, headers) => Object.assign(out, { status, headers }), end: (sent) => { out.sent = sent; } }, 200, body, { 'Content-Type': 'text/plain' }, { fixed: true }); return out; };
  const files = Array.from({ length: 12 }, () => crypto.randomBytes(400_000).toString('hex'));
  for (const file of files) { assert.equal(zlib.gunzipSync(answer(file).sent).toString(), file); const { bytes, maxBytes } = compressedCacheStats(); assert.ok(bytes <= maxBytes, `${bytes}`); }
  const { hits } = compressedCacheStats(); answer(files.at(-1)); assert.equal(compressedCacheStats().hits, hits + 1);
  answer(files[0]); assert.equal(compressedCacheStats().hits, hits + 1, 'the first file had left');
});

/** The function `api` of the interface alone, with a network that records what it receives. */
function clientApi(answer) {
  const source = fs.readFileSync('src/web/client/00-core.js', 'utf8');
  const code = source.slice(source.indexOf('/** Appels API'), source.indexOf('let toastTimer'));
  const asked = []; const listeners = {}; let badge = 0; const document = { addEventListener: (type, fn) => { listeners[type] = fn; } };
  const context = vm.createContext({ asked, document, refreshSessionBadge() { badge += 1; }, t: (key) => key, storedSentence: (text) => text, notify() {}, setTimeout, fetch: async (url, { method, headers }) => { asked.push([method, url, headers['If-None-Match'] ?? null]); return answer(url, headers['If-None-Match'], method); } });
  vm.runInContext(`${code}\nglobalThis.api = api;`, context);
  return { api: context.api, asked, click: (detail) => listeners.click({ detail }), key: (repeat) => listeners.keydown({ repeat }), badge: () => badge };
}

test('a double click is one action, and the same action asked again on purpose is a new one', async () => {
  let n = 0; let refused = false; const { api, asked, click, key, badge } = clientApi(() => { n += 1; return refused ? new Response('{"error":"no"}', { status: 401 }) : new Response(`{"n":${n}}`); });
  const post = (url = '/a', body = '{"x":1}') => api(url, { method: 'POST', body }); const times = async (list) => { const from = asked.length; for (const step of list) await step(); return asked.length - from; };
  assert.equal(await times([() => click(1), post, () => click(2), post]), 1, 'the second click of a double click'); assert.equal((await post()).n, 1, 'gets the answer of the first');
  assert.equal(await times([() => click(1), post, () => click(1), post]), 2, 'two clicks apart are two actions');
  assert.equal(await times([() => click(1), post, () => click(2), () => post('/a', '{"x":2}'), () => post('/b')]), 3, 'another content or another address is another action');
  assert.equal(await times([() => click(2), () => click(0), () => post('/c'), () => post('/c')]), 1, 'a click made by the program changes nothing'); assert.equal(await times([() => key(false), () => post('/d'), () => key(true), () => post('/d'), () => key(false), () => post('/d')]), 2, 'a key held down');
  click(1); const from = asked.length; const both = await Promise.all([post('/slow'), post('/slow')]); assert.equal(asked.length - from, 1, 'asked again while it is running'); assert.equal(both[0], both[1]);
  assert.equal(await times([() => click(2), () => api('/read'), () => api('/read')]), 2, 'readings are never held back');
  refused = true; click(1); await assert.rejects(() => post('/no'), { message: 'no' }); assert.equal(badge(), 1, 'the session has ended: the header is read again'); await assert.rejects(() => api('/me', { background: true }), { message: 'no' }); assert.equal(badge(), 1, 'not from the header itself');
  refused = false; assert.equal(await times([() => click(1), () => post('/no')]), 1, 'after a refusal, the same words are sent again');
});

test('the interface reuses an unchanged answer from its memory, and forgets everything at the first write', async () => {
  let content = '{"list":[2,1]}'; let status = 200;
  const { api, asked } = clientApi((url, etag) => {
    if (status !== 200) return new Response('{"error":"no"}', { status });
    const own = `W/"${content.length}${content}"`.replaceAll('"list"', '');
    return etag === own ? new Response(null, { status: 304, headers: { ETag: own } }) : new Response(content, { headers: url.includes('small') ? {} : { ETag: own } });
  });
  const first = await api('/a'); first.list.sort();
  assert.deepEqual([...(await api('/a')).list], [2, 1], 'each caller gets its own copy');
  assert.notEqual(asked[1][2], null); assert.equal(asked[0][2], null);
  content = '{"list":[7]}'; assert.deepEqual([...(await api('/a')).list], [7], 'a change is seen at once');
  await api('/small'); await api('/small'); assert.equal(asked.at(-1)[2], null, 'nothing is kept without an ETag');
  status = 401; await assert.rejects(() => api('/a'), { message: 'no' }); status = 200;
  await api('/api/v1/auth/logout', { method: 'POST' }); await api('/a');
  assert.equal(asked.at(-1)[2], null, 'signing out empties the memory');
  let release; const slow = new Promise((resolve) => { release = resolve; }); const late = clientApi(async (url) => { if (url === '/late') await slow; return new Response('{}', { headers: { ETag: 'W/"x"' } }); });
  const pending = late.api('/late'); await late.api('/api/v1/auth/logout', { method: 'POST' }); release(); await pending; await late.api('/late');
  assert.equal(late.asked.at(-1)[2], null, 'an answer that arrives after signing out is not kept');
  for (let i = 0; i < 30; i += 1) await api(`/page${i}`);
  await api('/page0'); assert.equal(asked.at(-1)[2], null, 'the oldest answers leave');
  await api('/page29'); assert.notEqual(asked.at(-1)[2], null);
});
