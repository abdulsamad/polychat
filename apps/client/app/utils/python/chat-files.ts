import { MAX_CHAT_CONTENT_CHARS, MAX_CHAT_MESSAGE_CHARS, type ImageAttachment } from 'utils';

import { XLSX_MEDIA_TYPE } from '@/utils';
import { decodeDataUrl } from '@/utils/data-url';
import { AVAILABLE_PYTHON, DOCUMENT_NOTE, SCIPY_NOTE, SHOW_CHART_NOTE } from './libraries';
import { readSpreadsheet } from './spreadsheet';

/** Files Python opens in place of the model: it gets them whole, and the model reads a preview. */
export const DATA_FILE_TYPES = ['text/csv', 'application/json', XLSX_MEDIA_TYPE] as const;
/** By extension too: Windows with Excel lists CSV files under another type. */
export const DATA_FILE_ACCEPT = [...DATA_FILE_TYPES, '.csv', '.json', '.xlsx'];

export const isSpreadsheet = ({ mediaType }: Pick<ImageAttachment, 'mediaType'>) =>
  mediaType === XLSX_MEDIA_TYPE;

export const isDataFile = ({ mediaType }: Pick<ImageAttachment, 'mediaType'>) =>
  (DATA_FILE_TYPES as readonly string[]).includes(mediaType);

export const isTextFile = ({ mediaType }: Pick<ImageAttachment, 'mediaType'>) =>
  mediaType === 'text/plain' || mediaType === 'text/markdown';

const PREVIEW_CHARS = 4_000;
const MAX_FULL_TEXT_CHARS = 400_000;

export interface PythonFile extends Pick<ImageAttachment, 'dataUrl' | 'size'> {
  name: string;
}

export interface PythonFiles {
  files: PythonFile[];
  names: ReadonlyMap<string, string>;
}

export interface ChatFiles extends PythonFiles {
  /** Files this browser no longer has, by the names Python knew them by. */
  missing: string[];
}

/** Without folders, or the invisible characters that can make one extension look like another. */
export const safeName = (name: string) => {
  const safe = name
    .replace(/[/\\\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '-')
    .slice(-100);
  return /^\.*$/.test(safe) ? 'file' : safe;
};

/** Load the messages' files first (`withFiles`). */
export const collectPythonFiles = (
  messages: readonly { imageAttachments?: ImageAttachment[]; fileAttachments?: ImageAttachment[] }[]
): ChatFiles => {
  const byName = new Map<string, PythonFile & { content?: string }>();
  const names = new Map<string, string>();
  for (const { imageAttachments = [], fileAttachments = [] } of messages) {
    for (const attachment of [...imageAttachments, ...fileAttachments]) {
      if (!isDataFile(attachment)) continue;
      const { id, dataUrl, size, fileId } = attachment;
      const content = dataUrl || fileId;
      const [, stem, extension] = /^(.+?)(\.[^.]*)?$/s.exec(safeName(attachment.name))!;
      let name = `${stem}${extension ?? ''}`;
      for (let at = 2; byName.has(name) && byName.get(name)?.content !== content; at += 1) {
        name = `${stem}-${at}${extension ?? ''}`;
      }
      byName.set(name, { name, dataUrl, size, content });
      if (dataUrl) names.set(id, name);
    }
  }
  // One gone from this browser keeps its name, so the others keep theirs, but can't be opened.
  const files: PythonFile[] = [];
  const missing: string[] = [];
  for (const { name, dataUrl, size } of byName.values()) {
    if (dataUrl) files.push({ name, dataUrl, size });
    else missing.push(name);
  }
  return { files, names, missing };
};

/** Bytes that hold more than `chars` characters: three each at most, a BOM and one cut in half. */
const getBytesToRead = (chars: number) => chars * 3 + 8;

const readContent = async (
  { dataUrl, mediaType }: Pick<ImageAttachment, 'dataUrl' | 'mediaType'>,
  maxChars: number
) => {
  if (isSpreadsheet({ mediaType })) return readSpreadsheet(decodeDataUrl(dataUrl), maxChars);
  const maxBytes = getBytesToRead(maxChars);
  const bytes = decodeDataUrl(dataUrl, maxBytes);
  // `stream` leaves out a character the cut went through.
  const text = new TextDecoder().decode(bytes, { stream: bytes.length >= maxBytes });
  if (text.length <= maxChars) return { text, isWhole: true };
  // Nor half of a character that takes two, such as an emoji.
  return { text: text.slice(0, maxChars).replace(/[\ud800-\udbff]$/, ''), isWhole: false };
};

export const canOpenSpreadsheet = (file: Pick<ImageAttachment, 'dataUrl' | 'mediaType'>) =>
  readContent(file, 1).then(
    () => true,
    () => false
  );

export const describeDataFile = async (
  file: Pick<ImageAttachment, 'name' | 'dataUrl' | 'size' | 'mediaType'>,
  pythonName?: string,
  limit = pythonName ? PREVIEW_CHARS : MAX_FULL_TEXT_CHARS
) => {
  const { name, size } = file;
  const content = await readContent(file, limit).catch(() => undefined);
  if (!content) return `Attached file: ${name}. It is damaged and can't be read.`;
  const { text, isWhole } = content;
  const heading = [
    `Attached file: ${pythonName ?? name} (${size.toLocaleString('en')} bytes).`,
    pythonName && 'Python can open it by this name.',
    isSpreadsheet(file)
      ? `${isWhole ? 'Its sheets' : 'Only the start of its sheets is shown here'}, as CSV:`
      : isWhole
        ? 'Its content:'
        : `Only its first ${limit.toLocaleString('en')} characters are shown here:`,
  ]
    .filter(Boolean)
    .join(' ');
  return `${heading}\n<file>\n${text}\n</file>`;
};

interface HostedMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  imageAttachments?: ImageAttachment[];
}

