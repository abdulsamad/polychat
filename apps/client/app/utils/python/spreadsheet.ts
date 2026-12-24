/*
 * Reads the start of an .xlsx file as text, for models to see. The file is outside input: a small
 * one can unpack to gigabytes, so nothing is ever unpacked past a limit.
 */

const MAX_PART_CHARS = 2_000_000;
const MIN_SHEET_XML_CHARS = 100_000;
/** Over all sheets, since reading them holds up the page. */
const MAX_SHEETS_XML_CHARS = 3_000_000;
/** For the data check, whose worker holds up nothing. */
const MAX_CHECKED_XML_CHARS = 10_000_000;
const MAX_SHARED_CHARS = 10_000_000;
const MAX_TEXT_CHARS = 1_000_000;
const MAX_COLUMNS = 16_384;
const MAX_LISTED_SHEETS = 50;
const MIN_SHEET_CHARS = 300;
/** Small, since Safari hands over all that a piece unpacks to at once. */
const PIECE_BYTES = 4_096;

interface Entry {
  method: number;
  size: number;
  /** As the file claims it. */
  unpackedSize: number;
  offset: number;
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
    });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }

  /** With `onPiece` the text goes there as it arrives, until that returns true, and isn't kept. */
  const read = async (
    name: string,
    maxChars = MAX_PART_CHARS,
    onPiece?: (piece: string) => boolean
  ) => {
    const entry = entries.get(name.toLowerCase());
    if (!entry) return undefined;
    const { method, size, offset } = entry;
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
    const reader = (
      method === 8 ? packed.pipeThrough(new DecompressionStream('deflate-raw')) : packed
    ).getReader();
    const decoder = new TextDecoder();
    let text = '';
    let length = 0;
    while (length <= maxChars) {
      const { done, value } = await reader.read();
      if (done) return { text, isWhole: true };
      const piece = decoder.decode(value, { stream: true });
      length += piece.length;
      if (!onPiece) text += piece;
      else if (onPiece(piece)) break;
    }
    void reader.cancel().catch(() => undefined);
    return { text: text.slice(0, maxChars), isWhole: false };
  };
  return { read, getSize: (name: string) => entries.get(name.toLowerCase())?.unpackedSize ?? 0 };
};

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

