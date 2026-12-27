/*
 * Reads the text of a Word (.docx) or PowerPoint (.pptx) file: as Markdown for models, and as pieces
 * for the person (`components/FileViewer`), so the page never has to guess what in that Markdown the
 * file itself said. The file is outside input: `office-file.ts` never unpacks past a limit, and
 * nothing read here is ever shown as HTML or opened as an address. Both formats name their
 * paragraphs, tables and pictures alike, so one reader (`createBlockReader`) covers the two.
 */
import {
  createNumbering,
  formatCount,
  prefixed,
  toHeading,
  type Numbering,
} from './document-numbering';
import {
  createXmlReader,
  findPath,
  openOfficeFile,
  walkXml,
  type Relations,
  type XmlHandlers,
} from './office-file';
import { formatNumber, getFormatKind } from './spreadsheet';

/** Over all parts: text needs about 20 times its length, and more when it was edited a lot. */
const MAX_XML_CHARS = 30_000_000;
const MAX_SLIDES = 1_000;
const MAX_OBJECTS = 50;
const MAX_CHART_ROWS = 200;
const MAX_CHART_SERIES = 20;
/** Word's own limit is 63. */
const MAX_TABLE_COLUMNS = 100;
/** No real file nests its tags deeper. */
const MAX_DEPTH = 500;
const MAX_ALT_CHARS = 300;
const MAX_MOVED_BLOCKS = 50;
const MAX_HEADER_CHARS = 1_000;

type Get = (name: string) => string | undefined;

interface Block {
  text: string;
  /** The same for the person. */
  piece: DocumentPiece;
  /** On one line, for a table inside the cell of another. */
  inline?: string;
  /** List items stand together, without empty lines between them. */
  isItem?: boolean;
  /** Where the shape it came from is on its slide. */
  place?: Place;
  /** On a slide, whether the text box may make it a list item, and how deep. */
  canBullet?: boolean;
  level?: number;
}

const joinBlocks = (blocks: readonly Block[]) =>
  blocks
    .map(({ text, isItem }, at) =>
      at ? `${isItem && blocks[at - 1].isItem ? '\n' : '\n\n'}${text}` : text
    )
    .join('');

const toLine = (text: string, maxChars: number) =>
  text.replace(/\s+/g, ' ').trim().slice(0, maxChars);

type Mark = '' | 'added' | 'deleted' | 'struck';

export interface DocumentComment {
  text: string;
  author?: string;
  /** The start of the words it is about. */
  about?: string;
}

export interface DocumentSpan {
  text: string;
  mark: Mark;
  /** Instead of the text, while the document is read. */
  markdown?: string;
  /** What it stands for, when it isn't the file's own words. */
  apart?:
    | { kind: 'picture' | 'object'; name: string }
    | { kind: 'footnote'; number: number }
    | { kind: 'comment'; comment: DocumentComment };
}

export interface DocumentCell {
  pieces: DocumentPiece[];
  /** Part of a merged cell that starts there. */
  sameAs?: 'above' | 'left';
}

/** One part of a document, from the same reading as its Markdown. */
export type DocumentPiece =
  | { kind: 'paragraph'; spans: DocumentSpan[] }
  | { kind: 'heading'; level: number; label?: string; spans: DocumentSpan[] }
  | { kind: 'item'; level: number; label: string; spans: DocumentSpan[] }
  /** Its first row names the columns, or is one title over all of them. */
  | { kind: 'table'; rows: DocumentCell[][]; columns: number; hasTitle: boolean }
  | { kind: 'chart'; title: string; rows: string[][]; isCut: boolean }
  | { kind: 'box' | 'speaker-notes'; pieces: DocumentPiece[] }
  | { kind: 'footnote'; number: number; pieces: DocumentPiece[] }
  | { kind: 'comment'; comment: DocumentComment }
  | { kind: 'slide'; number: number; title: string; isHidden: boolean }
  | { kind: 'edge'; edge: string; text: string };

const toParagraph = (text: string, apart?: DocumentSpan['apart']): DocumentPiece => ({
  kind: 'paragraph',
  spans: [{ text, mark: '', apart }],
});
const getPieces = (blocks: readonly Block[]) => blocks.map(({ piece }) => piece);

const marks: Record<Mark, [string, string]> = {
  '': ['', ''],
  added: ['{++', '++}'],
  deleted: ['{--', '--}'],
  struck: ['~~', '~~'],
};

/**
 * A picture in the text until all of it is read, by its place in the list of those found. No text of
 * a file has this character.
 */
const toPictureMark = (at: number) => `Picture\u0001${at}\u0001`;
const PICTURE_MARKS = /Picture\u0001(\d+)\u0001/g;
const withoutMarks = (text: string) => text.replace(PICTURE_MARKS, 'Picture');

/** Neighbours with one mark share its brackets. */
const joinSpans = (spans: readonly DocumentSpan[]) => {
  let joined = '';
  let at = 0;
  while (at < spans.length) {
    const { mark } = spans[at];
    let text = '';
    for (; spans[at]?.mark === mark; at += 1) text += spans[at].markdown ?? spans[at].text;
    joined += text.trim() ? marks[mark][0] + text + marks[mark][1] : text;
  }
  return joined;
};

/** An equation has a place for a power or an index even where it shows none. */
const cleanMath = (text: string) => text.replace(/[\^_]\(\)|\[\]|, (?=; )/g, '');

interface Paragraph {
  parts: DocumentSpan[];
  /** What it holds that stands apart: text boxes, charts and footnotes. */
  after: Block[];
  run?: { isStruck?: boolean; isHidden?: boolean };
  style?: string;
  heading?: number;
  list?: string;
  level?: number;
  /** On a slide. Empty when it has none, and unset when its layout decides. */
  bullet?: '' | '-' | { type: string; start: number };
  hasMath?: boolean;
}

interface Cell extends DocumentCell {
  text: string;
}

interface Table {
  rows: Cell[][];
  /** The blocks of every cell, for a table that only frames its content. */
  blocks: Block[];
  span: number;
  /** The rest of a merged cell, which starts above or beside this one. */
  isBelow: boolean;
  isBeside: boolean;
}

interface Place {
  x: number;
  /** The same for shapes of one height in one row, and in one group, which measures by itself. */
  row: string;
}

