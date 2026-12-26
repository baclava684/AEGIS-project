/**
 * Automatic updates: the installed application follows the `stable` branch of the repository, which only receives commits of `main` whose
 * checks are all green (ADR-025).
 *
 * Each new version is copied into its own folder, started once on an empty data folder, and only then used at the next start. A version
 * that does not start is dropped and the previous one comes back. Nothing here touches the data folder or the user's own copy of the project.
 * Git does the download, with the GitHub account already signed in on the computer: AEGIS never reads, asks for or stores a password.
 *
 * `state.json` is shared by the packaged `boot.js` and by every later version of this file: fields may be added, never renamed.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { replaceNow } from './replace.js';

export const REPOSITORY = 'https://github.com/baclava684/AEGIS-project.git';
/** Moved by `scripts/advance-stable.js` only. Installed applications read this name: never rename it. */
export const BRANCH = 'stable';
/** Folders of the repository that the application does not need. */
const LEFT_OUT = ['promo', 'tests', 'assets/promo*', '.github', 'third_party'];
/** Unconfirmed starts allowed before a version is judged broken: one may simply have been closed too early. */
const MAX_STARTS = 2;
/**
 * Checks a version must fail before it is judged broken: a good one may meet a computer that falls asleep, a full memory or an antivirus. Refused for ever at the first failure, the last
 * version published would never reach that computer.
 */
const MAX_TRIES = 3;
const EMPTY = Object.freeze({ bundled: null, shell: 1, current: null, previous: null, pending: null, trial: null, failed: [], tries: {}, info: {}, checkedAt: null });
const isSha = (v) => typeof v === 'string' && /^[0-9a-f]{40}$/.test(v);

/** Which version runs, which one waits, which ones failed. */
export class Versions {
  /** `preparing`: version that is being copied or checked. It is not in the state yet, and the cleaning must not take it for an old copy. */
  constructor(dir) { this.dir = dir; this.file = path.join(dir, 'state.json'); this.preparing = null; }

  folder(sha) { return path.join(this.dir, 'versions', sha.slice(0, 12)); }

  read() {
    let s = {}; try { s = JSON.parse(fs.readFileSync(this.file, 'utf8')) || {}; } catch { /* first start, or damaged file: the packaged version */ }
    const usable = (sha) => (isSha(sha) && fs.existsSync(path.join(this.folder(sha), 'desktop', 'main.js')) ? sha : null);
    return {
      ...EMPTY, ...s, current: usable(s.current), previous: usable(s.previous), pending: usable(s.pending),
      trial: isSha(s.trial?.sha) ? { sha: s.trial.sha, starts: Number(s.trial.starts) || 0 } : null,
      failed: Array.isArray(s.failed) ? s.failed.filter(isSha).slice(-20) : [], tries: Object.fromEntries(Object.entries(s.tries ?? {}).filter(([sha, n]) => isSha(sha) && Number.isInteger(n))), info: s.info && typeof s.info === 'object' ? s.info : {},
    };
  }