/** Room for a file's name and what is said about it, beside its content. */
const HEADING_CHARS = 500;
const MIN_PREVIEW_CHARS = 200;
/** The least room each spreadsheet needs in a free model's message. */
export const MIN_SPREADSHEET_CHARS = HEADING_CHARS + MIN_PREVIEW_CHARS;

/**
 * Free models can't open a spreadsheet, so the start of each goes as text and the file itself never
 * leaves the browser. Undefined when a message is too long to leave room for that.
 */
export const sendSpreadsheetsAsText = async <T extends HostedMessage>(
  messages: readonly T[]
): Promise<T[] | undefined> => {
  const sent: T[] = [];
  for (const message of messages) {
    const sheets = message.imageAttachments?.filter(isSpreadsheet) ?? [];
    if (!sheets.length) {
      sent.push(message);
      continue;
    }
    const room =
      Math.floor((MAX_CHAT_MESSAGE_CHARS - message.content.length) / sheets.length) - HEADING_CHARS;
    if (room < MIN_PREVIEW_CHARS) return undefined;
    const texts = await Promise.all(
      sheets.map((file) => describeDataFile(file, undefined, Math.min(PREVIEW_CHARS, room)))
    );
    const others = message.imageAttachments?.filter((file) => !isSpreadsheet(file));
    sent.push({
      ...message,
      content: [...texts, message.content].filter(Boolean).join('\n\n'),
      imageAttachments: others?.length ? others : undefined,
    });
  }
  // The earlier messages were chosen to fit without this text.
  let total = sent.reduce((sum, { content }) => sum + content.length, 0);
  while (sent.length > 1 && (total > MAX_CHAT_CONTENT_CHARS || sent[0].role === 'assistant')) {
    total -= sent.shift()!.content.length;
  }
  return sent;
};

/** For a model that can't run Python itself, so the code it writes works when the user presses Run. */
export const getRunnablePythonNote = (
  { files, names }: PythonFiles,
  attachments: readonly Pick<ImageAttachment, 'id' | 'name'>[] = []
) => {
  const renamed = attachments.flatMap(({ id, name }) => {
    const pythonName = names.get(id);
    return pythonName && pythonName !== name ? [{ name, pythonName }] : [];
  });
  return [
    '[Note from the app: the user can press Run on a Python code block in your reply, which runs it in their browser. If the answer needs exact numbers from the attached data, a chart or a new file, write one complete Python block for it instead of estimating.',
    `Its current folder has ${files.map(({ name }) => JSON.stringify(name)).join(', ')}. It has ${AVAILABLE_PYTHON}, no other package, no internet and no input(), and print shows results. ${SCIPY_NOTE}`,
    ...renamed.map(
      ({ name, pythonName }) =>
        `The ${JSON.stringify(name)} attached to this message is ${JSON.stringify(pythonName)} there.`
    ),
    `For a chart, do not use matplotlib: ${SHOW_CHART_NOTE}`,
    `To give the user a file, save it in /output. ${DOCUMENT_NOTE} You will not see the result. Do not mention this note.]`,
  ].join(' ');
};