interface Shape {
  type?: string;
  place?: Place;
}

/** Text that a font shows as a symbol. */
const symbols: Record<string, string> = {
  F0A8: '\u2610',
  F06F: '\u2610',
  F0FE: '\u2612',
  F0FD: '\u2612',
  F052: '\u2611',
  F0FC: '\u2713',
  F0D8: '>',
  F0E0: '\u2192',
  F0B7: '\u2022',
};

/** Around the parts of an equation, to write it on one line. */
const mathMarks: Record<string, [string, string]> = {
  num: ['(', ')'],
  den: ['/(', ')'],
  sup: ['^(', ')'],
  sub: ['_(', ')'],
  lim: ['_(', ')'],
  rad: ['sqrt(', ')'],
  deg: ['[', ']'],
  fName: ['', ' '],
  mr: ['', '; '],
};

/** A numbered line of a slide, such as "(a)" for alphaLcParenBoth. */
const toAutoLabel = (value: number, type: string) => {
  const format = `${/Uc/.test(type) ? 'upper' : 'lower'}${/^roman/.test(type) ? 'Roman' : 'Letter'}`;
  const count = formatCount(value, /^(?:roman|alpha)/.test(type) ? format : 'decimal');
  if (/ParenBoth$/.test(type)) return `(${count})`;
  return `${count}${/ParenR$/.test(type) ? ')' : '.'}`;
};

const embedded: Record<string, string> = {
  altChunk: '[Embedded document, not shown]',
  OLEObject: '[Embedded file, not shown]',
  oleObj: '[Embedded file, not shown]',
  videoFile: '[Video]',
  audioFile: '[Sound]',
};

/** Fallback repeats its text for older apps, and the others hold phonetic text or old settings. */
const isSkipped = (tag: string) => tag === 'Fallback' || tag === 'rt' || /Change$/.test(tag);
const isOff = (value: string | undefined) => /^(?:0|false|none|off|noStrike)$/.test(value ?? '');

/** What a file has besides plain text, which the model is told about. */
export interface DocumentFacts {
  /** The same one again counts once. */
  pictures: number;
  hasRepeatedPictures: boolean;
  hasChanges: boolean;
  hasHiddenText: boolean;
  /** Who made the tracked changes. */
  authors: Set<string>;
}

/** A picture as it is shown in a document. */
export interface DocumentPicture {
  /** From 1, by where it first appears. The same picture again has the same number. */
  number: number;
  /** The part of the file that holds it, or nothing when it can't be sent. */
  path?: string;
  /** What is cut off each side, from 0 to 1. */
  crop: { left: number; top: number; right: number; bottom: number };
  /** Quarter turns to the right, after it is mirrored. */
  turns: number;
  isMirrored: boolean;
  /** In EMUs, 360,000 to a centimetre. Unknown inside a group, which has a scale of its own. */
  width?: number;
  height?: number;
  places: string[];
}

interface FoundPicture extends Omit<DocumentPicture, 'number' | 'path' | 'places'> {
  /** Where its reference is, and the part that explains it. */
  id?: string;
  part?: string;
  place?: string;
  /** Hidden, or the preview of a file inside the file. */
  isLeftOut: boolean;
}

interface Facts extends Omit<DocumentFacts, 'pictures' | 'hasRepeatedPictures'> {
  found: FoundPicture[];
}

interface Note {
  text: string;
  author?: string;
  pieces?: DocumentPiece[];
}

const MAX_OPEN_COMMENTS = 20;
const MAX_ABOUT_CHARS = 80;

const toComment = ({ text, author }: Note, commented = ''): DocumentComment => {
  const words = toLine(commented, MAX_ABOUT_CHARS + 1);
  const about = words.length > MAX_ABOUT_CHARS ? `${words.slice(0, MAX_ABOUT_CHARS)}...` : words;
  return { text: withoutMarks(text).replace(/\s+/g, ' '), author, about };
};
const describeComment = ({ text, author, about }: DocumentComment) =>
  `[Comment${author ? ` by ${author}` : ''}${about ? ` on "${about}"` : ''}: ${text}]`;

interface BlockReaderOptions {
  facts: Facts;
  maxChars: number;
  /** The part being read, and what to call it when it holds a picture. */
  part?: string;
  place?: string;
  numbering?: Numbering;
  /** Charts and diagrams by the id a part refers to them by. */
  objects?: ReadonlyMap<string, Block>;
  footnotes?: ReadonlyMap<string, Note>;
  comments?: ReadonlyMap<string, Note>;
}

/** How much is cut off a side: as a percentage, in 65536ths (VML), or in the given unit. */
const toShare = (value = '', unit: number) => {
  const share = parseFloat(value) / (/%$/.test(value) ? 100 : /f$/.test(value) ? 65_536 : unit);
  return share > 0 ? Math.min(share, 1) : 0;
};
const isOn = (value: string | undefined) => /^(?:1|true|on)$/.test(value ?? '');