  write(changes) {
    const next = { ...this.read(), ...changes };
    const known = [next.current, next.previous, next.pending]; next.info = Object.fromEntries(Object.entries(next.info).filter(([sha]) => known.includes(sha)));
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file}.tmp`; fs.writeFileSync(tmp, JSON.stringify(next, null, 2)); replaceNow(tmp, this.file);
    return next;
  }

  /** Called once per start by `boot.js`: folder of the version to run, null for the packaged one. */
  start({ bundled, shell }) {
    let s = this.read();
    // Another installer was run since: the user chose it, it wins until the next check.
    if (s.bundled !== bundled) s = { ...EMPTY, failed: s.failed };
    s = { ...s, bundled, shell };
    if (s.pending) s = { ...s, previous: s.current, current: s.pending, pending: null, trial: { sha: s.pending, starts: 0 } };
    if (s.trial && s.trial.sha !== s.current) s.trial = null;
    if (s.trial) {
      s.trial = { ...s.trial, starts: s.trial.starts + 1 };
      if (s.trial.starts > MAX_STARTS) s = this.without(s);
    }
    this.write(s);
    return s.current ? this.folder(s.current) : null;
  }

  without(s) { return { ...s, failed: [...s.failed, s.current], current: s.previous, previous: null, trial: null }; }

  /** The interface of the current version was displayed: it is good, older copies can go. */
  confirm() { if (this.read().trial) this.write({ trial: null }); this.prune(); }

  /** Closed before the interface was displayed, by the user: this start says nothing about the version. */
  forgive() { const { trial } = this.read(); if (trial) this.write({ trial: { ...trial, starts: 0 } }); }

  /** The version on trial does not start: back to the previous one. False if the running version is not on trial. */
  reject() { const s = this.read(); if (!s.trial || !s.current) return false; this.write(this.without(s)); return true; }

  prune() {
    const s = this.read(); const keep = [s.current, s.previous, s.pending, this.preparing].filter(Boolean).map((sha) => path.basename(this.folder(sha)));
    if (this.preparing) keep.push(...['.tmp', '.tmp.index'].map((end) => `${path.basename(this.folder(this.preparing))}${end}`));
    let names = []; try { names = fs.readdirSync(path.join(this.dir, 'versions')); } catch { /* none yet */ }
    for (const name of names) if (!keep.includes(name)) { try { fs.rmSync(path.join(this.dir, 'versions', name), { recursive: true, force: true, maxRetries: 3 }); } catch { /* in use: next time */ } }
  }
}

/** Usual places of Git on Windows, GitHub Desktop included, when it is not in the PATH. */
export function gitCandidates({ platform = process.platform, env = process.env, list = (dir) => fs.readdirSync(dir) } = {}) {
  if (platform !== 'win32') return ['git', '/usr/bin/git', '/opt/homebrew/bin/git', '/usr/local/bin/git'];
  const local = env.LOCALAPPDATA || ''; const desk = path.win32.join(local, 'GitHubDesktop'); let apps = [];
  try { apps = list(desk).filter((n) => n.startsWith('app-')).sort().reverse(); } catch { /* not installed */ }
  return ['git', path.win32.join(env.ProgramFiles || 'C:\\Program Files', 'Git', 'cmd', 'git.exe'), path.win32.join(local, 'Programs', 'Git', 'cmd', 'git.exe'),
    ...apps.map((n) => path.win32.join(desk, n, 'resources', 'app', 'git', 'cmd', 'git.exe'))];
}

/** Windows: an antivirus may still be reading files that were just written. */
async function rename(from, to) {
  for (let left = 10; ; left -= 1) {
    try { fs.renameSync(from, to); return; } catch (err) { if (!left || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err; }
    await new Promise((resolve) => { setTimeout(resolve, 500); });
  }
}

/**
 * Git leaves its lock files when it is killed (power cut, computer switched off), and then refuses every later download. Nobody else uses this folder and the longest
 * command has ten minutes: an older lock belongs to nobody.
 */
export function removeStaleLocks(repo, { now = Date.now(), olderThanMs = 15 * 60_000 } = {}) {
  const removed = [];
  for (const dir of ['.', 'refs', 'refs/aegis']) {
    let names = []; try { names = fs.readdirSync(path.join(repo, dir)); } catch { continue; }
    for (const name of names.filter((n) => n.endsWith('.lock'))) {
      const file = path.join(repo, dir, name);
      try { if (now - fs.statSync(file).mtimeMs > olderThanMs) { fs.rmSync(file); removed.push(name); } } catch { /* gone, or in use: Git says so */ }
    }
  }
  return removed;
}

/** Why Git failed, in one word the interface can explain. */
export function gitProblem(stderr) {
  if (/authentication failed|could not read (username|password)|terminal prompts disabled|interactivity has been disabled|repository .*not found|error: 40[13]|permission denied/i.test(stderr)) return 'signin';
  if (/could not resolve host|unable to access|failed to connect|connection (was )?(reset|refused|timed out)|timed out|network is unreachable/i.test(stderr)) return 'offline';
  return 'error';
}

export class Updater {
  /** `tryOut(folder)` rejects if the version in this folder does not start. */
  constructor({ versions, tryOut, source = REPOSITORY, branch = BRANCH, log = () => {}, candidates = gitCandidates() }) {
    Object.assign(this, { versions, tryOut, source, branch, log, candidates });
    this.repo = path.join(versions.dir, 'repo.git'); this.status = 'idle'; this.running = null; this.git = null; this.stop = new AbortController();
  }

  run(args, { interactive = false, timeout = 60_000, index } = {}) {
    // No hook, no line ending conversion (files are checked by fingerprint), no password window, no console window.
    const fixed = ['-c', `core.hooksPath=${path.join(this.versions.dir, 'no-hooks')}`, '-c', 'core.autocrlf=false', '-c', 'core.eol=lf', '-c', 'core.longpaths=true', '-c', 'core.symlinks=false', '-c', 'core.fsmonitor=false', '-c', 'core.askPass='];
    const env = { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', ...(interactive ? {} : { GCM_INTERACTIVE: 'never' }), ...(index ? { GIT_INDEX_FILE: index } : {}) };
    for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_OBJECT_DIRECTORY', 'GIT_COMMON_DIR']) delete env[name];
    return new Promise((resolve, reject) => {
      execFile(this.git, [...fixed, ...args], { cwd: this.versions.dir, env, timeout, windowsHide: true, maxBuffer: 16e6, signal: this.stop.signal }, (err, stdout, stderr) => {
        if (!err) { resolve(stdout.trim()); return; }
        const message = String(stderr || err.message).trim().slice(-600);
        reject(Object.assign(new Error(message), { problem: err.killed ? 'offline' : gitProblem(message) }));
      });
    });
  }

  async findGit() {
    for (const file of this.git ? [] : this.candidates) {
      this.git = file; try { await this.run(['--version'], { timeout: 10_000 }); return true; } catch { this.git = null; }
    }
    return Boolean(this.git);
  }

  /** Checks, downloads and prepares the latest version. Resolves to the status; never rejects. One check at a time. */
  async check({ interactive = false } = {}) {
    if (interactive && this.running) await this.running;
    this.running ??= this.look(interactive).finally(() => { this.versions.preparing = null; }).catch((err) => { this.log('warn', `Update check: ${err.message}`); return err.problem || 'error'; })
      .then((status) => { this.status = status; this.running = null; if (!this.stop.signal.aborted) this.versions.write({ checkedAt: new Date().toISOString() }); return status; });
    return this.running;
  }

  async look(interactive) {
    this.status = 'checking'; fs.mkdirSync(this.versions.dir, { recursive: true });
    if (!(await this.findGit())) return 'nogit';
    const git = (args, options) => this.run([`--git-dir=${this.repo}`, ...args], options);
    if (!fs.existsSync(path.join(this.repo, 'HEAD'))) await this.run(['init', '--quiet', '--bare', '--template=', this.repo]);
    const stale = removeStaleLocks(this.repo); if (stale.length) this.log('info', `Update: locks of an interrupted download removed (${stale.join(', ')})`);
    await git(['config', 'remote.origin.url', this.source]);
    const remote = (await git(['ls-remote', 'origin', `refs/heads/${this.branch}`], { interactive })).split(/\s/)[0];
    // No checked version yet: wait. Falling back to another branch would deliver a commit nobody checked.
    if (!isSha(remote)) return 'unpublished';
    const s = this.versions.read(); const running = s.current || s.bundled;
    const stay = () => { if (s.pending) this.versions.write({ pending: null }); return 'latest'; };
    if (remote === s.pending) return 'ready';
    if (remote === running) return stay();
    // Asked for by the user, a version refused by its check is tried again; one that really started and failed on this computer is not.
    if (s.failed.includes(remote) && !(interactive && s.tries[remote])) return s.pending ? 'ready' : 'refused';

    this.status = 'downloading';
    // The whole commit at once, then only what changed: a partial clone would ask GitHub for the files one by one.
    const has = (sha) => git(['cat-file', '-e', `${sha}^{commit}`]).then(() => true, () => false);
    // Each commit keeps a reference: without one, Git does not tell the server what is already here and downloads everything again.
    const fetch = async (sha, name) => { if (!(await has(sha))) await git(['fetch', '--quiet', '--no-tags', '--depth=1', 'origin', `+${sha}:refs/aegis/${name}`], { interactive, timeout: 600_000 }); };
    await fetch(remote, 'next');
    // An installer, or an application 1.1.0 that followed `main`, can be ahead of the checked version. It waits there: going back would open
    // the database with an older program.
    if (isSha(running)) {
      await fetch(running, 'running').catch((err) => { if (['offline', 'signin'].includes(err.problem)) throw err; }); // else: unknown commit, test build
      const dateOf = async (sha) => Number(await git(['log', '-1', '--format=%ct', sha]));
      if (await has(running) && await dateOf(remote) < await dateOf(running)) return stay();
    }
    const needs = Number(JSON.parse(await git(['show', `${remote}:desktop/package.json`])).aegis?.shell) || 1;
    if (needs > s.shell) return 'installer';
    const [date, ...text] = (await git(['log', '-1', '--format=%cI%n%s%n%b', remote])).split('\n').filter(Boolean);
    // Merge commits carry the title of the pull request in their body.
    const title = (/^Merge /.test(text[0]) && text[1]) || text[0] || '';
    // The window may finish to open at any moment, and cleans the older copies then (`confirm`). On a slow computer it took this one with them, in the middle of its check.
    this.versions.preparing = remote;
    const final = this.versions.folder(remote); const tmp = `${final}.tmp`;
    fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(final, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
    await this.run([`--git-dir=${this.repo}`, `--work-tree=${tmp}`, 'checkout', '--quiet', '--force', remote, '--', ':/', ...LEFT_OUT.map((p) => `:(top,exclude)${p}`)], { timeout: 300_000, index: `${tmp}.index` });
    fs.rmSync(`${tmp}.index`, { force: true });

    await rename(tmp, final);

    this.status = 'testing';
    try { await this.tryOut(final); } catch (err) {
      if (this.stop.signal.aborted) throw err;
      const tries = (s.tries[remote] ?? 0) + 1;
      this.log('error', `Update ${remote.slice(0, 7)} refused, check ${tries}${tries < MAX_TRIES ? ` of ${MAX_TRIES}` : ''}: ${err.message}`);
      this.versions.preparing = null;
      this.versions.write({ tries: { [remote]: tries }, failed: tries < MAX_TRIES || s.failed.includes(remote) ? s.failed : [...s.failed, remote] }); this.versions.prune();
      return s.pending ? 'ready' : 'refused';
    }
    this.versions.write({ pending: remote, tries: {}, failed: s.failed.filter((sha) => sha !== remote), info: { ...s.info, [remote]: { date, title: title.slice(0, 200) } } }); this.versions.prune();
    this.log('info', `Update ${remote.slice(0, 7)} ready: ${title}`);
    return 'ready';
  }

  close() { this.stop.abort(); }

  /** What the Settings page shows. */
  summary() {
    const s = this.versions.read(); const of = (sha) => (sha ? { commit: sha.slice(0, 7), date: s.info[sha]?.date || null, title: s.info[sha]?.title || null } : null);
    return { status: this.status, current: of(s.current || (isSha(s.bundled) ? s.bundled : null)), pending: of(s.pending), checkedAt: s.checkedAt };
  }
}
