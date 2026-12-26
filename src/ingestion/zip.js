/** Files of a ZIP archive received from a public source, read in memory: nothing is ever written, and every size is bounded before anything is unpacked. */
import zlib from 'node:zlib';

const END = 0x06054b50; const ENTRY = 0x02014b50; const LOCAL = 0x04034b50;

/**
 * Names and places of the files of an archive, from its central directory. `label` names the source in the errors.
 * @returns {{ name: string, size: number, read: (maxBytes: number) => Buffer }[]}
 */
export function zipEntries(buf, { label, maxEntries }) {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i -= 1) if (buf.readUInt32LE(i) === END) { end = i; break; }
  if (end === -1) throw new Error(`Invalid ${label} ZIP archive (EOCD missing).`);
  const count = buf.readUInt16LE(end + 10); let cursor = buf.readUInt32LE(end + 16);
  if (count === 0 || count > maxEntries || cursor >= buf.length) throw new Error(`Suspicious ${label} ZIP archive.`);
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== ENTRY) throw new Error('Invalid ZIP Central Directory entry.');
    const [method, packed, size, nameLength, local] = [buf.readUInt16LE(cursor + 10), buf.readUInt32LE(cursor + 20), buf.readUInt32LE(cursor + 24), buf.readUInt16LE(cursor + 28), buf.readUInt32LE(cursor + 42)];
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    cursor += 46 + nameLength + buf.readUInt16LE(cursor + 30) + buf.readUInt16LE(cursor + 32);
    entries.push({ name, size, read: (maxBytes) => unpack(buf, { local, method, packed, size, label, maxBytes }) });
  }
  return entries;
}

/** The size that the archive announces is not believed: unpacking stops at `maxBytes`. */
function unpack(buf, { local, method, packed, size, label, maxBytes }) {
  if (size > maxBytes || packed > buf.length) throw new Error(`${label} file too large.`);
  if (local + 30 > buf.length || buf.readUInt32LE(local) !== LOCAL) throw new Error('Invalid ZIP local header.');
  const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
  const data = buf.subarray(start, start + packed);
  if (data.length !== packed) throw new Error('Truncated ZIP data.');
  if (method === 0) { if (data.length > maxBytes) throw new Error(`${label} file too large.`); return data; }
  if (method === 8) return zlib.inflateRawSync(data, { maxOutputLength: maxBytes });
  throw new Error(`Unsupported ZIP compression method (${method}).`);
}