const createBlockReader = ({
  facts,
  maxChars,
  part,
  place: placeName,
  numbering,
  objects,
  footnotes,
  comments,
}: BlockReaderOptions) => {
  const containers: Block[][] = [[]];
  const paragraphs: Paragraph[] = [];
  const tables: Table[] = [];
  const openTags: string[] = [];
  let shape: Shape | undefined;
  let title = '';
  let isHidden = false;
  let sawRoot = '';
  let skipped = 0;
  let isText = false;
  let added = 0;
  let deleted = 0;
  let math = 0;
  /** Those of the equation being read. */
  const brackets: { start: string; end: string }[] = [];
  let alt = '';
  let isAltHidden = false;
  let picture: FoundPicture | undefined;
  let checkBox: boolean | undefined;
  let chars = 0;
  let notes = 0;
  let autoNumbers: number[] = [];
  let group = 0;
  /** The words each comment is about, by its id. */
  const commented = new Map<string, { text: string; isOpen: boolean }>();

  const addToCommented = (text: string) => {
    for (const about of commented.values()) {
      if (about.isOpen && about.text.length <= MAX_ABOUT_CHARS) about.text += text;
    }
  };
  const addBlock = (block: Block) => {
    containers.at(-1)!.push(block);
  };
  /** What stands beside the paragraph it is in, or alone. */
  const addApart = (block: Block) => {
    chars += block.text.length;
    (paragraphs.at(-1)?.after ?? containers.at(-1)!).push(block);
  };
  const add = (text: string, apart?: DocumentSpan['apart'], markdown?: string) => {
    const paragraph = paragraphs.at(-1);
    if (!text) return;
    chars += text.length;
    if (!paragraph) {
      addBlock({ text: markdown ?? text, piece: toParagraph(text, apart) });
      return;
    }
    const mark = deleted ? 'deleted' : added ? 'added' : paragraph.run?.isStruck ? 'struck' : '';
    if (mark === 'deleted' || mark === 'added') facts.hasChanges = true;
    const last = paragraph.parts.at(-1);
    if (last?.mark === mark && !last.apart && !apart) last.text += text;
    else paragraph.parts.push({ text, mark, apart, ...(markdown && { markdown }) });
  };
  const endParagraph = () => {
    const paragraph = paragraphs.pop();
    if (!paragraph) return;
    addToCommented(' ');
    const { parts, after, style: styleId } = paragraph;
    let text = joinSpans(parts).trim();
    let spans = parts;
    if (paragraph.hasMath) {
      text = cleanMath(text);
      spans = parts.map((part) => (part.apart ? part : { ...part, text: cleanMath(part.text) }));
    }
    if (numbering) {
      const style = numbering.getStyle(styleId ?? '');
      const heading = paragraph.heading ?? style.heading;
      const list = paragraph.list ?? style.list;
      // Counted even when it is empty, as Word does.
      const item =
        list && list !== '0'
          ? numbering.count(list, paragraph.level ?? style.level, styleId)
          : undefined;
      if (text) {
        const label = item?.label ? `${item.label} ` : '';
        if (heading) {
          const inline = `${item?.label === '-' ? '' : label}${text}`;
          addBlock({
            text: `${'#'.repeat(Math.min(heading, 6))} ${inline}`,
            inline,
            piece: {
              kind: 'heading',
              level: heading,
              label: item?.label === '-' ? undefined : item?.label,
              spans,
            },
          });
        } else if (item) {
          addBlock({
            text: `${'  '.repeat(item.level)}${label}${text}`,
            isItem: true,
            piece: { kind: 'item', level: item.level, label: item.label, spans },
          });
        } else addBlock({ text, piece: { kind: 'paragraph', spans } });
      }
    } else if (text) {
      const level = Math.min(Math.max(paragraph.level ?? 0, 0), 8);
      const { bullet } = paragraph;
      if (typeof bullet === 'object') {
        autoNumbers.length = level + 1;
        autoNumbers[level] = (autoNumbers[level] ?? bullet.start - 1) + 1;
      }
      const label =
        typeof bullet === 'object' ? toAutoLabel(autoNumbers[level], bullet.type) : bullet;
      if (label) {
        addBlock({
          text: `${'  '.repeat(level)}${label} ${text}`,
          isItem: true,
          piece: { kind: 'item', level, label, spans },
        });
      } else {
        addBlock({
          text,
          level,
          canBullet: bullet === undefined,
          piece: { kind: 'paragraph', spans },
        });
      }
    }
    after.forEach(addBlock);
  };

  const skipColumns = (count: number, { isPart = false, isNamed = false } = {}) => {
    const row = tables.at(-1)?.rows.at(-1);
    for (let left = count; row && left > 0 && row.length < MAX_TABLE_COLUMNS; left -= 1) {
      // Empty cells take room as well.
      chars += 3;
      row.push({
        text: isNamed ? '[as left]' : '',
        pieces: [],
        sameAs: isPart ? 'left' : undefined,
      });
    }
  };

  const endCell = () => {
    const blocks = containers.pop() ?? [];
    const table = tables.at(-1);
    if (!table) return;
    table.blocks.push(...blocks);
    const text = blocks
      .map((block) => block.inline ?? block.text)
      .join('\n')
      .replace(/\n+/g, '<br>');
    // Not repeated, or an amount for three rows would be counted three times.
    const row = table.rows.at(-1);
    chars += 3;
    // Below the headings a blank says enough, but each column needs a name.
    const isHeading = table.rows.length === 1;
    const beside = isHeading ? '[as left]' : '';
    row?.push({
      text: text || (table.isBelow ? '[as above]' : table.isBeside ? beside : ''),
      pieces: getPieces(blocks),
      sameAs: text ? undefined : table.isBeside ? 'left' : table.isBelow ? 'above' : undefined,
    });
    skipColumns(table.span - 1, { isPart: true, isNamed: Boolean(text) && isHeading });
  };

  const endTable = () => {
    const table = tables.pop();
    if (!table) return;
    const rows = table.rows.filter((row) => row.some(({ text }) => text));
    if (!rows.length) return;
    const columns = rows.reduce((most, row) => Math.max(most, row.length), 0);
    if (columns === 1) {
      table.blocks.forEach(addBlock);
      return;
    }
    const [head, ...body] = rows;
    // One cell across the whole table is a title, and names no column.
    const toTexts = (row: readonly Cell[]) => row.map(({ text }) => text);
    const names = toTexts(head);
    const hasTitle = names.filter((cell) => cell && cell !== '[as left]').length === 1;
    const heading = [
      ...(hasTitle ? names.map((cell) => (cell === '[as left]' ? '' : cell)) : names),
      ...Array<string>(columns - head.length).fill(''),
    ];
    addBlock({
      text: [heading, Array<string>(columns).fill('---'), ...body.map(toTexts)]
        .map((row) => `| ${row.map((cell) => cell.replace(/\|/g, '\\|')).join(' | ')} |`)
        .join('\n'),
      inline: `[Table: ${rows.map((row) => toTexts(row).join(' / ')).join('; ')}]`,
      piece: {
        kind: 'table',
        rows: rows.map((row) => row.map(({ pieces, sameAs }) => ({ pieces, sameAs }))),
        columns,
        hasTitle,
      },
    });
  };

  const endBox = () => {
    const blocks = containers.pop() ?? [];
    const text = joinBlocks(blocks);
    if (!text) return;
    // Counted when it was read.
    chars -= text.length;
    addApart({
      text: blocks.length > 1 ? `[Text box:\n\n${text}\n\n]` : `[Text box: ${text}]`,
      piece: { kind: 'box', pieces: getPieces(blocks) },
    });
  };

  const endShape = () => {
    const blocks = containers.pop() ?? [];
    const { type, place } = shape ?? {};
    shape = undefined;
    if (/^(?:dt|ftr|hdr|sldNum|sldImg)$/.test(type ?? '')) return;
    if (/^(?:title|ctrTitle)$/.test(type ?? '') && !title) {
      title = toLine(joinBlocks(blocks), 1_000);
      return;
    }
    // The layout decides what is a list, and it makes one of the main text box.
    const isList = /^(?:body|obj)$/.test(type ?? '') && blocks.length > 1;
    const shown = blocks.map(({ text, level = 0, canBullet, ...block }): Block =>
      isList && canBullet && block.piece.kind === 'paragraph'
        ? {
            place,
            text: `${'  '.repeat(level)}- ${text}`,
            isItem: true,
            piece: { kind: 'item', level, label: '-', spans: block.piece.spans },
          }
        : { ...block, place, text }
    );
    // Shapes come in the order they were drawn. Alike ones in a row, as the steps of a timeline,
    // are read from the left.
    const others = containers.at(-1)!;
    const isFromRight = blocks.some(({ text }) => /[\u0590-\u08ff]/.test(text));
    let at = others.length;
    while (place && !isFromRight && at > others.length - MAX_MOVED_BLOCKS) {
      const before = others[at - 1]?.place;
      if (before?.row !== place.row || before.x <= place.x) break;
      at -= 1;
    }
    others.splice(at, 0, ...shown);
  };

  const openInParagraph = (tag: string, get: Get, paragraph: Paragraph) => {
    const val = () => get(prefixed('val'));
    switch (tag) {
      case 'pStyle':
        paragraph.style = val();
        break;
      case 'outlineLvl':
        paragraph.heading = toHeading(val() ?? '');
        break;
      case 'numId':
        paragraph.list = val();
        break;
      case 'ilvl':
        paragraph.level = Number(val());
        break;
      case 'pPr':
        // Only a slide says it here.
        paragraph.level ??= Number(get('lvl')) || undefined;
        break;
      case 'buNone':
        paragraph.bullet = '';
        break;
      case 'buChar':
      case 'buBlip':
        paragraph.bullet = '-';
        break;
      case 'buAutoNum':
        paragraph.bullet = { type: get('type') ?? '', start: Number(get('startAt')) || 1 };
        break;
      case 'r':
        paragraph.run = {};
        break;
      case 'rPr':
        if (paragraph.run && get('strike')) paragraph.run.isStruck = !isOff(get('strike'));
        break;
      case 'strike':
      case 'dstrike':
        if (paragraph.run && !isOff(val())) paragraph.run.isStruck = true;
        break;
      case 'vanish':
        if (paragraph.run && !isOff(val())) paragraph.run.isHidden = true;
        break;
      case 'tab':
      case 'ptab':
        // Tab stops have the same name.
        if (paragraph.run) add('\t');
        break;
      case 'br':
      case 'cr':
        add('\n');
        break;
      case 'noBreakHyphen':
        add('-');
        break;
      case 'sym':
        add(symbols[get(prefixed('char'))?.toUpperCase() ?? ''] ?? '');
        break;
      case 'checkBox':
        checkBox = false;
        break;
      case 'default':
      case 'checked':
        if (checkBox !== undefined) checkBox = !isOff(val());
        break;
      case 'footnoteReference':
      case 'endnoteReference': {
        const id = get(prefixed('id'));
        const note = footnotes?.get(`${tag.replace('Reference', '')} ${id}`);
        if (!note?.text) break;
        notes += 1;
        add(`[^${notes}]`, { kind: 'footnote', number: notes });
        addApart({
          text: `[^${notes}]: ${note.text}`,
          piece: { kind: 'footnote', number: notes, pieces: note.pieces ?? [] },
        });
        break;
      }
      case 'commentReference': {
        const id = get(prefixed('id')) ?? '';
        const note = comments?.get(id);
        if (note) {
          const comment = toComment(note, commented.get(id)?.text);
          add(` ${describeComment(comment)}`, { kind: 'comment', comment });
        }
        commented.delete(id);
        break;
      }
      default:
    }
  };

  const openMath = (tag: string, get: Get) => {
    const parent = openTags.at(-2);
    const value = get(prefixed('val')) ?? '';
    if (tag === 'd') brackets.push({ start: '(', end: ')' });
    else if (tag === 'begChr' && brackets.length) brackets.at(-1)!.start = value;
    else if (tag === 'endChr' && brackets.length) brackets.at(-1)!.end = value;
    else if (tag === 'e' && parent === 'd' && brackets.length) {
      add(brackets.at(-1)!.start);
      brackets.at(-1)!.start = '|';
    } else if (tag === 'chr') add(value);
    add(mathMarks[tag]?.[0] ?? '');
  };
  const closeMath = (tag: string) => {
    if (tag === 'd') add(brackets.pop()?.end ?? '');
    else if (tag === 'e' && openTags.at(-1) === 'mr') add(', ');
    add(mathMarks[tag]?.[1] ?? '');
  };

  const addPicture = (tag: string, get: Get) => {
    // Some programs put the file's name there.
    const text = /\.(?:png|jpe?g|gif|bmp|tiff?|[ew]mf|svg|webp)$/i.test(alt)
      ? ''
      : toLine(alt, MAX_ALT_CHARS);
    const isVml = tag === 'imagedata';
    const share = (side: string) => (isVml ? toShare(get(`crop${side}`), 1) : 0);
    picture = {
      // One that is only linked has another attribute, and is never followed.
      id: get(isVml ? '[\\w.-]+:(?:id|embed)' : '[\\w.-]+:embed'),
      part,
      place: placeName,
      crop: {
        left: share('left'),
        top: share('top'),
        right: share('right'),
        bottom: share('bottom'),
      },
      turns: 0,
      isMirrored: false,
      isLeftOut:
        (!isVml && isAltHidden) ||
        Boolean(paragraphs.at(-1)?.run?.isHidden) ||
        openTags.includes('object') ||
        openTags.includes('oleObj'),
    };
    const mark = toPictureMark(facts.found.push(picture) - 1);
    const describe = (name: string) => `[${name}${text && `: ${text}`}]`;
    add(describe('Picture'), { kind: 'picture', name: text }, describe(mark));
    alt = '';
  };

  /** What follows a picture says how it is shown. */
  const openInPicture = (tag: string, get: Get, shown: FoundPicture) => {
    if (tag === 'srcRect') {
      const [left, top, right, bottom] = ['l', 't', 'r', 'b'].map((side) =>
        toShare(get(side), 100_000)
      );
      shown.crop = { left, top, right, bottom };
    } else if (tag === 'xfrm' && openTags.includes('pic')) {
      const isUpsideDown = isOn(get('flipV'));
      shown.isMirrored = isOn(get('flipH')) !== isUpsideDown;
      const turns = Math.round((Number(get('rot')) || 0) / 5_400_000) + (isUpsideDown ? 2 : 0);
      shown.turns = ((turns % 4) + 4) % 4;
    } else if (tag === 'ext' && openTags.at(-2) === 'xfrm' && openTags.includes('pic')) {
      if (openTags.some((open) => open === 'grpSp' || open === 'wgp')) return;
      shown.width = Number(get('cx')) || undefined;
      shown.height = Number(get('cy')) || undefined;
    }
  };

  const open: NonNullable<XmlHandlers['open']> = (tag, get) => {
    openTags.push(tag);
    if (openTags.length > MAX_DEPTH) throw new Error('Nested too deep');
    sawRoot ||= tag;
    if (skipped || isSkipped(tag)) {
      skipped += 1;
      return;
    }
    if (tag === 't' || tag === 'delText') isText = true;
    else if (tag === 'p') paragraphs.push({ parts: [], after: [] });
    else if (tag === 'tbl') {
      tables.push({ rows: [], blocks: [], span: 1, isBelow: false, isBeside: false });
    } else if (tag === 'tr') tables.at(-1)?.rows.push([]);
    else if (tag === 'tc') {
      containers.push([]);
      const table = tables.at(-1);
      if (table) {
        table.span = 1;
        table.isBelow = /^(?:1|true)$/.test(get('vMerge') ?? '');
        table.isBeside = /^(?:1|true)$/.test(get('hMerge') ?? '');
      }
    } else if (tag === 'gridSpan') {
      const table = tables.at(-1);
      if (table) table.span = Number(get(prefixed('val'))) || 1;
    } else if (tag === 'vMerge' && tables.length) {
      tables.at(-1)!.isBelow = get(prefixed('val')) !== 'restart';
    } else if (tag === 'gridBefore') {
      skipColumns(Number(get(prefixed('val'))) || 0);
    } else if (tag === 'txbxContent') containers.push([]);
    else if (tag === 'sp') {
      containers.push([]);
      shape = {};
      autoNumbers = [];
    } else if (tag === 'grpSp') group += 1;
    else if (tag === 'off' && shape) {
      shape.place ??= { x: Number(get('x')), row: `${group} ${get('y')}` };
    } else if (tag === 'ext' && shape?.place && get('cy')) {
      shape.place.row += ` ${get('cx')} ${get('cy')}`;
    } else if (tag === 'commentRangeStart') {
      if (commented.size < MAX_OPEN_COMMENTS) {
        commented.set(get(prefixed('id')) ?? '', { text: '', isOpen: true });
      }
    } else if (tag === 'commentRangeEnd') {
      const about = commented.get(get(prefixed('id')) ?? '');
      if (about) about.isOpen = false;
    } else if (tag === 'ph') {
      // Without a type it is the main text box.
      if (shape) shape.type = get('type') ?? 'body';
    } else if (tag === 'sld') isHidden = isOff(get('show'));
    else if (tag === 'ins' || tag === 'moveTo' || tag === 'del' || tag === 'moveFrom') {
      if (tag === 'ins' || tag === 'moveTo') added += 1;
      else deleted += 1;
      const author = toLine(get(prefixed('author')) ?? '', 60);
      if (author && facts.authors.size < 10) facts.authors.add(author);
    } else if (tag === 'oMath') {
      math += 1;
      if (paragraphs.length) paragraphs.at(-1)!.hasMath = true;
    } else if (tag === 'docPr') {
      alt = get('descr') ?? '';
      isAltHidden = isOn(get('hidden'));
    } else if (tag === 'cNvPr') {
      const isInDrawing = openTags.includes('drawing');
      alt = get('descr') || (isInDrawing ? alt : '');
      isAltHidden = isOn(get('hidden')) || (isInDrawing && isAltHidden);
    } else if (tag === 'blip' || tag === 'imagedata') {
      if (openTags.at(-2) !== 'buBlip') addPicture(tag, get);
    } else if (tag === 'chart' || tag === 'relIds') {
      const id = get(tag === 'chart' ? '[\\w.-]+:id' : '[\\w.-]+:dm');
      addApart(objects?.get(id ?? '') ?? toObject(tag === 'chart' ? '[Chart]' : '[Diagram]'));
    } else if (tag === 'textpath') add(get('string') ?? '');
    else if (embedded[tag])
      add(embedded[tag], { kind: 'object', name: embedded[tag].slice(1, -1) });
    else if (math) openMath(tag, get);
    if (picture) openInPicture(tag, get, picture);
    const paragraph = paragraphs.at(-1);
    if (paragraph) openInParagraph(tag, get, paragraph);
  };

  const close = (tag: string) => {
    // A tag that was never opened closes nothing.
    if (openTags.at(-1) !== tag) return false;
    openTags.pop();
    if (skipped) {
      skipped -= 1;
      return false;
    }
    if (tag === 't' || tag === 'delText') isText = false;
    else if (tag === 'p') endParagraph();
    else if (tag === 'r' && paragraphs.length) paragraphs.at(-1)!.run = undefined;
    else if (tag === 'pic' || tag === 'spPr') picture = undefined;
    else if (tag === 'tc') endCell();
    else if (tag === 'tbl') endTable();
    else if (tag === 'txbxContent') endBox();
    else if (tag === 'sp') endShape();
    else if (tag === 'grpSp') group += 1;
    else if (tag === 'ins' || tag === 'moveTo') added -= 1;
    else if (tag === 'del' || tag === 'moveFrom') deleted -= 1;
    else if (tag === 'oMath') math -= 1;
    else if (tag === 'checkBox') {
      add(checkBox ? '\u2612' : '\u2610');
      checkBox = undefined;
    } else if (math) closeMath(tag);
    return chars > maxChars;
  };

  const text = (value: string) => {
    if (!isText || skipped) return;
    if (paragraphs.at(-1)?.run?.isHidden) facts.hasHiddenText = true;
    else {
      // eslint-disable-next-line no-control-regex
      const shown = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
      add(shown);
      addToCommented(shown);
    }
  };

  return {
    open,
    text,
    close,
    /** What was read, also when it stopped in the middle of a table. */
    end: () => {
      while (openTags.length) close(openTags.at(-1)!);
      return { blocks: containers[0], title, isHidden, root: sawRoot };
    },
  };
};

