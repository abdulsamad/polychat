import type { ImageAttachment } from 'utils';

/** Files Python opens in place of the model: it gets them whole, and the model reads a preview. */
export const DATA_FILE_TYPES = ['text/csv', 'application/json'] as const;

export const isDataFile = ({ mediaType }: Pick<ImageAttachment, 'mediaType'>) =>
  (DATA_FILE_TYPES as readonly string[]).includes(mediaType);

const PREVIEW_CHARS = 4_000;
const MAX_FULL_TEXT_CHARS = 400_000;

export interface PythonFile extends Pick<ImageAttachment, 'dataUrl' | 'size'> {
  name: string;
}

export interface PythonFiles {
  files: PythonFile[];
  names: ReadonlyMap<string, string>;
}

/** Without folders, or the invisible characters that can make one extension look like another. */
export const safeName = (name: string) => {
  const safe = name
    .replace(/[/\\\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '-')
    .slice(-100);
  return /^\.*$/.test(safe) ? 'file' : safe;
};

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
