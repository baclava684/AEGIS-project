import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeImageScan } from '../src/operations/imageScan.js';

const DEBIAN = 'Debian:13';
const entry = (name, version, vulnerabilities) => ({ package: { ecosystem: DEBIAN, name, version }, groups: vulnerabilities.map((v) => ({ ids: [v.id], max_severity: v.severity })), vulnerabilities });
const fixedIn = (ecosystem, name) => [{ package: { ecosystem, name }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }, { fixed: '2' }] }] }];
const report = (...packages) => ({ results: [{ packages }] });

test('Image scan: only what an update removes counts, and only the high ones fail', () => {
  const { known, fixable, urgent } = summarizeImageScan(report(
    entry('zlib', '1', [{ id: 'CVE-A', severity: '9.8', affected: fixedIn(DEBIAN, 'zlib') }]),
    entry('zlib', '1', [{ id: 'CVE-A', severity: '9.8', affected: fixedIn(DEBIAN, 'zlib') }]), // same vulnerability, second layer
    entry('gzip', '1', [{ id: 'CVE-B', severity: '4.0', affected: fixedIn(DEBIAN, 'gzip') }, { id: 'CVE-C', affected: fixedIn(DEBIAN, 'gzip') }]),
    entry('perl', '1', [{ id: 'CVE-D', severity: '9.8', affected: [{ package: { ecosystem: DEBIAN, name: 'perl' }, ranges: [{ events: [{ introduced: '0' }] }] }] }]),
    entry('glibc', '1', [{ id: 'CVE-E', severity: '9.8', affected: fixedIn('Debian:14', 'glibc') }]),
  ));
  assert.equal(known, 5);
  assert.deepEqual(fixable.map((v) => [v.id, v.severity]), [['CVE-A', 9.8], ['CVE-B', 4], ['CVE-C', 0]]);
  assert.deepEqual(urgent.map((v) => v.id), ['CVE-A']);
});

test('Image scan: an empty result is accepted, an unreadable report is not', () => {
  assert.deepEqual(summarizeImageScan({ results: [] }), { known: 0, fixable: [], urgent: [] });
  for (const broken of [null, {}, { error: 'no network' }]) assert.throws(() => summarizeImageScan(broken), /Unreadable scan report/);
});
