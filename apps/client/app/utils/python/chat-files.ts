import { MAX_CHAT_CONTENT_CHARS, MAX_CHAT_MESSAGE_CHARS, type ImageAttachment } from 'utils';

import {
  DOCX_MEDIA_TYPE,
  PARQUET_MEDIA_TYPE,
  PDF_MEDIA_TYPE,
  PPTX_MEDIA_TYPE,
  XLSX_MEDIA_TYPE,
} from '@/utils';
import type { SeenDocument } from '@/utils/document-pictures';
import { decodeDataUrl } from '@/utils/data-url';
import { ParquetFileError, readParquetStart } from '@/utils/parquet';
import { hasWords, readDocument } from './document-text';
import {
  ATTACHED_DOCUMENT_NOTE,
  AVAILABLE_PYTHON,
  DOCUMENT_NOTE,
  SCIPY_NOTE,
  SHOW_CHART_NOTE,
  STATSMODELS_NOTE,
} from './libraries';
import { readSpreadsheet } from './spreadsheet';

/** Tables of data: Python gets them whole, and the model reads a preview. */
export const DATA_FILE_TYPES = [
  'text/csv',
  'application/json',
  XLSX_MEDIA_TYPE,
  PARQUET_MEDIA_TYPE,
] as const;
/** By extension too: Windows with Excel lists CSV files under another type. */
export const DATA_FILE_ACCEPT = [...DATA_FILE_TYPES, '.csv', '.json', '.xlsx', '.parquet'];

/** Word and PowerPoint files, whose text every text model can read. */
export const DOCUMENT_TYPES = [DOCX_MEDIA_TYPE, PPTX_MEDIA_TYPE] as const;
export const DOCUMENT_ACCEPT = [...DOCUMENT_TYPES, '.docx', '.pptx'];

export const isSpreadsheet = ({ mediaType }: Pick<ImageAttachment, 'mediaType'>) =>
  mediaType === XLSX_MEDIA_TYPE;

export const isParquet = ({ mediaType }: Pick<ImageAttachment, 'mediaType'>) =>
  mediaType === PARQUET_MEDIA_TYPE;

/** Tables that aren't text themselves. */
const isPackedTable = (file: Pick<ImageAttachment, 'mediaType'>) =>
  isSpreadsheet(file) || isParquet(file);

export const isDataFile = ({ mediaType }: Pick<ImageAttachment, 'mediaType'>) =>
  (DATA_FILE_TYPES as readonly string[]).includes(mediaType);

export const isDocument = ({ mediaType }: Pick<ImageAttachment, 'mediaType'>) =>
  (DOCUMENT_TYPES as readonly string[]).includes(mediaType);

export const isPdf = ({ mediaType }: Pick<ImageAttachment, 'mediaType'>) =>
  mediaType === PDF_MEDIA_TYPE;

/** Files no model is ever sent, only text from them: Office files, and Parquet like them. */
export const isOfficeFile = (file: Pick<ImageAttachment, 'mediaType'>) =>
  isPackedTable(file) || isDocument(file);

/** Files that reach a model as text. A PDF goes as it is, to the models that read those. */
export const isDataOrDocument = (file: Pick<ImageAttachment, 'mediaType'>) =>
  isDataFile(file) || isDocument(file);

/** Files that code can open, for a model that runs Python or a person who presses Run. */
export const isPythonFile = (file: Pick<ImageAttachment, 'mediaType'>) =>
  isDataOrDocument(file) || isPdf(file);

export const isTextFile = ({ mediaType }: Pick<ImageAttachment, 'mediaType'>) =>
  mediaType === 'text/plain' || mediaType === 'text/markdown';

const PREVIEW_CHARS = 4_000;
/** Enough for about 40 pages. Code reads the rest from the text beside the file. */
const DOCUMENT_CHARS = 100_000;
export const MAX_FULL_TEXT_CHARS = 400_000;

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
      if (!isPythonFile(attachment)) continue;
      const { id, dataUrl, size, fileId } = attachment;
      const content = dataUrl || fileId;
      // Models drop a space at either end when they write the name, and then can't open the file.
      const trimmed = safeName(safeName(attachment.name).trim());
      const [, stem, extension] = /^(.+?)(\.[^.]*)?$/s.exec(trimmed)!;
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

