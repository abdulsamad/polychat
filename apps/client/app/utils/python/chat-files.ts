import type { ImageAttachment } from 'utils';

/** Files Python opens in place of the model: it gets them whole, and the model reads a preview. */
export const DATA_FILE_TYPES = ['text/csv', 'application/json'] as const;

export const isDataFile = ({ mediaType }: Pick<ImageAttachment, 'mediaType'>) =>
  (DATA_FILE_TYPES as readonly string[]).includes(mediaType);

/** What the model sees of a data file: enough for its columns and a few rows. */
const PREVIEW_CHARS = 4_000;
/** The most of a file a model without Python is sent, so one attachment can't cost a fortune. */
const MAX_FULL_TEXT_CHARS = 400_000;

/** A file as the code opens it. Its name is unique in the chat and safe as a file name. */
export interface PythonFile extends Pick<ImageAttachment, 'dataUrl' | 'size'> {
  name: string;
}

export interface PythonFiles {
  files: PythonFile[];
  /** The name the code opens each attachment by, by attachment id. */
  names: ReadonlyMap<string, string>;
}

/** Without folders, or the invisible characters that can make one extension look like another. */
export const safeName = (name: string) => {
  const safe = name
    .replace(/[/\\\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '-')
    .slice(-100);
  return /^\.*$/.test(safe) ? 'file' : safe;
};

/**
 * The chat's data files, oldest first: ones the person attached and ones Python made. A file sent
 * again keeps its name; another by the same name gets a number, so neither hides the other.
 */
export const collectPythonFiles = (
  messages: readonly { imageAttachments?: ImageAttachment[]; fileAttachments?: ImageAttachment[] }[]
): PythonFiles => {
  const byName = new Map<string, PythonFile>();
  const names = new Map<string, string>();
  for (const { imageAttachments = [], fileAttachments = [] } of messages) {
    for (const attachment of [...imageAttachments, ...fileAttachments]) {
      if (!isDataFile(attachment)) continue;
      const { id, dataUrl, size } = attachment;
      const [, stem, extension] = /^(.+?)(\.[^.]*)?$/s.exec(safeName(attachment.name))!;
      let name = `${stem}${extension ?? ''}`;
      for (let at = 2; byName.has(name) && byName.get(name)?.dataUrl !== dataUrl; at += 1) {
        name = `${stem}-${at}${extension ?? ''}`;
      }
      byName.set(name, { name, dataUrl, size });
      names.set(id, name);
    }
  }
  return { files: [...byName.values()], names };
};

const decodeText = (dataUrl: string) => {
  try {
    return new TextDecoder().decode(
      Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (char) => char.charCodeAt(0))
    );
  } catch {
    return undefined;
  }
};

/**
 * A data file as text in the prompt. With Python the model gets its name and how it starts, since
 * code reads the rest; without, all of it.
 */
export const describeDataFile = (
  { name, dataUrl, size }: Pick<ImageAttachment, 'name' | 'dataUrl' | 'size'>,
  pythonName?: string
) => {
  const text = decodeText(dataUrl);
  if (text === undefined) return `Attached file: ${name}. It is damaged and can't be read.`;
  const limit = pythonName ? PREVIEW_CHARS : MAX_FULL_TEXT_CHARS;
  const isWhole = text.length <= limit;
  const heading = [
    `Attached file: ${pythonName ?? name} (${size.toLocaleString('en')} bytes).`,
    pythonName && 'Python can open it by this name.',
    isWhole
      ? 'Its content:'
      : `Only its first ${limit.toLocaleString('en')} characters are shown here:`,
  ]
    .filter(Boolean)
    .join(' ');
  return `${heading}\n<file>\n${text.slice(0, limit)}\n</file>`;
};
