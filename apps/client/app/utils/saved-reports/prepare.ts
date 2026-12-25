import type { ImageAttachment } from 'utils';

import type { IMessage } from '@/store';
import { collectPythonFiles, type PythonFile } from '@/utils/python/chat-files';
import type { FinishedRun } from './choose';
import { MAX_REPORT_NAME } from './limits';

/* This loads with every chat that ran Python, so what saving needs stays in prove.ts. */

/** What Save as report takes from a chat, before anything is kept. */
export interface ReportToSave {
  runs: readonly FinishedRun[];
  /** Every data file the code could open, under the name it would use. */
  files: readonly ImageAttachment[];
  /** Those that an earlier reply's Python made, so each new month needs them made again. */
  madeFiles: readonly string[];
  suggestedName: string;
  isIncognito: boolean;
  /** Unset for an incognito chat, of which nothing is to be found later. */
  chatId?: string;
}

const OPENS_FILES = /\bread_\w+|\bopen\b|\bload\w*\(|ExcelFile/;

const toAttachment = ({ name, dataUrl, size }: PythonFile): ImageAttachment => ({
  id: name,
  name,
  mediaType: /^data:([^;,]*)/.exec(dataUrl)?.[1] ?? '',
  size,
  dataUrl,
});

/**
 * The runs of a reply that may have worked on a data file, or nothing when none did. Which file
 * they opened shows once they run again. With `messageId`, only files from before that reply count.
 */
export const getReportToSave = (
  runs: readonly FinishedRun[],
  messages: readonly IMessage[],
  thread: { id: string; metadata: { name: string; incognito?: boolean } } | null,
  messageId?: string
): ReportToSave | undefined => {
  if (!thread || !runs.some(({ status }) => status === 'done')) return undefined;
  if (!runs.some(({ code }) => OPENS_FILES.test(code))) return undefined;
  const end = messages.findIndex(({ id }) => id === messageId);
  const before = end >= 0 ? messages.slice(0, end) : messages;
  const { files, names } = collectPythonFiles(before);
  if (!files.length) return undefined;
  const uploaded = new Set(
    before.flatMap(({ imageAttachments = [] }) => imageAttachments.map(({ id }) => names.get(id)))
  );
  const isIncognito = Boolean(thread.metadata.incognito);
  const file = files.find(({ name }) => runs.some(({ code }) => code.includes(name))) ?? files[0];
  return {
    runs,
    files: files.map(toAttachment),
    madeFiles: files.flatMap(({ name }) => (uploaded.has(name) ? [] : [name])),
    suggestedName: cutName(
      isIncognito ? `Report on ${file.name}` : thread.metadata.name.replace(/ \(imported\)$/, '')
    ),
    isIncognito,
    ...(!isIncognito && { chatId: thread.id }),
  };
};

/** Short enough for a name, and never in the middle of a word. */
export const cutName = (name: string) => {
  if (name.length <= MAX_REPORT_NAME) return name;
  const cut = name.slice(0, MAX_REPORT_NAME + 1).replace(/\s+\S*$/, '');
  // One long word can only be cut inside.
  return cut.length > MAX_REPORT_NAME
    ? name.slice(0, MAX_REPORT_NAME)
    : cut.replace(/[\s,;:-]+$/, '');
};
