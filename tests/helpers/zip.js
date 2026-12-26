import zlib from 'node:zlib';

/** A valid ZIP archive of these files, `[name, content]`. `lie`: the unpacked size that it announces. */
export function buildZip(files, { method = 8, lie = null } = {}) {
  const parts = []; const directory = []; let offset = 0;
  for (const [filename, content] of files) {
    const name = Buffer.from(filename, 'utf8'); const raw = Buffer.from(content); const data = method === 8 ? zlib.deflateRawSync(raw) : raw; const size = lie ?? raw.length;
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(method, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(size, 22); local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(method, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(size, 24); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42);
    parts.push(local, name, data); directory.push(entry, name); offset += 30 + name.length + data.length;
  }
  const central = Buffer.concat(directory); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, central, end]);
}