const openParts = async (bytes: Uint8Array<ArrayBuffer>, fallback: string) => {
  const file = openOfficeFile(bytes, MAX_XML_CHARS);
  const known = new Map<string, ReturnType<typeof file.readRelations>>();
  const readRelations = (path: string) => {
    const relations = known.get(path) ?? file.readRelations(path);
    known.set(path, relations);
    return relations;
  };
  const relations = await readRelations('');
  const main = [...relations.values()].find(({ type }) => type === 'officeDocument');
  return {
    mainPath: main?.path ?? fallback,
    isStrict: main?.isStrict ?? false,
    /** Whole: Word lists its numbers and notes last, and old contracts have megabytes before them. */
    read: async (path: string | undefined) => (path ? file.read(path, MAX_XML_CHARS) : undefined),
    /** However long the part is, since only the text of it is kept. */
    readInto: (path: string, reader: XmlHandlers) =>
      file.read(path, MAX_XML_CHARS, createXmlReader(reader)),
    readRelations,
    readBytes: file.readBytes,
    getContentKey: file.getContentKey,
  };
};

type Parts = Awaited<ReturnType<typeof openParts>>;

/** The notes at the end of a Word file, or its comments, each by its id. */
const readNotes = (xml = '', tag: string, options: BlockReaderOptions) => {
  const notes = new Map<string, Note>();
  let reader: ReturnType<typeof createBlockReader> | undefined;
  let id = '';
  let author = '';
  walkXml(xml, {
    open: (name, get) => {
      if (reader) reader.open(name, get);
      else if (name === tag) {
        reader = createBlockReader(options);
        id = get(prefixed('id')) ?? '';
        author = toLine(get(prefixed('author')) ?? '', 60);
      }
    },
    text: (text) => reader?.text(text),
    close: (name) => {
      if (name !== tag || !reader) {
        reader?.close(name);
        return;
      }
      const { blocks } = reader.end();
      const text = joinBlocks(blocks);
      if (text) notes.set(id, { text, author, pieces: getPieces(blocks) });
      reader = undefined;
    },
  });
  return notes;
};

