import { format } from 'date-fns';
import { supportedModels, type PythonRun } from 'utils';

import type { IMessage, IThreads } from '@/store';
import { downloadBlob } from '@/utils';
import { isSameContent } from '@/utils/backup/section';
import { DemoFileError, isHostedClip } from '@/utils/demo-files';
import { toLinkText } from '@/utils/export-folder';
import { getChartName, getChartTable } from '@/utils/python/chart-format';
import { getReplyAnswer } from './reply-steps';
import { getMissingFiles, withFiles } from '@/utils/stored-files';
import {
  getCopiedChars,
  MAX_COPIED_CHARS,
  MAX_IMPORT_FORKS,
  MAX_IMPORT_MB,
} from '@/utils/thread-import';

// Hosted models have a display name in the catalog. Models from the person's own keys keep their
// id, as the chat shows it: looking their names up would ask every provider for its model list.
const modelNames = new Map<string, string>(supportedModels.map(({ name, text }) => [name, text]));

/** A picture from an image search, as a link to its page: a Markdown viewer would load the picture. */
const foundImageLink = ({ title, pageUrl }: NonNullable<IMessage['foundImages']>[number]) => {
  const label = title && toLinkText(title);
  const address = pageUrl.replace(/[()<>\s]/g, (character) =>
    character === '(' ? '%28' : character === ')' ? '%29' : encodeURIComponent(character)
  );
  return `- [${label ? `Image: ${label}` : 'Image'}](${address})`;
};

