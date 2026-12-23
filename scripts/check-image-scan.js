#!/usr/bin/env node
/** Result of the scan of the Docker image, in one table: `node scripts/check-image-scan.js scan.json`. Fails when an update of the base image would remove a high or critical vulnerability. */
import fs from 'node:fs';
import { summarizeImageScan } from '../src/operations/imageScan.js';

const { known, fixable, urgent } = summarizeImageScan(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
const lines = [`Docker image: ${known} known vulnerabilities, ${fixable.length} removed by an update, of which ${urgent.length} high or critical.`];
if (fixable.length) lines.push('', '| Vulnerability | Package | Version | Severity |', '|---|---|---|---:|', ...fixable.map((v) => `| ${v.id} | ${v.name} | ${v.version} | ${v.severity || 'unknown'} |`));
if (urgent.length) lines.push('', 'Update the base image: the digest in the first line of the `Dockerfile`, or the pull request of Dependabot.');
console.log(lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
if (urgent.length) process.exitCode = 1;
