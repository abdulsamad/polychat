import { format } from 'date-fns';
import { supportedModels, type PythonRun } from 'utils';

import type { IMessage, IThreads } from '@/store';
import { downloadBlob } from '@/utils';
import { toLinkText } from '@/utils/export-folder';
import { getChartName, getChartTable } from '@/utils/python/chart-format';
import { getReplyAnswer } from './reply-steps';
import { getMissingFiles, withFiles } from '@/utils/stored-files';
import { MAX_IMPORT_MB } from '@/utils/thread-import';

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

/**
 * Everything stored for the chat but which project it is in: its record (settings and metadata) and its
 * messages, with their files in them. Resolves to how many files this browser no longer has.
 */
export const exportThreadJson = async (
  name: string,
  thread: IThreads[number],
  messages: readonly IMessage[]
) => {
  const whole = (await withFiles(messages)).map(withSourceTitles);
  const { projectId: _project, ...metadata } = thread.metadata;
  const { searchAllowedIn: _allowedIn, ...modelConfig } = thread.settings.modelConfig;
  const record = { ...thread, metadata, settings: { ...thread.settings, modelConfig } };
  const file = new Blob([JSON.stringify({ thread: record, messages: whole }, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  downloadBlob(file, getExportFileName(name, 'json'));
  return {
    missingFiles: getMissingFiles(whole).length,
    canImport: file.size <= MAX_IMPORT_MB * 1024 * 1024,
  };
};

/** Whether a message is part of the exchange: one that failed or never went out isn't. */
export const isExported = ({ metadata: { requestState } }: IMessage) =>
  requestState !== 'failed' && requestState !== 'unsent' && requestState !== 'queued';

/**
 * The thinking that may leave with a chat. It can quote the instructions of the person's own
 * assistant, or the instructions, files and other chats of a project, so with those it stays out, and
 * so does that of a reply that doesn't say who wrote it.
 */
export const getExportedThinking = ({ role, reasoning, metadata }: IMessage) =>
  role === 'assistant' &&
  metadata.profile &&
  metadata.profile !== 'custom' &&
  !metadata.assistantName &&
  !metadata.hadProjectInstructions &&
  !metadata.hadProjectFiles &&
  !metadata.hadProjectSearch &&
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

export const saveThreadFile = (name: string, file: Blob, extension: 'html' | 'md' | 'zip') =>
  downloadBlob(file, getExportFileName(name, extension));
