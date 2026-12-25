/*
 * Opens Office files (.xlsx, .docx, .pptx), which are zip files of XML, without a library. They are
 * outside input: a small one can unpack to gigabytes, so nothing is ever unpacked past a limit, and
 * entities a file defines are never expanded.
 */

const MAX_PART_CHARS = 2_000_000;
const MAX_TEXT_CHARS = 1_000_000;
/** Small, since Safari hands over all that a piece unpacks to at once. */
const PIECE_BYTES = 4_096;

interface Entry {
  method: number;
  size: number;
  /** As the file claims it. */
  unpackedSize: number;
  offset: number;
  /** Of what it unpacks to, or 0 when the file doesn't say. */
  checksum: number;
}

const openZip = (bytes: Uint8Array<ArrayBuffer>) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  const firstEnd = Math.max(0, end - 0xffff);
  while (end >= firstEnd && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < firstEnd) throw new Error('Not a zip file');

  const entries = new Map<string, Entry>();
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left -= 1) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('Damaged zip file');
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    entries.set(name.toLowerCase(), {
      method: view.getUint16(at + 10, true),
      size: view.getUint32(at + 20, true),
      unpackedSize: view.getUint32(at + 24, true),
      offset: view.getUint32(at + 42, true),
      checksum: view.getUint32(at + 16, true),
    });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }

  const unpack = ({ method, size, offset }: Entry) => {
    if (method !== 0 && method !== 8) throw new Error('Unknown compression');
    let from = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
    const end = Math.min(from + size, bytes.length);
    const packed = new ReadableStream<Uint8Array<ArrayBuffer>>(
      {
        pull: (controller) => {
          if (from >= end) return controller.close();
          controller.enqueue(bytes.slice(from, Math.min(from + PIECE_BYTES, end)));
          from += PIECE_BYTES;
        },
      },
      { highWaterMark: 0 }
    );
    return (
      method === 8 ? packed.pipeThrough(new DecompressionStream('deflate-raw')) : packed
    ).getReader();
  };

  /**
   * With `onPiece` the text goes there as it arrives, until that returns true, and isn't kept. An
   * empty piece says that the part has ended.
   */
  const read = async (
    name: string,
    maxChars = MAX_PART_CHARS,
    onPiece?: (piece: string) => boolean
  ) => {
    const entry = entries.get(name.toLowerCase());
    if (!entry) return undefined;
    const reader = unpack(entry);
    const decoder = new TextDecoder();
    let text = '';
    let length = 0;
    while (length <= maxChars) {
      const { done, value } = await reader.read();
      if (done) {
        onPiece?.('');
        return { text, isWhole: true };
      }
      const piece = decoder.decode(value, { stream: true });
      length += piece.length;
      if (!onPiece) text += piece;
      else if (onPiece(piece)) break;
    }
    void reader.cancel().catch(() => undefined);
    return { text: text.slice(0, maxChars), isWhole: false };
  };
  /** The first `maxBytes` of a part, or all of a shorter one. */
  const readBytes = async (name: string, maxBytes: number) => {
    const entry = entries.get(name.toLowerCase());
    if (!entry) return undefined;
    const reader = unpack(entry);
    const pieces: Uint8Array<ArrayBuffer>[] = [];
    let length = 0;
    while (length <= maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      pieces.push(value);
      length += value.length;
    }
    void reader.cancel().catch(() => undefined);
    const whole = new Uint8Array(length);
    let at = 0;
    for (const piece of pieces) {
      whole.set(piece, at);
      at += piece.length;
    }
    return { bytes: whole.subarray(0, maxBytes), isWhole: length <= maxBytes };
  };
  return {
    read,
    readBytes,
    getSize: (name: string) => entries.get(name.toLowerCase())?.unpackedSize ?? 0,
    /** The same for two parts with the same content, or nothing for a part that isn't there. */
    getContentKey: (name: string) => {
      const entry = entries.get(name.toLowerCase());
      if (!entry) return undefined;
      return entry.checksum ? `${entry.checksum} ${entry.unpackedSize}` : name.toLowerCase();
    },
  };
};

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export const decodeXml = (text: string) =>
  text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w{2,4}));/gi, (whole, hex, decimal, name) => {
    if (name) return entities[name] ?? whole;
    const code = hex ? parseInt(hex, 16) : Number(decimal);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

export interface XmlHandlers {
  open?: (tag: string, attributes: (name: string) => string | undefined) => void;
  text?: (text: string) => void;
  /** Returning true stops reading. */
  close?: (tag: string) => boolean | void;
}

const MAX_TAG_CHARS = 2_000;

/** The tag's own `>`: attributes may hold one too. */
const findTagEnd = (xml: string, start: number) => {
  const marks = /["'>]/g;
  marks.lastIndex = start;
  for (let mark = marks.exec(xml); mark; mark = marks.exec(xml)) {
    if (mark[0] === '>') return mark.index;
    const close = xml.indexOf(mark[0], mark.index + 1);
    if (close < 0) return -1;
    marks.lastIndex = close + 1;
  }
  return -1;
};

/**
 * Walks XML that may end anywhere. Tags come without their namespace prefix. Searches only ever
 * move forward, so crafted input can't make it slow. Returns where the part starts that was cut
 * off, or nothing once a handler stopped it.
 */
export const walkXml = (xml: string, { open, text, close }: XmlHandlers) => {
  let at = 0;
  while (at < xml.length) {
    const start = xml.indexOf('<', at);
    if (start < 0) return at;
    if (start !== at) text?.(decodeXml(xml.slice(at, start)));
    const [skip, ending] = xml.startsWith('<![CDATA[', start)
      ? [9, ']]>']
      : xml.startsWith('<!--', start)
        ? [4, '-->']
        : [1, '>'];
    const end = skip === 1 ? findTagEnd(xml, start) : xml.indexOf(ending, start + skip);
    if (end < 0) return start;
    at = end + ending.length;
    if (skip === 9) text?.(xml.slice(start + skip, end));
    if (skip !== 1) continue;
    const tag = xml.slice(start + 1, Math.min(end, start + MAX_TAG_CHARS));
    const [, slash, name] = /^(\/?)(?:[\w.-]+:)?([\w.-]+)/.exec(tag) ?? [];
    if (!name) continue;
    if (!slash) {
      open?.(name, (attribute) => {
        const found = new RegExp(`\\s${attribute}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
        return found ? decodeXml(found[1] ?? found[2]) : undefined;
      });
    }
    if ((slash || xml[end - 1] === '/') && close?.(name)) return undefined;
  }
  return at;
};

/** Walks XML that arrives in pieces, for `read`. Returns true once no more is needed. */
export const createXmlReader = (handlers: XmlHandlers) => {
  let rest = '';
  let nextLength = 0;
  return (piece: string) => {
    rest += piece;
    // A long tag comes in many pieces, and looking for its end again after each would take ages.
    if (piece && rest.length < nextLength) return false;
    const end = walkXml(rest, handlers);
    if (end === undefined) return true;
    rest = rest.slice(end);
    nextLength = rest.length * 2;
    // No tag or text is that long, so this isn't one.
    return rest.length > MAX_TEXT_CHARS;
  };
};

const resolvePath = (base: string, target: string) => {
  const parts = target.startsWith('/') ? [] : base.split('/').slice(0, -1);
  for (const part of target.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
};

export type Relations = Map<string, { type: string; path: string; isStrict: boolean }>;

export const findPath = (relations: Relations, type: string) =>
  [...relations.values()].find((relation) => relation.type === type)?.path;

/** Throws if it isn't a zip file. At most `maxTotalChars` are unpacked over all its parts. */
export const openOfficeFile = (bytes: Uint8Array<ArrayBuffer>, maxTotalChars = Infinity) => {
  const zip = openZip(bytes);
  let left = maxTotalChars;
  const read: typeof zip.read = async (name, maxChars = MAX_PART_CHARS, onPiece) => {
    const part = await zip.read(
      name,
      Math.min(maxChars, left),
      onPiece &&
        ((piece) => {
          left -= piece.length;
          return onPiece(piece);
        })
    );
    // Something for each part too, since a file can name one part many times.
    left -= (part?.text.length ?? 0) + 500;
    return part;
  };
  /** The parts that the part at `path` refers to, or the file itself without one. */
  const readRelations = async (path: string) => {
    const relations: Relations = new Map();
    const file = path.split('/').pop();
    const xml = await read(resolvePath(path, `_rels/${file}.rels`));
    walkXml(xml?.text ?? '', {
      open: (tag, get) => {
        if (tag !== 'Relationship') return;
        const type = get('Type') ?? '';
        relations.set(get('Id') ?? '', {
          type: type.split('/').pop() ?? '',
          path: resolvePath(path, get('Target') ?? ''),
          isStrict: type.startsWith('http://purl.oclc.org/ooxml/'),
        });
      },
    });
    return relations;
  };
  return { ...zip, read, readRelations };
};