/** A file can't end its own block and go on as if it were the app. As long as before, for the limits. */
const toFileBlock = (text: string) => `\n<file>\n${text.replace(/<\/file>/gi, '(/file)')}\n</file>`;

const readDocumentFile = (
  { dataUrl, mediaType }: Pick<ImageAttachment, 'dataUrl' | 'mediaType'>,
  maxChars: number
) =>
  readDocument(
    decodeDataUrl(dataUrl),
    mediaType === DOCX_MEDIA_TYPE ? 'word' : 'powerpoint',
    maxChars
  );

export const hasPicturesInside = (file: Pick<ImageAttachment, 'dataUrl' | 'mediaType'>) =>
  readDocumentFile(file, MAX_FULL_TEXT_CHARS).then(
    ({ pictures }) => pictures > 0,
    () => false
  );

export const canOpenOfficeFile = (file: Pick<ImageAttachment, 'dataUrl' | 'mediaType'>) =>
  (isDocument(file) ? readDocumentFile(file, MAX_FULL_TEXT_CHARS) : readContent(file, 1)).then(
    () => true,
    () => false
  );

/** From the file itself, since not every name says it. */
const getMediaType = (dataUrl: string) => /^data:([^;,]*)/.exec(dataUrl)?.[1] ?? '';

const hasFile =
  (test: (file: Pick<ImageAttachment, 'mediaType'>) => boolean) =>
  (files: readonly Pick<ImageAttachment, 'dataUrl'>[]) =>
    files.some(({ dataUrl }) => test({ mediaType: getMediaType(dataUrl) }));

export const hasDocument = hasFile(isDocument);
export const hasPdf = hasFile(isPdf);
export const hasDataOrDocument = hasFile(isDataOrDocument);

/** A document's text for code to read, with what the libraries don't give, such as clause numbers. */
export const getTextBeside = async ({
  name,
  dataUrl,
}: Pick<ImageAttachment, 'name' | 'dataUrl'>) => {
  const mediaType = getMediaType(dataUrl);
  if (!isDocument({ mediaType })) return undefined;
  const content = await readDocumentFile({ dataUrl, mediaType }, MAX_FULL_TEXT_CHARS).catch(
    () => undefined
  );
  if (!content?.text) return undefined;
  const { text, isWhole } = content;
  return {
    name: `${name}.md`,
    text: isWhole ? text : `${text}\n\n[The rest is only in ${name}.]`,
  };
};

/**
 * Says when a model reads only the start of these documents. Without Python it can't open the rest,
 * and a free one gets what a message has room for.
 */
