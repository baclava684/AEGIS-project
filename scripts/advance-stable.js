#!/usr/bin/env node
/**
 * Delivers a commit to the installed applications: moves the branch `stable` forward to it (ADR-025).
 *
 *   node scripts/advance-stable.js <commit> [remote]
 *
 * Run by `.github/workflows/delivery.yml` once every check is green on this exact commit. It never forces: `stable` only moves forward,
 * along `main`, and in the order of the dates, which installed applications compare to know that a version is newer.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { BRANCH } from '../desktop/updates.js';

const [commit = '', remote = 'origin'] = process.argv.slice(2);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const contains = (tip, sha) => spawnSync('git', ['merge-base', '--is-ancestor', sha, tip], { stdio: 'ignore' }).status === 0;
const dateOf = (sha) => Number(git('log', '-1', '--format=%ct', sha));
function refuse(reason) { console.error(`::error::${reason}`); process.exit(1); }

if (!/^[0-9a-f]{40}$/.test(commit)) refuse('Give the full identifier of a commit.');
git('fetch', '--quiet', '--no-tags', remote, '+refs/heads/main:refs/delivery/main');
if (!contains('refs/delivery/main', commit)) refuse(`${commit} is not on main.`);
if (dateOf(commit) > Date.now() / 1000 + 3600) refuse(`The date of ${commit} is in the future: every later version would look older.`);

const [stable] = git('ls-remote', remote, `refs/heads/${BRANCH}`).split(/\s/);
if (stable) {
  git('fetch', '--quiet', '--no-tags', remote, stable);
  if (contains(stable, commit)) { console.log(`${commit} is already delivered: ${BRANCH} is at ${stable}.`); process.exit(0); }
  if (!contains(commit, stable)) refuse(`${commit} does not follow ${BRANCH} (${stable}).`);
  if (dateOf(commit) < dateOf(stable)) refuse(`The date of ${commit} is before the one of ${BRANCH} (${stable}).`);
}
git('push', '--quiet', remote, `${commit}:refs/heads/${BRANCH}`);
console.log(`${BRANCH}: ${stable || 'created'} -> ${commit}`);