const fenced = (text: string, language = '') => {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(([ticks]) => ticks.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${language}\n${text.trimEnd()}\n${fence}`;
};

const tableRow = (cells: readonly unknown[]) =>
  `| ${cells.map((cell) => `${cell ?? ''}`.replace(/\s+/g, ' ').replace(/[\\|]/g, '\\$&')).join(' | ')} |`;

const formatPythonRun = ({ title, code, output, note, error, charts = [] }: PythonRun) =>
  [
    title && `Python: ${title.replace(/[\\*_`[\]<>#]/g, '\\$&')}`,
    fenced(code, 'python'),
    output?.trim() && `Output:\n\n${fenced(output)}`,
    note,
    error && `Error:\n\n${fenced(error)}`,
    ...charts.map((chart) => {
      const { rawHead, rows, notes } = getChartTable(chart);
      return [
        `Chart: ${chart.title || getChartName(chart)}\n`,
        tableRow(rawHead),
        tableRow(rawHead.map(() => '---')),
        ...rows.map(tableRow),
        ...(notes.length ? [`\n${notes.join(', ')}`] : []),
      ].join('\n');
    }),
  ]
    .filter(Boolean)
    .join('\n\n');

/** One that failed or was never sent was never part of the exchange. */
const isShared = ({ metadata: { requestState } }: IMessage) =>
  requestState !== 'failed' && requestState !== 'unsent';

/**
 * A chat as Markdown text, for the share sheet, the clipboard or an export. Media is named, never
 * embedded, or linked with what `links` has for its attachment or `image_url`.
 */
export const formatThreadForSharing = (
  name: string,
  messages: readonly IMessage[],
  links?: ReadonlyMap<object, string>
) => {
  const turns = messages.filter(isShared).flatMap((message) => {
    const body =
      message.type === 'image_url'
        ? (links?.get(message.image_url) ??
          `[Image${message.image_url.alt ? `: ${message.image_url.alt}` : ''}]`)
        : message.type === 'video_url'
          ? '[Video]'
          : [
              ...(message.pythonRuns ?? []).map(formatPythonRun),
              getReplyAnswer(message).text.trim(),
              ...[...(message.imageAttachments || []), ...(message.fileAttachments || [])].map(
                (file) => links?.get(file) ?? `[Attachment: ${file.name}]`
              ),
              (message.foundImages || []).map(foundImageLink).join('\n'),
            ]
              .filter(Boolean)
              .join('\n\n');
    if (!body) return [];
    const author =
      message.role === 'user'
        ? 'You'
        : modelNames.get(message.metadata.model) || message.metadata.model;
    return [`**${author}**\n\n${body}`];
  });

  return [`# ${name}`, ...turns].join('\n\n');
};

/** A file name from the chat's name, keeping letters and digits in any script. */
export const getExportFileName = (name: string, extension: string) => {
  const slug = Array.from(name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-'))
    // By code point, so a character outside the basic plane is never cut in half.
    .slice(0, 60)
    .join('')
    .replace(/^-+|-+$/g, '');
  return `${slug || 'chat'}-${format(new Date(), 'yyyy-MM-dd')}.${extension}`;
};

export const toMarkdownBlob = (text: string) =>
  new Blob([text], { type: 'text/markdown;charset=utf-8' });

export const exportThreadMarkdown = (name: string, messages: readonly IMessage[]) =>
  downloadBlob(
    toMarkdownBlob(formatThreadForSharing(name, messages)),
    getExportFileName(name, 'md')
  );

/** Whether the chat has pictures or files that could be saved beside its Markdown. */
export const hasMediaToSave = (messages: readonly IMessage[]) =>
  messages.some(
    (message) =>
      isShared(message) &&
      (message.type === 'image_url' ||
        Boolean(message.imageAttachments?.length || message.fileAttachments?.length))
  );

/** What a reply found in its project by title only: the rest is the person's own, or means nothing elsewhere. */
const withSourceTitles = <T extends IMessage>(message: T): T => {
  const { projectSearch } = message;
  if (!projectSearch?.sources) return message;
  const sources = projectSearch.sources.map(({ mark, title, page }) => ({
    mark,
    title,
    ...(page && { page }),
  }));
  return { ...message, projectSearch: { ...projectSearch, sources } };
};

/** An example's clip is on this site for good. One without a status is from before they had one. */
const hasExpiringVideo = (message: IMessage) =>
  message.type === 'video_url' &&
  (message.video_url.status ?? 'ready') === 'ready' &&
  !isHostedClip(message.video_url.url);

export interface ExportedChat {
  thread: IThreads[number];
  messages: readonly IMessage[];
}

export interface ThreadJson {
  file: Blob;
  /** Files this browser no longer has. */
  missingFiles: number;
  /** Finished videos with a link that can expire. */
  videos: number;
  /** Why the file can't be imported again. */
  importProblem?: 'empty' | 'forks' | 'size' | 'copies';
}

/** A chat's record, without which project it is in. */
const toJsonRecord = (thread: ExportedChat['thread']) => {
  const { projectId: _project, ...metadata } = thread.metadata;
  const { searchAllowedIn: _allowedIn, ...modelConfig } = thread.settings.modelConfig;
  return { ...thread, metadata, settings: { ...thread.settings, modelConfig } };
};

/**
 * Everything stored for the chat but which project it is in: its record (settings and metadata) and its
 * messages, with their files in them, and the same for the forks given. A message a fork copied is
 * only its id when the file has it already, or each fork would hold every shared file again. Videos
 * stay out: only their links are in it.
 */
export const makeThreadJson = async (
  chat: ExportedChat,
  forks: readonly ExportedChat[] = [],
  signal?: AbortSignal
): Promise<ThreadJson> => {
  // The first message written under each id, which is the one an id stands for.
  const written = new Map<string, { stored: IMessage; whole: IMessage; chars?: number }>();
  const wholeMessages: IMessage[] = [];
  let copied = 0;
  const nameCopy = (original: { whole: IMessage; chars?: number }) => {
    original.chars ??= getCopiedChars(original.whole);
    copied += original.chars;
    return original.whole.id;
  };

  const toJsonChat = async ({ thread, messages }: ExportedChat, isFork: boolean) => {
    const listed: (IMessage | string)[] = [];
    for (const message of messages) {
      signal?.throwIfAborted();
      const earlier = written.get(message.id);
      if (isFork && earlier && isSameContent(earlier.stored, message)) {
        listed.push(nameCopy(earlier));
        continue;
      }
      const [whole] = (await withFiles([message])).map(withSourceTitles);
      // One copy can have a file in it that the other only points to.
      if (isFork && earlier && isSameContent(earlier.whole, whole)) {
        listed.push(nameCopy(earlier));
        continue;
      }
      if (!earlier) written.set(message.id, { stored: message, whole });
      wholeMessages.push(whole);
      listed.push(whole);
    }
    return { thread: toJsonRecord(thread), messages: listed };
  };

  const main = await toJsonChat(chat, false);
  const others: Awaited<ReturnType<typeof toJsonChat>>[] = [];
  for (const fork of forks) others.push(await toJsonChat(fork, true));
  signal?.throwIfAborted();
  const file = new Blob(
    [JSON.stringify({ ...main, ...(others.length && { forks: others }) }, null, 2)],
    { type: 'application/json;charset=utf-8' }
  );
  const importProblem = !chat.messages.length
    ? 'empty'
    : forks.length > MAX_IMPORT_FORKS
      ? 'forks'
      : file.size > MAX_IMPORT_MB * 1024 * 1024
        ? 'size'
        : copied > MAX_COPIED_CHARS
          ? 'copies'
          : undefined;
  return {
    file,
    missingFiles: getMissingFiles(wholeMessages).length,
    // By id: a copy that was changed since still has the same video.
    videos: new Set(wholeMessages.filter(hasExpiringVideo).map(({ id }) => id)).size,
    ...(importProblem && { importProblem }),
  };
};

export const exportThreadJson = async (
  name: string,
  thread: IThreads[number],
  messages: readonly IMessage[]
) => {
  const { file, ...result } = await makeThreadJson({ thread, messages });
  saveThreadFile(name, file, 'json');
  return result;
};

interface JsonExportContext {
  /** Whether Settings > Backup includes this chat. */
  isBackedUp: boolean;
  hasForks?: boolean;
}

/** Why a JSON export failed, where that is known, and whether trying again can help. */
export const getJsonExportProblem = (
  error: unknown,
  { isBackedUp, hasForks = false }: JsonExportContext
): { text?: string; canRetry: boolean } => {
  // Text can only be so long, and every file is in it.
  if (error instanceof RangeError) {
    const text = hasForks
      ? `This is too large for one JSON file. Leave out the forks${isBackedUp ? ', or save everything with Settings > Backup' : ''}.`
      : `This chat's attachments are too large for one JSON file.${isBackedUp ? ' Settings > Backup can save them.' : ''}`;
    return { text, canRetry: false };
  }
  return { text: error instanceof DemoFileError ? error.message : undefined, canRetry: true };
};

/**
 * What to say about a JSON export, if anything. One note for everything: of several toasts, only the
 * front one can be read.
 */
export const getJsonExportNote = (
  { missingFiles, videos, importProblem }: Omit<ThreadJson, 'file'>,
  { isBackedUp, hasForks = false }: JsonExportContext
) => {
  const notes: string[][] = [];
  if (missingFiles) {
    notes.push([
      missingFiles === 1
        ? "1 file is no longer in this browser, so it isn't in the export"
        : `${missingFiles} files are no longer in this browser, so they aren't in the export`,
    ]);
  }
  if (importProblem === 'empty') {
    notes.push([
      "This chat has no messages, so its file can't be imported",
      ...(hasForks ? ['Export its forks on their own instead.'] : []),
    ]);
  }
  if (importProblem === 'forks') {
    notes.push([
      'This file has too many forks to import again',
      `Imports take up to ${MAX_IMPORT_FORKS}.`,
    ]);
  }
  if (importProblem === 'copies') {
    notes.push([
      'Its forks repeat too much text for this file to be imported again',
      `Leave out the forks${isBackedUp ? ', or move everything with Settings > Backup' : ''}.`,
    ]);
  }
  if (importProblem === 'size') {
    notes.push([
      `This ${hasForks ? 'file' : 'export'} is too large to import again`,
      `On a computer, imports take up to ${MAX_IMPORT_MB} MB.`,
      ...(hasForks
        ? [`Leave out the forks${isBackedUp ? ', or move everything with Settings > Backup' : ''}.`]
        : isBackedUp
          ? ['To move this chat, use Settings > Backup.']
          : []),
    ]);
  }
  if (videos) {
    notes.push([
      videos === 1 ? "1 video isn't in the export" : `${videos} videos aren't in the export`,
      `The file only has ${videos === 1 ? 'its link' : 'their links'}, which can expire.`,
      ...(isBackedUp ? ['Settings > Backup includes videos saved in this browser.'] : []),
    ]);
  }
  if (!notes.length) return undefined;
  const [[title, ...details], ...others] = notes;
  return {
    title,
    description:
      [...details, ...others.flatMap(([first, ...rest]) => [`${first}.`, ...rest])].join(' ') ||
      undefined,
    isWarning: Boolean(missingFiles || importProblem),
  };
};

/** Whether a message is part of the exchange: one that failed or never went out isn't. */
export const isExported = ({ metadata: { requestState } }: IMessage) =>
  requestState !== 'failed' && requestState !== 'unsent' && requestState !== 'queued';

/**
 * The thinking that may leave with a chat. It can quote the instructions of the person's own
 * assistant, the instructions, files and other chats of a project, or the person's memories, so with
 * those it stays out, and so does that of a reply that doesn't say who wrote it.
 */
export const getExportedThinking = ({ role, reasoning, metadata }: IMessage) =>
  role === 'assistant' &&
  metadata.profile &&
  metadata.profile !== 'custom' &&
  !metadata.assistantName &&
  !metadata.hadProjectInstructions &&
  !metadata.hadProjectFiles &&
  !metadata.hadProjectSearch &&
  !metadata.hadMemories &&
  reasoning?.trim()
    ? reasoning
    : undefined;

/** The renderer itself didn't arrive: offline, or a tab from before a deploy. */
export class ExportLoadError extends Error {}

const loadExporter = async <T>(load: () => Promise<T>) => {
  try {
    return await load();
  } catch (cause) {
    throw new ExportLoadError("The page renderer couldn't load", { cause });
  }
};

export const loadThreadPage = (load = () => import('@/components/ThreadExport')) =>
  loadExporter(load);

/**
 * Gets a chat ready to be saved as one HTML file that reads like the chat: files are read, and
 * charts and diagrams drawn. The renderer loads only when asked, so the chat never downloads it.
 */
export const prepareThreadHtml = async (
  name: string,
  thread: IThreads[number],
  messages: readonly IMessage[],
  options: { signal: AbortSignal; onProgress?: (done: number, total: number) => void }
) => {
  const { prepareThreadPage } = await loadThreadPage();
  const whole = (await withFiles(messages.filter(isExported))).map(withSourceTitles);
  options.signal.throwIfAborted();
  return prepareThreadPage({ name, thread, messages: whole, ...options });
};

/** Gets a chat ready to be saved as Markdown, alone or in a zip with its pictures and files. */
export const prepareThreadMarkdown = async (
  name: string,
  messages: readonly IMessage[],
  signal: AbortSignal
) => {
  const { prepareMarkdown } = await loadExporter(
    () => import('@/components/ThreadExport/markdown')
  );
  const whole = await withFiles(messages.filter(isShared));
  signal.throwIfAborted();
  return prepareMarkdown(name, whole, signal);
};

export const saveThreadFile = (
  name: string,
  file: Blob,
  extension: 'html' | 'json' | 'md' | 'zip'
) => downloadBlob(file, getExportFileName(name, extension));
