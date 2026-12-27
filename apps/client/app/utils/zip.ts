/*
 * A zip file without compression, for several downloads as one: browsers ask about, or drop, all
 * but the first of a row of them.
 */

const table = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  return crc;
});
const getCrc = (bytes: Uint8Array) => {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};

/** 1 January 1980, the first day a zip file knows. */
const NO_DATE = 0x21;
const UTF8_NAMES = 0x800;

/** Files of the same name get a number, as a zip can hold both and most programs open one. */
export const createZip = (files: readonly { name: string; bytes: Uint8Array<ArrayBuffer> }[]) => {
  const taken = new Set<string>();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const directory: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  let directorySize = 0;
  for (const { name, bytes } of files) {
    let free = name;
    for (let count = 2; taken.has(free.toLowerCase()); count += 1)
      free = name.replace(/(\.[^.]*)?$/, ` (${count})$1`);
    taken.add(free.toLowerCase());
    const path = new TextEncoder().encode(free);
    const crc = getCrc(bytes);
    const about = (view: DataView, at: number) => {
      view.setUint16(at, 20, true);
      view.setUint16(at + 2, UTF8_NAMES, true);
      view.setUint16(at + 8, NO_DATE, true);
      view.setUint32(at + 10, crc, true);
      view.setUint32(at + 14, bytes.length, true);
      view.setUint32(at + 18, bytes.length, true);
      view.setUint16(at + 22, path.length, true);
    };
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    about(local, 4);
    parts.push(new Uint8Array(local.buffer), path, bytes);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    about(entry, 6);
    entry.setUint32(42, offset, true);
    directory.push(new Uint8Array(entry.buffer), path);
    offset += 30 + path.length + bytes.length;
    directorySize += 46 + path.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...directory, new Uint8Array(end.buffer)], {
    type: 'application/zip',
  });
};