/** What is named in brackets, in place of what can't be shown. */
const toObject = (text: string): Block => ({
  text,
  piece: toParagraph(text, { kind: 'object', name: text.slice(1, -1) }),
});

/** The numbers behind a chart, as the file keeps them for showing it. */
const readChart = (xml: string): Block => {
  let kind = '';
  let title = '';
  let place = '';
  let isText = false;
  let isInSeries = false;
  let isAfterTitle = false;
  let format = '';
  let at = 0;
  let value = '';
  let isCut = false;
  const labels: string[] = [];
  const series: { name: string; values: string[] }[] = [];
  walkXml(xml, {
    open: (tag, get) => {
      if (/^\w+Chart$/.test(tag)) kind ||= tag.replace(/(?:3D)?Chart$/, '').toLowerCase();
      else if (tag === 'plotArea') isAfterTitle = true;
      else if (tag === 'ser') {
        isInSeries = true;
        series.push({ name: '', values: [] });
      } else if (/^(?:tx|cat|val|xVal|yVal|bubbleSize)$/.test(tag) && isInSeries) {
        place = tag;
        format = '';
      } else if (tag === 'pt') at = Number(get('idx'));
      isText = tag === 't' || tag === 'v' || tag === 'formatCode';
      if (isText) value = '';
    },
    text: (part) => {
      if (isText) value += part;
    },
    close: (tag) => {
      if (tag === 't' && !isAfterTitle && !isInSeries) title += value;
      else if (tag === 'formatCode') format = value;
      else if (tag === 'v' && at >= MAX_CHART_ROWS) isCut = true;
      else if (tag === 'v' && at >= 0 && isInSeries) {
        const current = series.at(-1)!;
        const shown =
          place === 'tx' ? value : formatNumber(value, getFormatKind(-1, format), false);
        if (place === 'tx') current.name = shown;
        else if (place === 'cat' || place === 'xVal') labels[at] ??= shown;
        else if (place === 'val' || place === 'yVal') current.values[at] = shown;
        else if (place === 'bubbleSize')
          current.values[at] = `${current.values[at] ?? ''} (size ${shown})`;
      } else if (tag === 'ser') isInSeries = false;
      else if (tag === place) place = '';
      isText = false;
      isCut ||= series.length > MAX_CHART_SERIES;
      return series.length > MAX_CHART_SERIES;
    },
  });
  const shown = series.slice(0, MAX_CHART_SERIES);
  const name = kind ? `${kind[0].toUpperCase()}${kind.slice(1)} chart` : 'Chart';
  const heading = [name, toLine(title, MAX_ALT_CHARS)].filter(Boolean).join(': ');
  const count = Math.max(0, ...shown.map(({ values }) => values.length));
  if (!count) return toObject(`[${heading}]`);
  const rows = [
    ['', ...shown.map(({ name }) => name)],
    ...Array.from({ length: count }, (_, row) => [
      labels[row] ?? String(row + 1),
      ...shown.map(({ values }) => values[row] ?? ''),
    ]),
  ].map((cells) => cells.map((cell) => toLine(cell, MAX_ALT_CHARS)));
  const [names, ...body] = rows.map(
    (cells) => `| ${cells.map((cell) => cell.replace(/\|/g, '\\|')).join(' | ')} |`
  );
  return {
    text: [
      `[${heading}]`,
      names,
      `| ${rows[0].map(() => '---').join(' | ')} |`,
      ...body,
      ...(isCut ? ['[The chart has more numbers than these]'] : []),
    ].join('\n'),
    piece: { kind: 'chart', title: heading, rows, isCut },
  };
};