const decodeXml = (text: string) =>
  text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w{2,4}));/gi, (whole, hex, decimal, name) => {
    if (name) return entities[name] ?? whole;
    const code = hex ? parseInt(hex, 16) : Number(decimal);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

/** Undoes Excel's own escapes, such as _x000D_ for a carriage return. */
const unescapeText = (text: string) =>
  text.replace(/_x([\dA-F]{4})_/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

interface XmlHandlers {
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
 * move forward, so crafted input can't make it slow.
 */
const walkXml = (xml: string, { open, text, close }: XmlHandlers) => {
  let at = 0;
  while (at < xml.length) {
    const start = xml.indexOf('<', at);
    if (start !== at) text?.(decodeXml(xml.slice(at, start < 0 ? undefined : start)));
    if (start < 0) return;
    const [skip, ending] = xml.startsWith('<![CDATA[', start)
      ? [9, ']]>']
      : xml.startsWith('<!--', start)
        ? [4, '-->']
        : [1, '>'];
    const end = skip === 1 ? findTagEnd(xml, start) : xml.indexOf(ending, start + skip);
    if (end < 0) return;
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
    if ((slash || xml[end - 1] === '/') && close?.(name)) return;
  }
};

const resolvePath = (base: string, target: string) => {
  const parts = target.startsWith('/') ? [] : base.split('/').slice(0, -1);
  for (const part of target.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
};

type NumberKind = 'number' | 'date' | 'elapsed';

const getFormatKind = (id: number, code?: string): NumberKind => {
  if (code === undefined) {
    if (id === 46) return 'elapsed';
    return (id >= 14 && id <= 22) ||
      (id >= 27 && id <= 36) ||
      (id >= 45 && id <= 58 && id !== 48 && id !== 49)
      ? 'date'
      : 'number';
  }
  if (/\[(?:h+|m+|s+)\]/i.test(code)) return 'elapsed';
  const plain = code.replace(/"[^"]*"|\[[^\][]*\]|[\\_*]./g, '');
  return /[ymdhs]/i.test(plain.replace(/general/gi, '')) ? 'date' : 'number';
};

const readStyles = (xml: string) => {
  const custom = new Map<number, NumberKind>();
  const kinds: NumberKind[] = [];
  let isInCells = false;
  walkXml(xml, {
    open: (tag, get) => {
      if (tag === 'numFmt') {
        const id = Number(get('numFmtId'));
        custom.set(id, getFormatKind(id, get('formatCode')?.slice(0, 255) ?? ''));
      } else if (tag === 'cellXfs') isInCells = true;
      else if (tag === 'xf' && isInCells) {
        const id = Number(get('numFmtId') ?? 0);
        kinds.push(custom.get(id) ?? getFormatKind(id));
      }
    },
    close: (tag) => tag === 'cellXfs',
  });
  return kinds;
};

const formatNumber = (raw: string, kind: NumberKind, is1904: boolean) => {
  const value = Number(raw);
  if (!raw.trim() || !Number.isFinite(value)) return raw;
  if (kind === 'elapsed') {
    const seconds = Math.round(value * 86_400);
    const pad = (part: number) => String(Math.trunc(Math.abs(part))).padStart(2, '0');
    return `${seconds < 0 ? '-' : ''}${pad(seconds / 3600)}:${pad((seconds / 60) % 60)}:${pad(seconds % 60)}`;
  }
  if (kind === 'date' && value >= 0 && value < 2_958_466) {
    // Excel's calendar has a 29 February 1900 that never was.
    const epoch = is1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, value < 60 ? 31 : 30);
    const [day, time] = new Date(epoch + Math.round(value * 86_400) * 1000)
      .toISOString()
      .slice(0, 19)
      .split('T');
    if (value < 1 && !is1904) return time;
    return Number.isInteger(value) ? day : `${day} ${time}`;
  }
  // As Excel shows it: 0.1 + 0.2 is stored with its rounding error.
  return String(Number(value.toPrecision(15)));
};

/** A cell's text, or the shared text it points to. */
type Cell = string | { shared: number };

export type SheetCellType = NumberKind | 'text' | 'boolean' | 'error' | 'formula';

const cellTypes: Record<string, SheetCellType> = { b: 'boolean', e: 'error', d: 'date' };

interface SheetRows {
  /** By row number. Empty rows are left out. */
  rows: { number: number; cells: Cell[]; types: SheetCellType[] }[];
  range?: string;
  isWhole: boolean;
}

const getColumn = (reference: string | undefined) => {
  const letters = /^[A-Z]{1,3}/i.exec(reference ?? '')?.[0].toUpperCase();
  if (!letters) return undefined;
  return [...letters].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;
};

const readRows = (
  xml: { text: string; isWhole: boolean },
  kinds: NumberKind[],
  is1904: boolean,
  maxChars: number
): SheetRows => {
  const rows: SheetRows['rows'] = [];
  let range: string | undefined;
  let number = 0;
  let cells: Cell[] = [];
  let types: SheetCellType[] = [];
  let column = -1;
  let type = 'n';
  let kind: NumberKind = 'number';
  let parts = { v: '', f: '', t: '' };
  let hasValue = false;
  let inside: keyof typeof parts | undefined;
  let phonetic = false;
  let chars = 0;
  let isCut = false;

  walkXml(xml.text, {
    open: (tag, get) => {
      if (tag === 'dimension') {
        range = /^[A-Z]{1,3}\d{1,7}:[A-Z]{1,3}\d{1,7}$/.exec(get('ref') ?? '')?.[0];
      } else if (tag === 'row') {
        const given = Number(get('r'));
        number = given > number && given <= 1_048_576 ? given : number + 1;
        cells = [];
        types = [];
        column = -1;
      } else if (tag === 'c') {
        column = getColumn(get('r')) ?? column + 1;
        type = get('t') ?? 'n';
        kind = kinds[Number(get('s') ?? 0)] ?? 'number';
        parts = { v: '', f: '', t: '' };
        hasValue = false;
      } else if (tag === 'rPh') phonetic = true;
      else if (tag === 'v' || tag === 'f' || tag === 't') {
        inside = tag;
        if (tag === 'v') hasValue = true;
      }
    },
    text: (text) => {
      if (inside && !phonetic) parts[inside] += text;
    },
    close: (tag) => {
      if (tag === 'v' || tag === 'f' || tag === 't') inside = undefined;
      else if (tag === 'rPh') phonetic = false;
      else if (tag === 'c' && column < MAX_COLUMNS) {
        const { v, f, t } = parts;
        let cell: Cell;
        if (type === 'inlineStr') cell = unescapeText(t);
        // An empty result is text, as IF(A1,"") gives. Any other formula without one was never
        // worked out: openpyxl, which Python writes workbooks with, saves an empty value too.
        else if (!v) cell = f && !(hasValue && type === 'str') ? `=${f}` : '';
        else if (type === 's') cell = { shared: Number(v) };
        else if (type === 'b') cell = v === '1' ? 'TRUE' : 'FALSE';
        else if (type === 'n') cell = formatNumber(v, kind, is1904);
        else cell = unescapeText(v);
        if (cell !== '') {
          cells[column] = cell;
          types[column] =
            type !== 'inlineStr' && !v
              ? 'formula'
              : type === 'n'
                ? kind
                : (cellTypes[type] ?? 'text');
          chars += typeof cell === 'string' ? cell.length + 1 : 2;
        }
      } else if (tag === 'row') {
        if (cells.length) rows.push({ number, cells, types });
        isCut = chars > maxChars;
        return isCut;
      } else if (tag === 'sheetData') return true;
    },
  });
  return { rows, range, isWhole: xml.isWhole && !isCut };
};

/** Collects the shared texts asked for from pieces of their file, which can be far too big to keep. */
const createStringReader = (needed: ReadonlySet<number>) => {
  let last = -1;
  for (const wanted of needed) last = Math.max(last, wanted);
  const strings = new Map<number, string>();
  let rest = '';
  let index = -1;
  let current = '';
  let isInText = false;
  let phonetic = false;
  return {
    strings,
    /** Returns true once nothing more is needed. */
    add: (piece: string) => {
      rest += piece;
      // Before the last tag or section that may still be cut off, so no text is split.
      const section = rest.lastIndexOf('<![CDATA[');
      const end =
        section >= 0 && rest.indexOf(']]>', section) < 0 ? section : rest.lastIndexOf('<');
      if (end <= 0) return rest.length > MAX_TEXT_CHARS;
      const xml = rest.slice(0, end);
      rest = rest.slice(end);
      walkXml(xml, {
        open: (tag) => {
          if (tag === 'si') {
            index += 1;
            current = '';
          } else if (tag === 'rPh') phonetic = true;
          else if (tag === 't') isInText = !phonetic;
        },
        text: (text) => {
          if (isInText && needed.has(index)) current += text;
        },
        close: (tag) => {
          if (tag === 't') isInText = false;
          else if (tag === 'rPh') phonetic = false;
          else if (tag === 'si') {
            if (needed.has(index)) strings.set(index, unescapeText(current));
            return index >= last;
          }
        },
      });
      // No text is that long, so this isn't one.
      return (index >= last && strings.has(last)) || rest.length > MAX_TEXT_CHARS;
    },
  };
};

const toCsvCell = (text: string) =>
  /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;

const MAX_SHOWN_GAP = 20;

const writeRows = ({ rows }: SheetRows, shared: ReadonlyMap<number, string>, maxChars: number) => {
  let text = '';
  let next = 1;
  let isMissing = false;
  for (const { number, cells } of rows) {
    // Kept, since code has to skip them too.
    const empty = number - next;
    if (empty) text += empty > 5 ? `[${empty} empty rows]\n` : '\n'.repeat(empty);
    next = number + 1;
    let column = 0;
    // Only the filled cells: a row can have one at its far end.
    for (const key of Object.keys(cells)) {
      const at = Number(key);
      const cell = cells[at];
      const gap = at - column;
      text += gap > MAX_SHOWN_GAP ? `[${gap} empty columns],` : ','.repeat(gap);
      column = at + 1;
      const value = typeof cell === 'string' ? cell : shared.get(cell.shared);
      if (value === undefined) isMissing = true;
      // Checked at each cell, since a whole row can repeat one long text.
      const room = maxChars - text.length + 1;
      text += toCsvCell((value ?? '[text not shown]').slice(0, Math.max(0, room)));
      if (text.length > maxChars) return { text: text.slice(0, maxChars), isWhole: false };
      if (column < cells.length) text += ',';
    }
    text += '\n';
    if (text.length > maxChars) return { text: text.slice(0, maxChars), isWhole: false };
  }
  return { text, isWhole: !isMissing };
};

/** Throws if it can't be opened. */
const openWorkbook = async (bytes: Uint8Array<ArrayBuffer>) => {
  const { read, getSize } = openZip(bytes);
  const readRelations = async (path: string) => {
    const relations = new Map<string, { type: string; path: string }>();
    const file = path.split('/').pop();
    const xml = await read(resolvePath(path, `_rels/${file}.rels`));
    walkXml(xml?.text ?? '', {
      open: (tag, get) => {
        if (tag !== 'Relationship') return;
        relations.set(get('Id') ?? '', {
          type: get('Type')?.split('/').pop() ?? '',
          path: resolvePath(path, get('Target') ?? ''),
        });
      },
    });
    return relations;
  };
  const findPath = (relations: Awaited<ReturnType<typeof readRelations>>, type: string) =>
    [...relations.values()].find((relation) => relation.type === type)?.path;

  const workbookPath = findPath(await readRelations(''), 'officeDocument') ?? 'xl/workbook.xml';
  const workbook = await read(workbookPath);
  if (!workbook) throw new Error('No workbook');
  const sheets: { name: string; id: string; isHidden: boolean }[] = [];
  let is1904 = false;
  walkXml(workbook.text, {
    open: (tag, get) => {
      if (tag === 'workbookPr') is1904 = /^(?:1|true)$/.test(get('date1904') ?? '');
      else if (tag === 'sheet') {
        sheets.push({
          name: (get('name') ?? '').slice(0, 100),
          id: get('[\\w.-]+:id') ?? '',
          isHidden: (get('state') ?? 'visible') !== 'visible',
        });
      }
    },
  });
  if (!sheets.length) throw new Error('No sheets');

  const relations = await readRelations(workbookPath);
  const stylesPath = findPath(relations, 'styles');
  const kinds = readStyles((stylesPath && (await read(stylesPath))?.text) || '');

  return {
    sheets,
    read,
    getSize,
    getSheetPath: (id: string) => relations.get(id)?.path,
    readRows: (xml: { text: string; isWhole: boolean }, maxChars: number) =>
      readRows(xml, kinds, is1904, maxChars),
    readShared: async (pages: readonly SheetRows[]) => {
      const needed = new Set<number>();
      for (const { rows } of pages) {
        for (const { cells } of rows) {
          // Not forEach, which walks every empty column of a row whose one cell is far out.
          for (const cell of Object.values(cells)) {
            if (typeof cell !== 'string' && cell.shared >= 0) needed.add(cell.shared);
          }
        }
      }
      const sharedPath = needed.size ? findPath(relations, 'sharedStrings') : undefined;
      const { strings, add } = createStringReader(needed);
      if (sharedPath) await read(sharedPath, MAX_SHARED_CHARS, add);
      return strings;
    },
  };
};

export interface SheetCell {
  text: string;
  type: SheetCellType;
}

/** Enough of a sheet to tell how full it is. */
const PROBE_CHARS = 60_000;

/**
 * One sheet's cells, with what Excel stores each as: the one at `at`, or else the visible sheet with
 * the most filled rows, since the first is often a cover. `share` is how much was read, or 0 when
 * the file doesn't say how much there is.
 */
export const readSheet = async (bytes: Uint8Array<ArrayBuffer>, at?: number, isTouch = false) => {
  const { sheets, read, getSize, getSheetPath, ...workbook } = await openWorkbook(bytes);
  // The bigger limit takes up to 640 MB for a moment, and a phone would close the tab.
  let left = isTouch ? MAX_SHEETS_XML_CHARS : MAX_CHECKED_XML_CHARS;
  const findFullest = async () => {
    const visible = sheets.flatMap(({ isHidden }, place) => (isHidden ? [] : [place]));
    if (visible.length < 2) return visible[0] ?? 0;
    let best = { place: visible[0], filled: 0, all: 0 };
    for (const place of visible.slice(0, MAX_LISTED_SHEETS / 2)) {
      const probed = getSheetPath(sheets[place].id);
      const start = probed ? await read(probed, PROBE_CHARS) : undefined;
      if (!probed || !start) continue;
      left -= start.text.length;
      const { rows: found } = workbook.readRows(start, Number.POSITIVE_INFINITY);
      const scale = start.isWhole ? 1 : Math.max(1, getSize(probed) / start.text.length);
      // Notes fill one cell a row, and a table more.
      const filled = scale * found.filter(({ cells }) => Object.keys(cells).length > 1).length;
      const all = scale * found.length;
      if (filled > best.filled || (filled === best.filled && all > best.all))
        best = { place, filled, all };
    }
    return best.place;
  };
  const index = at ?? (await findFullest());
  const path = sheets[index] && getSheetPath(sheets[index].id);
  const xml = path ? await read(path, left) : undefined;
  if (!path || !xml) throw new Error('No such sheet');
  const sheet = workbook.readRows(xml, Number.POSITIVE_INFINITY);
  const strings = await workbook.readShared([sheet]);

  const rows: { number: number; cells: Map<number, SheetCell> }[] = [];
  let isWhole = sheet.isWhole;
  for (const { number, cells, types } of sheet.rows) {
    const filled = new Map<number, SheetCell>();
    for (const key of Object.keys(cells)) {
      const cell = cells[Number(key)];
      const text = typeof cell === 'string' ? cell : strings.get(cell.shared);
      if (text === undefined) {
        isWhole = false;
        break;
      }
      filled.set(Number(key), { text, type: types[Number(key)] });
    }
    // The rows from here on would have holes that the sheet doesn't.
    if (filled.size < Object.keys(cells).length) break;
    rows.push({ number, cells: filled });
  }
  const lastRow = sheet.rows.at(-1)?.number ?? 0;
  const size = getSize(path);
  const readShare = xml.isWhole ? 1 : size > xml.text.length ? xml.text.length / size : 0;
  return {
    sheets: sheets.map(({ name, isHidden }) => ({ name, isHidden })),
    index,
    rows,
    isWhole,
    share: isWhole ? 1 : (readShare * (rows.at(-1)?.number ?? 0)) / Math.max(1, lastRow),
  };
};

/** The start of each visible sheet as CSV, in at most `maxChars`. Throws if it can't be opened. */
export const readSpreadsheet = async (bytes: Uint8Array<ArrayBuffer>, maxChars: number) => {
  const { sheets, read, getSheetPath, readRows, readShared } = await openWorkbook(bytes);
  const visible = sheets.filter(({ isHidden }) => !isHidden);
  const hidden = sheets.filter(({ isHidden }) => isHidden);

  const listed = visible.slice(
    0,
    Math.min(MAX_LISTED_SHEETS, Math.ceil(maxChars / MIN_SHEET_CHARS))
  );
  const pages: { name: string; sheet: SheetRows }[] = [];
  let xmlLeft = Math.min(MAX_SHEETS_XML_CHARS, maxChars * 20);
  for (const [at, { id, name }] of listed.entries()) {
    const path = getSheetPath(id);
    const room = Math.max(MIN_SHEET_XML_CHARS, Math.floor(xmlLeft / (listed.length - at)));
    const xml = path ? await read(path, room) : undefined;
    if (!xml) continue;
    xmlLeft -= xml.text.length;
    pages.push({ name, sheet: readRows(xml, maxChars) });
  }

  const strings = await readShared(pages.map(({ sheet }) => sheet));

  const notes = [
    { label: 'Sheets not shown', names: visible.slice(listed.length) },
    { label: 'Hidden sheets, not shown', names: hidden },
  ].flatMap(({ label, names }) =>
    names.length
      ? `${label}: ${names.map(({ name }) => JSON.stringify(name)).join(', ')}`.slice(
          0,
          Math.floor(maxChars / 8)
        )
      : []
  );
  let isWhole = pages.length === sheets.length;
  let left = maxChars - notes.join('\n\n').length;
  const texts = pages.map(({ name, sheet }, at) => {
    const share = Math.floor(left / (pages.length - at));
    const heading = `Sheet ${JSON.stringify(name)}${sheet.range ? ` (${sheet.range})` : ''}:\n`;
    const written = writeRows(sheet, strings, Math.max(0, share - heading.length - 20));
    const isAll = sheet.isWhole && written.isWhole;
    if (!isAll) isWhole = false;
    const page = `${heading}${written.text.trimEnd() || (isAll ? '[empty]' : '')}${isAll ? '' : '\n[more rows]'}`;
    left -= page.length;
    return page;
  });
  return { text: [...texts, ...notes].join('\n\n').slice(0, maxChars), isWhole };
};
