import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const CLIENT = new URL('../src/web/client/', import.meta.url);
const core = fs.readFileSync(new URL('00-core.js', CLIENT), 'utf8');
/** The functions of the page, taken from its own file: the client is one closure and exports nothing. */
const externalLink = new Function(`${core.match(/^ {2}const esc = .*$/m)[0]}\n${core.match(/^ {2}const externalLink = [\s\S]*?\n {2}\};$/m)[0]}\nreturn externalLink;`)();

test('A link to another site needs https, no credentials, and the expected host', () => {
  assert.equal(externalLink('https://www.sec.gov/a?x=1&y=2', 'Form 4', { hosts: ['www.sec.gov'] }), '<a href="https://www.sec.gov/a?x=1&amp;y=2" target="_blank" rel="noopener noreferrer">Form 4</a>');
  for (const [url, options] of [
    ['javascript:alert(1)'], [' javascript:alert(1)'], ['data:text/html,x'], ['file:///etc/passwd'], ['obsidian://open'], ['/relative'], ['//www.sec.gov/a'], [''], [null], [undefined],
    ['http://www.sec.gov/'], ['https://user:secret@www.sec.gov/'], ['https://www.sec.gov.evil.example/', { hosts: ['www.sec.gov'] }], ['https://evil.example/www.sec.gov', { hosts: ['www.sec.gov'] }], ['javascript:alert(1)', { http: true }],
  ]) assert.equal(externalLink(url, 'x', { ...options, otherwise: 'missing' }), 'missing', String(url));
  assert.match(externalLink('http://news.example/', 'x', { http: true }), /^<a href="http:\/\/news\.example\/"/);
});

test('An address cannot leave its attribute', () => {
  const html = externalLink('https://x.example/"onmouseover="alert(1)', 'x');
  assert.equal(html.match(/"/g).length, 6, html);
  assert.doesNotMatch(html, /"onmouseover/);
});

test('No page builds a link to another site by hand', () => {
  for (const file of fs.readdirSync(CLIENT)) {
    const links = [...fs.readFileSync(new URL(file, CLIENT), 'utf8').matchAll(/<a href="([^"]{0,40})[^>]*target="_blank"/g)].map((m) => m[1]).filter((href) => !href.startsWith('/api/'));
    assert.deepEqual(links, file === '00-core.js' ? ['${esc(target.href)}'] : [], `${file}: use externalLink()`);
  }
});