const readDiagram = (xml: string) => {
  const boxes: string[] = [];
  let isText = false;
  walkXml(xml, {
    open: (tag) => {
      if (tag === 'pt') boxes.push('');
      isText = tag === 't';
    },
    text: (part) => {
      if (isText && boxes.length) boxes[boxes.length - 1] += part;
    },
    close: () => {
      isText = false;
    },
  });
  const shown = boxes.map((box) => toLine(box, MAX_ALT_CHARS)).filter(Boolean);
  return toObject(shown.length ? `[Diagram: ${shown.join('; ')}]` : '[Diagram]');
};

/** The charts and diagrams of a part, read before it since it only points to them. */
const readObjects = async ({ read }: Parts, relations: Relations) => {
  const objects = new Map<string, Block>();
  for (const [id, { type, path }] of relations) {
    if (objects.size >= MAX_OBJECTS) break;
    if (type !== 'chart' && type !== 'diagramData') continue;
    const part = await read(path);
    if (part) objects.set(id, type === 'chart' ? readChart(part.text) : readDiagram(part.text));
  }
  return objects;
};

const readWord = async (parts: Parts, maxChars: number, facts: Facts) => {
  const { mainPath, read } = parts;
  const relations = await parts.readRelations(mainPath);
  const readPart = async (type: string) => (await read(findPath(relations, type)))?.text;
  const [styles, numbering] = [await readPart('styles'), await readPart('numbering')];
  const options = { facts, maxChars };
  const footnotes = new Map<string, Note>();
  for (const kind of ['footnote', 'endnote']) {
    const part = findPath(relations, `${kind}s`);
    const place = `in ${kind === 'footnote' ? 'a footnote' : 'an endnote'}`;
    for (const [id, note] of readNotes((await read(part))?.text, kind, {
      ...options,
      part,
      place,
    })) {
      footnotes.set(`${kind} ${id}`, note);
    }
  }
  const comments = readNotes(await readPart('comments'), 'comment', options);

  const edges = new Map<string, Block>();
  for (const { type, path } of [...relations.values()].slice(0, MAX_SLIDES)) {
    if ((type !== 'header' && type !== 'footer') || edges.size > MAX_OBJECTS) continue;
    const reader = createBlockReader({ ...options, part: path, place: `in the page ${type}` });
    await parts.readInto(path, reader);
    const text = toLine(joinBlocks(reader.end().blocks), MAX_HEADER_CHARS);
    // A page number alone says nothing.
    if (!/\p{L}/u.test(text.replace(/\[Text box|\b(?:page|of)\b/gi, ''))) continue;
    const edge = `Page ${type}`;
    const line = `[${edge}: ${text}]`;
    edges.set(line, {
      text: line,
      isItem: true,
      piece: { kind: 'edge', edge, text: withoutMarks(text) },
    });
  }

  const reader = createBlockReader({
    ...options,
    part: mainPath,
    numbering: createNumbering(styles, numbering),
    objects: await readObjects(parts, relations),
    footnotes,
    comments,
  });
  const main = await parts.readInto(mainPath, reader);
  const { blocks, root } = reader.end();
  if (!main || root !== 'document') throw new Error('Not a Word file');
  const all = [...edges.values(), ...blocks];
  return { text: joinBlocks(all), pieces: getPieces(all), isWhole: main.isWhole };
};

const readSlideComments = (xml: string, authors: ReadonlyMap<string, string>) => {
  const comments: Note[] = [];
  const openComments: typeof comments = [];
  let isText = false;
  walkXml(xml, {
    open: (tag, get) => {
      if (tag === 'cm' || tag === 'reply') {
        const comment = { text: '', author: authors.get(get('authorId') ?? '') };
        comments.push(comment);
        openComments.push(comment);
      }
      isText = tag === 't' || tag === 'text';
    },
    text: (text) => {
      const comment = openComments.at(-1);
      if (isText && comment) comment.text += text;
    },
    close: (tag) => {
      isText = false;
      if (tag === 'cm' || tag === 'reply') openComments.pop();
    },
  });
  return comments.flatMap((comment) => (comment.text ? toComment(comment) : []));
};

const readSlides = async (parts: Parts, maxChars: number, facts: Facts) => {
  const { mainPath, read } = parts;
  const deck = await read(mainPath);
  const ids: string[] = [];
  let root = '';
  walkXml(deck?.text ?? '', {
    open: (tag, get) => {
      root ||= tag;
      // Sections list the slides once more, without this id.
      const id = tag === 'sldId' && get('[\\w.-]+:id');
      if (id) ids.push(id);
    },
  });
  if (root !== 'presentation') throw new Error('Not a PowerPoint file');

  const relations = await parts.readRelations(mainPath);
  const authors = new Map<string, string>();
  for (const type of ['commentAuthors', 'authors']) {
    walkXml((await read(findPath(relations, type)))?.text ?? '', {
      open: (tag, get) => {
        if (/^(?:cmA|a)uthor$/.test(tag)) {
          authors.set(get('id') ?? '', toLine(get('name') ?? '', 60));
        }
      },
    });
  }

  const slides: string[] = [];
  const pieces: DocumentPiece[] = [];
  let isWhole = true;
  let chars = 0;
  for (const [at, id] of ids.entries()) {
    if (at >= MAX_SLIDES || chars > maxChars) {
      isWhole = false;
      break;
    }
    const path = relations.get(id)?.path;
    if (!path) continue;
    const own = await parts.readRelations(path);
    const room = maxChars - chars;
    const slide = `slide ${at + 1}`;
    const readBlocks = async (
      from: string,
      place: string,
      objects?: ReadonlyMap<string, Block>
    ) => {
      const reader = createBlockReader({ facts, maxChars: room, part: from, place, objects });
      const part = await parts.readInto(from, reader);
      if (part && !part.isWhole) isWhole = false;
      return reader.end();
    };
    const { blocks, title, isHidden } = await readBlocks(
      path,
      `on ${slide}`,
      await readObjects(parts, own)
    );
    const notesPath = findPath(own, 'notesSlide');
    const notes = notesPath ? (await readBlocks(notesPath, `in the notes of ${slide}`)).blocks : [];
    const notesText = joinBlocks(notes);
    const comments = readSlideComments(
      (await read(findPath(own, 'comments')))?.text ?? '',
      authors
    );
    const text = [
      `## Slide ${at + 1}${isHidden ? ' (hidden)' : ''}${title ? `: ${title}` : ''}`,
      joinBlocks(blocks),
      notesText && `Speaker notes: ${notesText}`,
      ...comments.map(describeComment),
    ]
      .filter(Boolean)
      .join('\n\n');
    chars += text.length;
    slides.push(text);
    pieces.push(
      { kind: 'slide', number: at + 1, title: withoutMarks(title), isHidden },
      ...getPieces(blocks)
    );
    if (notesText) pieces.push({ kind: 'speaker-notes', pieces: getPieces(notes) });
    for (const comment of comments) pieces.push({ kind: 'comment', comment });
  }
  return { text: slides.join('\n\n'), pieces, isWhole };
};

export interface DocumentText extends DocumentFacts {
  text: string;
  /** All that was read, which can end a little after the text does. */
  pieces: DocumentPiece[];
  isWhole: boolean;
  /** Saved in the rare strict format, which the Python libraries can't open. */
  isStrict: boolean;
}

/** Slides have a heading each, and pictures a mark, also where nothing is written. */
export const hasWords = (text: string) => {
  const withoutHeadings = text.replace(/^## Slide \d+(?: \(hidden\))?$/gm, '');
  // No mark ends after this. Looking for its end from each start would take ages in a crafted text.
  const end = withoutHeadings.lastIndexOf(']') + 1;
  const written =
    withoutHeadings.slice(0, end).replace(/\[(?:\d+ pictures|Picture[^\]]*)\]/g, '') +
    withoutHeadings.slice(end);
  return /[\p{L}\p{N}]/u.test(written);
};

const isCropped = ({ left, top, right, bottom }: DocumentPicture['crop']) =>
  left + top + right + bottom > 0;

/** The pictures in this text, in its order, and the number of each that was found. */
const listPictures = async (parts: Parts, found: readonly FoundPicture[], text: string) => {
  const pictures = new Map<string, DocumentPicture>();
  const numbers = new Map<number, number>();
  for (const [, mark] of text.matchAll(PICTURE_MARKS)) {
    const at = Number(mark);
    const { id, part, place, isLeftOut, ...shown } = found[at];
    const target =
      id && part && !isLeftOut ? (await parts.readRelations(part)).get(id)?.path : undefined;
    const content = target && parts.getContentKey(target);
    const { crop, turns, isMirrored } = shown;
    const key = content
      ? [content, isCropped(crop) && Object.values(crop).join(' '), turns, isMirrored].join()
      : `none ${at}`;
    const known = pictures.get(key);
    const picture = known ?? {
      ...shown,
      number: pictures.size + 1,
      path: content ? target : undefined,
      places: [],
    };
    // As large as it is shown anywhere.
    if (
      known &&
      (shown.width ?? 0) * (shown.height ?? 0) > (known.width ?? 0) * (known.height ?? 0)
    ) {
      Object.assign(known, { width: shown.width, height: shown.height });
    }
    if (place && !picture.places.includes(place)) picture.places.push(place);
    pictures.set(key, picture);
    numbers.set(at, picture.number);
  }
  return { pictures: [...pictures.values()], numbers };
};

export interface OpenDocument {
  document: DocumentText;
  pictures: DocumentPicture[];
  readBytes: Parts['readBytes'];
  /** The text again, with a number for each picture, and which of them are not sent. */
  describe: (sent: ReadonlySet<number>) => Pick<DocumentText, 'text' | 'isWhole'>;
}

/** The start of a document, in at most `maxChars`, and its pictures. Throws if it can't be opened. */
export const openDocument = async (
  bytes: Uint8Array<ArrayBuffer>,
  kind: 'word' | 'powerpoint',
  maxChars: number
): Promise<OpenDocument> => {
  const facts: Facts = {
    found: [],
    hasChanges: false,
    hasHiddenText: false,
    authors: new Set(),
  };
  const isWord = kind === 'word';
  const parts = await openParts(bytes, isWord ? 'word/document.xml' : 'ppt/presentation.xml');
  const read = await (isWord ? readWord : readSlides)(parts, maxChars, facts);
  const { found, ...others } = facts;
  // Those that a forged mark names were never found.
  const marked = read.text.replace(PICTURE_MARKS, (mark, at) => (found[Number(at)] ? mark : ''));
  const { pictures, numbers } = await listPictures(parts, found, marked.slice(0, maxChars));
  const cut = (whole: string) => ({
    // Not in the middle of a character that takes two, such as an emoji. A mark can be cut as well.
    text: whole.slice(0, maxChars).replace(/\u0001\d*|[\ud800-\udbff]$/g, ''),
    isWhole: read.isWhole && whole.length <= maxChars,
  });
  const text = withoutMarks(marked).replace(
    /\[Picture\](?:\s*\[Picture\])+/g,
    (marks) => `[${marks.split('[').length - 1} pictures]`
  );
  if (!text && !read.isWhole) throw new Error('No text within the limits');
  return {
    document: {
      ...others,
      ...read,
      ...cut(text),
      pictures: pictures.length,
      hasRepeatedPictures: numbers.size > pictures.length,
      isStrict: parts.isStrict,
    },
    pictures,
    readBytes: parts.readBytes,
    describe: (sent) =>
      cut(
        marked.replace(PICTURE_MARKS, (_mark, at) => {
          const number = numbers.get(Number(at));
          if (!number) return 'Picture, not sent';
          return `Picture ${number}${sent.has(number) ? '' : ', not sent'}`;
        })
      ),
  };
};

/** The start of a document as Markdown, in at most `maxChars`. Throws if it can't be opened. */
export const readDocument = async (...args: Parameters<typeof openDocument>) =>
  (await openDocument(...args)).document;
