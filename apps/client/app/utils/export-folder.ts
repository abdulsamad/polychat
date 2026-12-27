/*
 * The folder of files beside an exported page or Markdown file, when both are saved as one zip.
 */

export const EXPORT_FOLDER = 'files';

/** What Windows, macOS and Linux all take, in bytes, with room for a number after it. */
const MAX_NAME_BYTES = 200;
/** Windows keeps these for devices, whatever comes after the dot. */
const RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i;
/**
 * Kinds a browser shows or saves without running anything. A page or an SVG opened from the folder
 * could run its script outside the exported page's policy, and a browser may guess that a kind it
 * doesn't know is a page.
 */
const SAFE_TO_OPEN = /\.(?:pdf|docx|xlsx|pptx|csv|txt)$/i;

const splitName = (name: string) => {
  const extension = /\.[^.]{1,16}$/.exec(name)?.[0] ?? '';
  return [name.slice(0, name.length - extension.length), extension] as const;
};

const cutToBytes = (text: string, limit: number) => {
  const encoder = new TextEncoder();
  let size = 0;
  let cut = '';
  // By code point, so no character is cut in half.
  for (const character of text) {
    size += encoder.encode(character).length;
    if (size > limit) break;
    cut += character;
  }
  return cut;
};

/** A name that is only a name: no path, and nothing a system refuses or shows as something else. */
export const cleanFileName = (name: string) => {
  const plain = name
    .normalize('NFC')
    // Marks that turn text around can make "exe.pdf" out of "fdp.exe".
    .replace(/[\p{Cc}\p{Cs}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .replace(RESERVED, '_$&');
  const [stem, extension] = splitName(plain);
  const limit = MAX_NAME_BYTES - new TextEncoder().encode(extension).length;
  return `${cutToBytes(stem, limit).trimEnd()}${extension}` || 'file';
};

/**
 * The name each file gets in the folder. The same file attached twice is there once, and different
 * files of one name get a number.
 */
export const nameFolderFiles = <T extends { name: string; dataUrl: string }>(
  files: readonly T[]
) => {
  const names = new Map<T, string>();
  const taken = new Map<string, T>();
  for (const file of files) {
    const clean = cleanFileName(file.name);
    const [stem, extension] = splitName(clean);
    let name = clean;
    for (let count = 2; ; count += 1) {
      // Windows and macOS don't tell capitals apart.
      const key = name.toLowerCase();
      const other = taken.get(key);
      if (!other) taken.set(key, file);
      if (!other || (other.name === file.name && other.dataUrl === file.dataUrl)) break;
      name = `${stem} (${count})${extension}`;
    }
    names.set(file, name);
  }
  return names;
};

/** The link from the page to a file in the folder, or nothing for one that shouldn't be opened. */
export const getFolderLink = (name: string) =>
  SAFE_TO_OPEN.test(name) ? `${EXPORT_FOLDER}/${encodeURIComponent(name)}` : undefined;

const PICTURE_EXTENSIONS: Record<string, RegExp> = {
  png: /\.png$/i,
  jpg: /\.jpe?g$/i,
  gif: /\.gif$/i,
  webp: /\.webp$/i,
};

/** A picture's name with the extension of what it is, so nothing opens it as something else. */
export const namePicture = (name: string, mediaType: string) => {
  const kind = mediaType.toLowerCase().replace(/^image\//, '');
  const extension = kind === 'jpeg' ? 'jpg' : kind;
  return PICTURE_EXTENSIONS[extension]?.test(name) ? name : `${name}.${extension}`;
};

/** Text as a Markdown link shows it, in one line. */
export const toLinkText = (text: string) =>
  text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[\\[\]]/g, '\\$&');

/** Brackets would end the address of a Markdown link early. */
const toMarkdownAddress = (address: string) => address.replace(/\(/g, '%28').replace(/\)/g, '%29');

/** What a Markdown file says where a file of the folder was. */
export const linkInMarkdown = ({
  label,
  folderName,
  isPicture,
}: {
  label: string;
  folderName: string;
  isPicture: boolean;
}) => {
  if (isPicture) {
    const address = `${EXPORT_FOLDER}/${encodeURIComponent(folderName)}`;
    return `![${toLinkText(label)}](${toMarkdownAddress(address)})`;
  }
  const link = getFolderLink(folderName);
  return link
    ? `[${toLinkText(label)}](${toMarkdownAddress(link)})`
    : `[Attachment: ${label}, in the ${EXPORT_FOLDER} folder${folderName === label ? '' : ` as ${folderName}`}]`;
};
