import type { ImageAttachment } from 'utils';

import type { IMessage } from '@/store';
import { collectPythonFiles, isDataFile, type PythonFile } from '@/utils/python/chat-files';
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
  /** Files its code names that this browser no longer has, so it can't be saved. */
  missingFiles: readonly string[];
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

/** The messages whose files a reply's code could open: those before it, or all without its id. */
const getMessagesBefore = (messages: readonly IMessage[], messageId?: string) => {
  const end = messages.findIndex(({ id }) => id === messageId);
  return end >= 0 ? messages.slice(0, end) : messages;
};

/**
 * Whether a reply may have worked on a data file, for offering to save it. It reads no file, so one
 * that is missing shows only in `getReportToSave`.
 */
export const canBecomeReport = (
  runs: readonly FinishedRun[],
  messages: readonly IMessage[],
  messageId?: string
) =>
  runs.some(({ status }) => status === 'done') &&
  runs.some(({ code }) => OPENS_FILES.test(code)) &&
  getMessagesBefore(messages, messageId).some(({ imageAttachments = [], fileAttachments = [] }) =>
    [...imageAttachments, ...fileAttachments].some(isDataFile)
  );

/**
 * The runs of a reply that may have worked on a data file, or nothing when none did. Which file
 * they opened shows once they run again. With `messageId`, only files from before that reply count.
 * Load the messages' files first (`withFiles`).
 */
export const getReportToSave = (
  runs: readonly FinishedRun[],
  messages: readonly IMessage[],
  thread: { id: string; metadata: { name: string; incognito?: boolean } } | null,
  messageId?: string
): ReportToSave | undefined => {
  if (!thread || !canBecomeReport(runs, messages, messageId)) return undefined;
  const before = getMessagesBefore(messages, messageId);
  const collected = collectPythonFiles(before);
  const { names, missing } = collected;
  // A report runs on tables, so a Word or PowerPoint file in the chat is none of its files.
  const files = collected.files.filter((file) => isDataFile(toAttachment(file)));
  const isNamed = (name: string) => runs.some(({ code }) => code.includes(name));
  // Without any file left, code that names none can't run either.
  const missingFiles = files.length ? missing.filter(isNamed) : missing;
  const uploaded = new Set(
    before.flatMap(({ imageAttachments = [] }) => imageAttachments.map(({ id }) => names.get(id)))
  );
  const isIncognito = Boolean(thread.metadata.incognito);
  const fileName = (files.find(({ name }) => isNamed(name)) ?? files[0])?.name ?? missing[0];
  return {
    runs,
    files: files.map(toAttachment),
    madeFiles: files.flatMap(({ name }) => (uploaded.has(name) ? [] : [name])),
    suggestedName: cutName(
      isIncognito ? `Report on ${fileName}` : thread.metadata.name.replace(/ \(imported\)$/, '')
    ),
    isIncognito,
    missingFiles,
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
