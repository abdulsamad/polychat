import { DOCX_MEDIA_TYPE, PPTX_MEDIA_TYPE, XLSX_MEDIA_TYPE } from '@/utils';

const OLD_OFFICE_MARK = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** What each app names its main part in the file's own list of parts. */
const mainParts = [
  { mediaType: PPTX_MEDIA_TYPE, parts: ['PowerPoint Document'] },
  { mediaType: DOCX_MEDIA_TYPE, parts: ['WordDocument'] },
  { mediaType: XLSX_MEDIA_TYPE, parts: ['Workbook', 'Book'] },
];

/** A name as the list holds it: UTF-16, at the start of an entry, with zeros to the end of its 64 bytes. */
const toEntryName = (name: string) =>
  [...name]
    .map((char) => `${char}\0`)
    .join('')
    .padEnd(64, '\0');

/**
 * The new format of the app that made a file in the Office 97-2003 format, whatever its name says.
 * New files with a password are kept in the same container, so the mark alone doesn't tell.
 */
export const findOldOfficeType = async (file: Blob, namedType: string) => {
  const start = new Uint8Array(await file.slice(0, OLD_OFFICE_MARK.length).arrayBuffer());
  if (!OLD_OFFICE_MARK.every((byte, index) => start[index] === byte)) return undefined;
  const content = new TextDecoder('latin1').decode(await file.arrayBuffer());
  const found = mainParts
    .filter(({ parts }) => parts.some((part) => content.includes(toEntryName(part))))
    .map(({ mediaType }) => mediaType);
  // A file can hold one of another app's inside it.
  return found.includes(namedType) ? namedType : found[0];
};