export const describePartlyRead = async (
  files: readonly ImageAttachment[],
  { isFree }: { isFree: boolean }
) => {
  const sheets = await Promise.all(
    (isFree ? files.filter(isPackedTable) : []).map((file) =>
      describeDataFile(file, undefined, PREVIEW_CHARS)
    )
  );
  const limit = isFree
    ? HOSTED_DOCUMENT_CHARS - sheets.reduce((sum, { length }) => sum + length, 0)
    : MAX_FULL_TEXT_CHARS;
  const read = await Promise.all(
    files.filter(isDocument).map(async (file) => {
      const content = await readDocumentFile(file, MAX_FULL_TEXT_CHARS).catch(() => undefined);
      return { file, text: content?.text ?? '', isWhole: content?.isWhole ?? true };
    })
  );
  const total = read.reduce((sum, { text }) => sum + text.length, 0);
  const isAllCounted = read.every(({ isWhole }) => isWhole);
  // On an own key the limit is for each file.
  const cut = isFree ? (total > limit ? read : []) : read.filter(({ isWhole }) => !isWhole);
  if (!cut.length) return undefined;

  const [{ file, text }] = cut;
  const slides = text.match(/^## Slide \d+/gm)?.length ?? 0;
  const slidesRead = text.slice(0, limit).match(/^## Slide \d+/gm)?.length ?? 0;
  const share = Math.min(99, Math.max(1, Math.round((limit / total) * 100)));
  const who = isFree ? 'Free models read' : 'Models without Python read';
  const what =
    cut.length > 1
      ? `only part of these Word and PowerPoint files${isAllCounted ? `, about ${share}% in all` : ''}`
      : `only the start of ${file.name}${
          !isAllCounted
            ? ''
            : slidesRead < slides
              ? `, about ${slidesRead} of its ${slides} slides`
              : `, about ${share}% of it`
        }`;
  const advice = isFree
    ? `To have ${cut.length > 1 ? 'all of them' : 'all of it'} read, use your own key.`
    : 'To ask about the rest, attach that part as a file of its own.';
  return `${who} ${what}. ${advice}`;
};

/** Says when only the first rows of these reach a model, as it can't open the rest. */
export const describeFirstRows = async (
  files: readonly ImageAttachment[],
  { isFree, count }: { isFree: boolean; count: number }
) => {
  const limit = isFree ? PREVIEW_CHARS : MAX_FULL_TEXT_CHARS;
  const cut: ImageAttachment[] = [];
  for (const file of files.filter(isPackedTable)) {
    const read = isParquet(file) ? readParquetStart(file.dataUrl, limit) : readContent(file, limit);
    // One that can't be read is told of elsewhere.
    if ((await read.catch(() => undefined))?.isWhole === false) cut.push(file);
  }
  if (!cut.length) return undefined;
  const [{ name }, ...others] = cut;
  return `Without Python, ${count > 1 ? 'models read' : 'this model reads'} only the first rows of ${name}${others.length ? ` and ${others.length} more` : ''}.`;
};

/** How much of a document a model with its own key is sent. */
export const getDocumentChars = (runsPython: boolean) =>
  runsPython ? DOCUMENT_CHARS : MAX_FULL_TEXT_CHARS;

/** What stands before a picture of a document, in the words that its text uses. */
export const labelPicture = (
  { number, places }: Pick<SeenDocument['images'][number], 'number' | 'places'>,
  fileName: string
) => {
  const shown = places.slice(0, 3).join(', ');
  const others = places.length > 3 ? ` and in ${places.length - 3} more` : '';
  return `Picture ${number}${shown && `, ${shown}${others}`} of ${fileName}:`;
};

const describePictures = (
  { pictures, sent }: Pick<SeenDocument, 'pictures' | 'sent'>,
  hasText: boolean
) => {
  const count = pictures === 1 ? 'a picture' : `${pictures} pictures`;
  if (!sent) {
    return hasText
      ? `It has ${count} that you can't see, marked as [Picture] with its description if there is one.`
      : `It has no text, only ${count} that you can't see. Tell the user so, rather than that it is empty.`;
  }
  const which =
    sent === pictures
      ? `${pictures === 1 ? 'It is' : 'They are all'} sent after this text`
      : `${sent} of them ${sent === 1 ? 'is' : 'are'} sent after this text, and you can't see those marked "not sent", such as very small ones or some formats. If the user asks about one of those, say that you didn't get it`;
  return `It has ${hasText ? '' : 'no text, only '}${count}. ${which}. Its number, as in [Picture 1], says where each belongs.`;
};

const describeDocument = async (
  file: Pick<ImageAttachment, 'name' | 'dataUrl' | 'size' | 'mediaType'>,
  pythonName: string | undefined,
  limit: number,
  seen?: SeenDocument
) => {
  const document = seen ?? (await readDocumentFile(file, limit));
  const { text, isWhole, pictures, hasChanges, hasHiddenText, authors, isStrict } = document;
  const isWord = file.mediaType === DOCX_MEDIA_TYPE;
  const hasText = hasWords(text);
  const library = isWord ? 'python-docx' : 'python-pptx';
  const names = [...authors]
    .slice(0, 3)
    .map((name) => `"${name.replace(/"/g, "'")}"`)
    .join(', ');
  const notes = [
    `Attached file: ${pythonName ?? file.name} (${file.size.toLocaleString('en')} bytes), a ${isWord ? 'Word' : 'PowerPoint'} file.`,
    pythonName &&
      (isStrict
        ? `Python can open it by this name with zipfile, but not with ${library}, since it was saved in the Strict Open XML format.`
        : `Python can open it by this name with ${library}.`),
    pictures
      ? describePictures({ pictures, sent: seen?.sent ?? 0 }, hasText)
      : !hasText && 'It has no text.',
    hasChanges &&
      `It has tracked changes${names && ` by ${names}`} that nobody has accepted or rejected yet: {++added++} and {--deleted--} text.${pythonName ? ` ${library} leaves both out of the text it reads.` : ''}`,
    hasHiddenText && 'Text that is hidden in the file is left out here.',
    pythonName &&
      hasText &&
      'The Markdown marks, list numbers and notes in brackets are added here, so code will not find them in its text.',
    !isWhole &&
      (pythonName
        ? `Only the start of its text is shown here. Read the rest from ${JSON.stringify(`${pythonName}.md`)} with Python if you need it.`
        : 'Only the start of its text is shown here. If the answer may depend on the rest, tell the user that you got only the start.'),
    hasText && 'Its text, as Markdown:',
  ];
  return `${notes.filter(Boolean).join(' ')}${text && toFileBlock(text)}`;
};

const describeParquet = async (
  { name, size, dataUrl }: Pick<ImageAttachment, 'name' | 'dataUrl' | 'size'>,
  pythonName: string | undefined,
  limit: number
) => {
  const start = `Attached file: ${pythonName ?? name} (${size.toLocaleString('en')} bytes), a Parquet file`;
  const opens = pythonName ? ' Python can open it by this name with pd.read_parquet.' : '';
  try {
    const { text, rows, columnCount } = await readParquetStart(dataUrl, limit);
    const shape = [
      `${rows.toLocaleString('en')} ${rows === 1 ? 'row' : 'rows'}`,
      `${columnCount.toLocaleString('en')} ${columnCount === 1 ? 'column' : 'columns'}`,
    ].join(' and ');
    return `${start} with ${shape}.${opens}${toFileBlock(text)}`;
  } catch (error) {
    if (error instanceof ParquetFileError && !error.isFileAtFault) {
      return `${start}. What it holds can't be shown here.${opens || ' Tell the user so, and never guess what it says.'}`;
    }
    throw error;
  }
};

export const describeDataFile = async (
  file: Pick<ImageAttachment, 'name' | 'dataUrl' | 'size' | 'mediaType'>,
  pythonName?: string,
  maxChars?: number,
  /** A document read for a model that is sent its pictures. */
  seen?: SeenDocument
) => {
  const { name, size } = file;
  const damaged = `Attached file: ${name}. It is damaged and can't be read.`;
  if (isDocument(file)) {
    const limit = maxChars ?? getDocumentChars(Boolean(pythonName));
    return describeDocument(file, pythonName, limit, seen).catch(() => damaged);
  }
  const limit = maxChars ?? (pythonName ? PREVIEW_CHARS : MAX_FULL_TEXT_CHARS);
  if (isParquet(file)) return describeParquet(file, pythonName, limit).catch(() => damaged);
  const content = await readContent(file, limit).catch(() => undefined);
  if (!content) return damaged;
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
  return `${heading}${toFileBlock(text)}`;
};

/** Unlike the other files, a PDF has no text here for a model that can't read it. */
export const describePdf = (
  { name, size }: Pick<ImageAttachment, 'name' | 'size'>,
  pythonName: string | undefined,
  isSent: boolean
) => {
  const heading = `Attached file: ${pythonName ?? name} (${size.toLocaleString('en')} bytes), a PDF.`;
  return pythonName
    ? `${heading} ${isSent ? 'It is attached here, and' : "You can't see its pages now, but"} Python can open it by this name with pypdf.`
    : `${heading} You can't open it in this reply. Tell the user so, and never guess what it says.`;
};

interface HostedMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  imageAttachments?: ImageAttachment[];
}

/** Room for a file's name and what is said about it, beside its content. */
const HEADING_CHARS = 1_200;
const MIN_PREVIEW_CHARS = 200;
/** The least room each Office file needs in a free model's message. */
export const MIN_OFFICE_FILE_CHARS = HEADING_CHARS + MIN_PREVIEW_CHARS;
/** About what a free model reads of a document, beside a short prompt and the note on Run. */
export const HOSTED_DOCUMENT_CHARS = MAX_CHAT_MESSAGE_CHARS - 5_000;

/**
 * Free models can't open these files, so text from each goes in the message and the file itself
 * never leaves the browser. Undefined when a message is too long to leave room for that.
 */
export const sendOfficeFilesAsText = async <T extends HostedMessage>(
  messages: readonly T[]
): Promise<T[] | undefined> => {
  const sent: T[] = [];
  // In a comparison two turns can have files. They share the room, or the first would be left out.
  const turns = messages.filter(({ imageAttachments }) => imageAttachments?.some(isOfficeFile));
  const share =
    turns.length > 1
      ? Math.floor(
          (MAX_CHAT_CONTENT_CHARS -
            messages.reduce((sum, { content }) => sum + content.length, 0)) /
            turns.length
        )
      : Infinity;
  for (const message of messages) {
    const files = message.imageAttachments?.filter(isOfficeFile) ?? [];
    if (!files.length) {
      sent.push(message);
      continue;
    }
    const allRoom = Math.min(
      MAX_CHAT_MESSAGE_CHARS - message.content.length,
      Math.max(share, files.length * MIN_OFFICE_FILE_CHARS)
    );
    const room = Math.floor(allRoom / files.length) - HEADING_CHARS;
    if (room < MIN_PREVIEW_CHARS) return undefined;
    const read = (maxChars: number) => (file: ImageAttachment) =>
      describeDataFile(file, undefined, maxChars);
    const sheets = await Promise.all(
      files.filter(isPackedTable).map(read(Math.min(PREVIEW_CHARS, room)))
    );
    // Documents get what the sheets leave, as their text matters more than later rows, and long
    // ones what the short ones leave.
    let left = allRoom - sheets.reduce((sum, { length }) => sum + length + 2, 0);
    const documents = await Promise.all(
      files.filter(isDocument).map(async (file) => ({ file, text: await read(left)(file) }))
    );
    const bySize = [...documents].sort((a, b) => a.text.length - b.text.length);
    for (const [at, document] of bySize.entries()) {
      const own = Math.floor(left / (bySize.length - at)) - 2;
      if (document.text.length > own) {
        document.text = await read(own - HEADING_CHARS)(document.file);
      }
      left -= document.text.length + 2;
    }
    const texts = [...documents.map(({ text }) => text), ...sheets];
    const others = message.imageAttachments?.filter((file) => !isOfficeFile(file));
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
    `Its current folder has ${files.map(({ name }) => JSON.stringify(name)).join(', ')}. It has ${AVAILABLE_PYTHON}, no other package, no internet and no input(), and print shows results. ${SCIPY_NOTE} ${STATSMODELS_NOTE}`,
    ...renamed.map(
      ({ name, pythonName }) =>
        `The ${JSON.stringify(name)} attached to this message is ${JSON.stringify(pythonName)} there.`
    ),
    `For a chart, do not use matplotlib: ${SHOW_CHART_NOTE}`,
    `To give the user a file, save it in /output. ${DOCUMENT_NOTE}${hasDocument(files) ? ` ${ATTACHED_DOCUMENT_NOTE}` : ''} You will not see the result. Do not mention this note.]`,
  ].join(' ');
};
