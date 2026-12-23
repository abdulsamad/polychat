import { format } from 'date-fns';
import { supportedModels, type PythonRun } from 'utils';

import type { IMessage, IThreads } from '@/store';
import { downloadBlob } from '@/utils';

// Hosted models have a display name in the catalog. Models from the person's own keys keep their
// id, as the chat shows it: looking their names up would ask every provider for its model list.
const modelNames = new Map<string, string>(supportedModels.map(({ name, text }) => [name, text]));

/** A picture from an image search, as a link to its page: a Markdown viewer would load the picture. */
const foundImageLink = ({ title, pageUrl }: NonNullable<IMessage['foundImages']>[number]) => {
  const label = title?.replace(/\s+/g, ' ').replace(/[\\[\]]/g, '\\$&');
  const address = pageUrl.replace(/[()<>\s]/g, (character) =>
    character === '(' ? '%28' : character === ')' ? '%29' : encodeURIComponent(character)
  );
  return `- [${label ? `Image: ${label}` : 'Image'}](${address})`;
};

/** A fence longer than any run of backticks in the text, so nothing in it ends the block. */
const fenced = (text: string, language = '') => {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(([ticks]) => ticks.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${language}\n${text.trimEnd()}\n${fence}`;
};

const tableRow = (cells: readonly unknown[]) =>
  `| ${cells.map((cell) => `${cell ?? ''}`.replace(/\s+/g, ' ').replace(/[\\|]/g, '\\$&')).join(' | ')} |`;

/** Python a reply ran: its code, what it printed, and its charts as tables of their numbers. */
const formatPythonRun = ({ code, output, error, charts = [] }: PythonRun) =>
  [
    fenced(code, 'python'),
    output?.trim() && `Output:\n\n${fenced(output)}`,
    error && `Error:\n\n${fenced(error)}`,
    ...charts.map(({ kind, title, x, series, rows }) =>
      [
        `Chart: ${title || kind}\n`,
        tableRow([x, ...series]),
        tableRow([x, ...series].map(() => '---')),
        ...rows.map(tableRow),
      ].join('\n')
    ),
  ]
    .filter(Boolean)
    .join('\n\n');

/**
 * A chat as Markdown text, for the share sheet, the clipboard or an export. Media is named, never
 * embedded, and a prompt or reply that failed or was never sent is left out, as it was never part
 * of the exchange.
 */
export const formatThreadForSharing = (name: string, messages: readonly IMessage[]) => {
  const turns = messages.flatMap((message) => {
    const { requestState } = message.metadata;
    if (requestState === 'failed' || requestState === 'unsent') return [];
    const body =
      message.type === 'image_url'
        ? `[Image${message.image_url.alt ? `: ${message.image_url.alt}` : ''}]`
        : message.type === 'video_url'
          ? '[Video]'
          : [
              ...(message.pythonRuns ?? []).map(formatPythonRun),
              message.content.trim(),
              ...[...(message.imageAttachments || []), ...(message.fileAttachments || [])].map(
                ({ name }) => `[Attachment: ${name}]`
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
const getExportFileName = (name: string, extension: string) => {
  const slug = Array.from(name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-'))
    // By code point, so a character outside the basic plane is never cut in half.
    .slice(0, 60)
    .join('')
    .replace(/^-+|-+$/g, '');
  return `${slug || 'chat'}-${format(new Date(), 'yyyy-MM-dd')}.${extension}`;
};

export const exportThreadMarkdown = (name: string, messages: readonly IMessage[]) =>
  downloadBlob(
    new Blob([formatThreadForSharing(name, messages)], { type: 'text/markdown;charset=utf-8' }),
    getExportFileName(name, 'md')
  );

/** Everything stored for the chat: its record (settings and metadata) and its messages. */
export const exportThreadJson = (
  name: string,
  thread: IThreads[number],
  messages: readonly IMessage[]
) =>
  downloadBlob(
    new Blob([JSON.stringify({ thread, messages }, null, 2)], {
      type: 'application/json;charset=utf-8',
    }),
    getExportFileName(name, 'json')
  );

/**
 * The chat as one HTML file that reads like the chat, thinking and sources included, with its
 * pictures inside. The renderer loads only when asked, so the chat never downloads it.
 */
export const exportThreadHtml = async (
  name: string,
  thread: IThreads[number],
  messages: readonly IMessage[]
) => {
  const { renderThreadHtml } = await import('@/components/ThreadExport');
  const html = await renderThreadHtml({ name, thread, messages });
  downloadBlob(
    new Blob([html], { type: 'text/html;charset=utf-8' }),
    getExportFileName(name, 'html')
  );
};
