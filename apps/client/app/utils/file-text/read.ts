/*
 * Reads a file's text for the person to look at (`components/FileViewer`), in a worker. Its imports
 * are relative, as the worker's bundle has no aliases.
 */
import { decodeDataUrl } from '../data-url';
import { hasWords, readDocument, type DocumentPiece } from '../python/document-text';

export interface FileTextRequest {
  kind: 'word' | 'powerpoint' | 'text';
  /** The file, or its data URL when a message holds it. */
  file: Blob | string;
  maxChars: number;
}

export type FilePiece = DocumentPiece | { kind: 'text'; text: string };

export interface FileText {
  /** In parts of about a screen or two, so a long file is drawn bit by bit. */
  parts: FilePiece[][];
  chars: number;
  hasWords: boolean;
  isWhole: boolean;
  pictures: number;
  hasRepeatedPictures: boolean;
  hasChanges: boolean;
  hasHiddenText: boolean;
  /** Who made the tracked changes. */
  authors: string[];
}

export type FileTextProblem = 'missing' | 'not-loaded' | 'damaged' | 'too-slow' | 'unavailable';
export type FileTextResult = FileText | { problem: FileTextProblem };

const PART_CHARS = 3_000;
/** What an empty line or a table's cell takes, beside its text. */
const PIECE_CHARS = 40;

const countSpans = (spans: readonly { text: string }[]) =>
  spans.reduce((sum, { text }) => sum + text.length, 0);

const countChars = (piece: FilePiece): number => {
  if ('spans' in piece) return PIECE_CHARS + countSpans(piece.spans);
  if ('pieces' in piece) return piece.pieces.reduce((sum, inner) => sum + countChars(inner), 0);
  if (piece.kind === 'table' || piece.kind === 'chart') return PART_CHARS;
  return PIECE_CHARS + ('text' in piece ? piece.text.length : 0);
};

const isOnlyPictures = (piece: FilePiece | undefined) =>
  piece?.kind === 'paragraph' &&
  piece.spans.every(({ text, apart }) =>
    apart ? apart.kind === 'picture' && !apart.name : !text.trim()
  );

/** Exported for its tests. A slide always starts a part. */
export const toParts = (pieces: readonly FilePiece[]) => {
  const parts: FilePiece[][] = [];
  let chars = Infinity;
  for (const piece of pieces) {
    const part = parts.at(-1);
    const before = part?.at(-1);
    // A slide can hold dozens of pictures, one below the other.
    if (part && isOnlyPictures(piece) && isOnlyPictures(before)) {
      const spans = [before!, piece].flatMap((one) => ('spans' in one ? one.spans : []));
      part[part.length - 1] = { kind: 'paragraph', spans };
      continue;
    }
    if (chars >= PART_CHARS || piece.kind === 'slide') {
      parts.push([]);
      chars = 0;
    }
    parts.at(-1)!.push(piece);
    chars += countChars(piece);
  }
  return parts;
};

/** Cut at line ends, which stay with the line before them. A line that goes on for pages is cut too. */
const splitText = (text: string) => {
  const pieces: FilePiece[] = [];
  let start = 0;
  while (start < text.length) {
    let end = text.indexOf('\n', start + PART_CHARS) + 1;
    if (!end || end > start + 2 * PART_CHARS) {
      end = Math.min(start + 2 * PART_CHARS, text.length);
      // Not in the middle of an emoji.
      if (/[\ud800-\udbff]/.test(text[end - 1])) end += 1;
    }
    pieces.push({ kind: 'text', text: text.slice(start, end) });
    start = end;
  }
  return pieces;
};

const readPlainText = (bytes: Uint8Array<ArrayBuffer>, maxChars: number): FileText => {
  const whole = new TextDecoder().decode(bytes);
  const text = whole
    .slice(0, maxChars)
    .replace(/[\ud800-\udbff]$/, '')
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '\ufffd');
  return {
    parts: toParts(splitText(text)),
    chars: text.length,
    hasWords: Boolean(text.trim()),
    isWhole: whole.length <= maxChars,
    pictures: 0,
    hasRepeatedPictures: false,
    hasChanges: false,
    hasHiddenText: false,
    authors: [],
  };
};

/** Throws if the file can't be read. */
export const readFileText = async ({
  kind,
  file,
  maxChars,
}: FileTextRequest): Promise<FileText> => {
  const bytes =
    typeof file === 'string' ? decodeDataUrl(file) : new Uint8Array(await file.arrayBuffer());
  if (kind === 'text') return readPlainText(bytes, maxChars);
  const { text, pieces, authors, isWhole, ...facts } = await readDocument(bytes, kind, maxChars);
  return {
    parts: toParts(pieces),
    chars: text.length,
    hasWords: hasWords(text),
    isWhole,
    pictures: facts.pictures,
    hasRepeatedPictures: facts.hasRepeatedPictures,
    hasChanges: facts.hasChanges,
    hasHiddenText: facts.hasHiddenText,
    authors: [...authors],
  };
};
