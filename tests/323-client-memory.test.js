/** A chart is forgotten with the page that showed it. Every chart ever seen used to stay in memory: 12 KB for each page opened, without end on a screen left on. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('The points of a chart are kept by its element only, and it can be drawn again at another width', () => {
  const text = fs.readFileSync(new URL('../src/web/client/12-viz.js', import.meta.url), 'utf8'); const [from, to] = ['  const vizSpecs = new Map();', '  function mountViz(']; const start = text.indexOf(from); assert.ok(start >= 0 && text.indexOf(to) > start);
  const esc = String; const fmt = (n, d = 2) => Number(n).toFixed(d);
  const { viz, drawViz, vizSpecs } = vm.runInNewContext(`${text.slice(start, text.indexOf(to))}\n({ viz, drawViz, vizSpecs })`, { esc, fmt, dateFr: esc, t: esc, locale: 'en', val: fmt, num: Number, price: fmt, Intl });
  const part = () => ({ addEventListener() {}, setAttribute() {}, removeAttribute() {}, querySelector: part, style: {}, offsetWidth: 0 });
  const element = (html, width) => ({ clientWidth: width, innerHTML: '', getAttribute: () => /data-viz="(viz-\d+)"/.exec(html)[1], querySelector: part });
  const spec = (n) => ({ label: `chart ${n}`, series: [{ name: 'a', color: 'red', points: Array.from({ length: 40 }, (_, i) => [new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), n + i]) }] });
  let last = null;
  for (let page = 0; page < 200; page += 1) { last = element(viz(spec(page)), 900); assert.equal(vizSpecs.size, 1, 'known between its text and its drawing'); drawViz(last); assert.equal(vizSpecs.size, 0, `page ${page}`); }
  const wide = last.innerHTML; assert.match(wide, /viewBox="0 0 900 /); last.clientWidth = 400; drawViz(last); assert.match(last.innerHTML, /viewBox="0 0 400 /); assert.match(last.innerHTML, /chart 199/);
});
