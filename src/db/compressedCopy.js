/**
 * Database backups on less disk. A copy of the whole Paris market weighs 616 MB, 69 MB once compressed, and fourteen are kept. The most recent ones stay as they are,
 * ready for any version of AEGIS and any SQLite tool; the older ones become ordinary `.gz` files, that `gunzip` opens too.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import { finishCopy } from '../heldFiles.js';

const KEEP_PLAIN = 2;
const CHUNK = { highWaterMark: 1 << 20 };
const FIXED_HEADER = Buffer.from([0x1f, 0x8b, 8, 0x10, 0, 0, 0, 0, 0, 0xff]); // gzip, with a comment (RFC 1952)

export const isCompressed = (file) => file.endsWith('.gz');

/** What the comment of a compressed copy says, without reading the rest: `{ own_rows }`, or null for another file. */
export function readNote(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const start = Buffer.alloc(256);
    const read = fs.readSync(fd, start, 0, start.length, 0);
    const end = start.indexOf(0, FIXED_HEADER.length);
    if (read < FIXED_HEADER.length || !start.subarray(0, 4).equals(FIXED_HEADER.subarray(0, 4)) || end < 0) return null;
    return JSON.parse(start.subarray(FIXED_HEADER.length, end).toString('latin1'));
  } catch { return null; } finally { fs.closeSync(fd); }
}

async function sha256Of(stream) {
  const hash = crypto.createHash('sha256');
  for await (const block of stream) hash.update(block);
  return hash.digest('hex');
}

/** Writes `file` compressed into `target`, on the disk for good when it returns. @returns {Promise<string>} SHA-256 of what was read */
async function compressTo(file, target, note) {
  const hash = crypto.createHash('sha256');
  let crc = 0;
  let size = 0;
  const out = fs.createWriteStream(target, { flags: 'wx', mode: 0o600 });
  out.write(Buffer.concat([FIXED_HEADER, Buffer.from(JSON.stringify(note), 'latin1'), Buffer.from([0])]));
  const read = async function* read(source) {
    for await (const block of source) { hash.update(block); crc = zlib.crc32(block, crc); size += block.length; yield block; }
  };
  await pipeline(fs.createReadStream(file, CHUNK), read, zlib.createDeflateRaw({ level: 1 }), out, { end: false });
  const trailer = Buffer.alloc(8);
  trailer.writeUInt32LE(crc, 0);
  trailer.writeUInt32LE(size % 2 ** 32, 4);
  out.end(trailer);
  await once(out, 'close');
  const fd = fs.openSync(target, 'r+');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

/**
 * Compresses the older copies of a folder, the oldest first, and none any more once `budgetMs` has passed: the others wait for the next night. A copy is removed only after
 * its compressed form has been read again in full and found identical. One that cannot be compressed (disk full, file in use) stays as it is.
 * @param {string} dir
 * @param {string[]} names copies of the folder, most recent first
 * @param {{ ownRows: (file: string) => number, budgetMs?: number }} options
 */
export async function compressOlder(dir, names, { ownRows, budgetMs = 60_000 }) {
  const started = performance.now();
  const result = { compressed: 0, freed_bytes: 0 };
  for (const name of names.slice(KEEP_PLAIN).reverse()) {
    if (isCompressed(name)) continue;
    if (performance.now() - started > budgetMs) break;
    const file = path.join(dir, name);
    const part = `${file}.gz.part`;
    try {
      fs.rmSync(part, { force: true });
      const { mtime, size } = fs.statSync(file);
      const written = await compressTo(file, part, { own_rows: ownRows(file) });
      if (await sha256Of(fs.createReadStream(part, CHUNK).pipe(zlib.createGunzip())) !== written) throw new Error('The compressed copy differs from its source.');
      fs.utimesSync(part, mtime, mtime); // the date of the backup, not of its compression
      await finishCopy(part, `${file}.gz`);
      fs.rmSync(file);
      result.compressed += 1;
      result.freed_bytes += size - fs.statSync(`${file}.gz`).size;
    } catch (err) {
      fs.rmSync(part, { force: true });
      return { ...result, failed: { name, error: err.code ?? err.message } };
    }
  }
  return result;
}

/** Calls `use` with a readable database file: the copy itself, or for a compressed one a temporary file, removed afterwards. */
export async function withPlainCopy(file, use, { tmpRoot = os.tmpdir() } = {}) {
  if (!isCompressed(file)) return use(file);
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'aegis-backup-'));
  try {
    const plain = path.join(dir, path.basename(file, '.gz'));
    await pipeline(fs.createReadStream(file, CHUNK), zlib.createGunzip(), fs.createWriteStream(plain, { flags: 'wx', mode: 0o600 }));
    return await use(plain);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
