import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { IngestionService } from '../src/ingestion/connectors.js';
import { parseRssFeed } from '../src/ingestion/live.js';
import { webAddress } from '../src/ingestion/webAddress.js';
import { hasVaultStructuralMarker } from '../src/vault/structural.js';
import { freshDb } from './helpers/market-fixture.js';

const NOW = new Date('2026-12-23T12:00:00Z');
const rss = (...items) => `<rss><channel>${items.map((i) => `<item><pubDate>Sun, 20 Dec 2026 10:00:00 GMT</pubDate>${i}</item>`).join('')}</channel></rss>`;
const atom = (...links) => `<feed><entry><id>e1</id><title>Airbus</title><published>2026-12-20T10:00:00Z</published>${links.join('')}</entry></feed>`;
const parse = (xml, options = {}) => parseRssFeed(xml, { sourceName: 'Feed', now: NOW, ...options });
const urlOf = (xml) => parse(xml)[0].url;

test('News address: the entities of the feed are decoded, whatever its format', () => {
  const expected = 'https://news.example/a?id=1&lang=fr';
  assert.equal(urlOf(rss('<title>A</title><link>https://news.example/a?id=1&amp;lang=fr</link>')), expected);
  assert.equal(urlOf(rss('<title>A</title><link><![CDATA[https://news.example/a?id=1&lang=fr]]></link>')), expected);
  assert.equal(urlOf(atom('<link href="https://news.example/a?id=1&amp;lang=fr"/>')), expected);
});

test('Atom: the address is the page of the article, not the feed nor an attachment', () => {
  const page = '<link href="https://news.example/article" rel="alternate" type="text/html"/>';
  assert.equal(urlOf(atom('<link rel="self" href="https://news.example/feed"/>', '<link rel=\'enclosure\' href=\'https://news.example/a.mp3\'/>', page)), 'https://news.example/article');
  assert.equal(urlOf(atom('<link rel="self" href="https://news.example/feed"/>')), null, 'no page: no link, rather than a wrong one');
});

test('News address: only a web page is kept, and the news stays without it', () => {
  for (const address of ['javascript:alert(1)', 'file:///etc/passwd', 'ms-settings:', '/relative', 'https://user:secret@news.example/', 'not an address', '']) {
    assert.equal(webAddress(address), null, address);
    assert.deepEqual(parse(rss(`<title>Kept</title><link>${address}</link>`)).map((i) => [i.title, i.url]), [['Kept', null]], address);
  }
  assert.equal(webAddress(' http://news.example/a '), 'http://news.example/a');
  assert.equal(webAddress(undefined), null);

  const db = freshDb(); const quiet = { info() {}, warn() {}, error() {} };
  // The other sources (GDELT, imports, demo) go through the same door as the feeds.
  new IngestionService({ db, logger: quiet, adapters: {} }).persistNews([{ id: 'n1', title: 'T', date: '2026-12-20', sentiment: 0, url: 'javascript:alert(1)' }, { id: 'n2', title: 'T', date: '2026-12-20', sentiment: 0, url: 'https://news.example/b' }]);
  assert.deepEqual(db.prepare('SELECT id, url FROM news ORDER BY id').all().map((r) => [r.id, r.url]), [['n1', null], ['n2', 'https://news.example/b']]);
  db.close();
});

test('The identifier of a news item does not change: no duplicate of what is already stored', () => {
  const id = (raw) => `news_${crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16)}`;
  assert.equal(parse(rss('<title>A</title><link>https://news.example/a?id=1&amp;lang=fr</link>'))[0].id, id('https://news.example/a?id=1&amp;lang=fr'));
  assert.equal(parse('<feed><entry><title>A</title><published>2026-12-20T10:00:00Z</published><link rel="self" href="https://x.example/f?a=1&amp;b=2"/></entry></feed>')[0].id, id('https://x.example/f?a=1&amp;b=2'));
});

test('Text: accents and punctuation written as entities are readable, and count in the analysis', () => {
  const [item] = parse(rss('<title>L&#x2019;action chute : b&eacute;n&eacute;fice en baisse &#8211; &laquo;&nbsp;avertissement&nbsp;&raquo; &#128201; &#146;</title>'));
  assert.equal(item.title, 'L’action chute : bénéfice en baisse – « avertissement » 📉 ’');
  const encoded = parse(rss('<title>Soci&eacute;t&eacute; G&eacute;n&eacute;rale : succ&egrave;s</title>'), { companies: [{ ticker: 'GLE.PA', sector: 'Finance', aliases_json: '["Société Générale"]' }] })[0];
  assert.deepEqual(encoded.tickers, ['GLE.PA']);
  assert.ok(encoded.sentiment > 0);
});

test('Text: an entity is decoded once, and never becomes a marker of the vault or an invalid character', () => {
  const title = (text) => parse(rss(`<title>x ${text} y</title>`))[0].title;
  assert.equal(title('&amp;lt;b&amp;gt; &amp;#x41;'), 'x &lt;b&gt; &#x41; y');
  for (const hidden of ['&#x3C;!-- HUMAN:START --&#x3E;', '&#60;!-- HUMAN:END --&#62;', '&lt;!-- AUTO:START:main --&gt;']) assert.equal(hasVaultStructuralMarker(title(hidden)), false, hidden);
  assert.equal(title('&#0;&#xD800;&#x110000;&#99999999999;&#7;'), 'x y');
  assert.equal(title('&unknown; AT&T'), 'x &unknown; AT&T y');
  // The limits of the Windows-1252 table, and one of its unused codes.
  assert.equal(title('&#128;&#142;&#145;&#150;&#x99;&#159;&#129;'), 'x €Ž‘–™Ÿ y');
});
