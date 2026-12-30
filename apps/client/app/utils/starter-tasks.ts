import {
  DOCX_MEDIA_TYPE,
  PARQUET_MEDIA_TYPE,
  PDF_MEDIA_TYPE,
  PPTX_MEDIA_TYPE,
  XLSX_MEDIA_TYPE,
} from '@/utils';
import { textToEditorHtml } from '@/utils/editor-html';

/**
 * The tasks an empty chat offers with the Normal assistant. A press never sends anything: it opens a
 * file or starts a message, which the person then finishes. Run `utils/starter-tasks.test.ts` after
 * changing it.
 */

export type TaskFileKind = 'document' | 'data';

/** The types and extensions of each kind. The last ones are refused with how to save them instead. */
const taskFiles: Record<
  TaskFileKind,
  { types: readonly (readonly [mediaType: string, extension: string])[]; refused: string[] }
> = {
  document: {
    types: [
      [PDF_MEDIA_TYPE, '.pdf'],
      [DOCX_MEDIA_TYPE, '.docx'],
      [PPTX_MEDIA_TYPE, '.pptx'],
      ['text/plain', '.txt'],
      ['text/markdown', '.md'],
    ],
    refused: ['.doc', '.ppt', '.pages', '.key'],
  },
  data: {
    types: [
      ['text/csv', '.csv'],
      [XLSX_MEDIA_TYPE, '.xlsx'],
      ['application/json', '.json'],
      [PARQUET_MEDIA_TYPE, '.parquet'],
    ],
    refused: ['.xls', '.numbers'],
  },
};

export const isTaskFile = (kind: TaskFileKind, { mediaType }: { mediaType: string }) =>
  taskFiles[kind].types.some(([type]) => type === mediaType);

export type TaskAccept = Record<TaskFileKind, string>;

/** What the file picker offers for each kind, or nothing where the chat's model can't read any. */
export const getTaskAccept = (canAttach: (mediaType: string) => boolean): TaskAccept => {
  const list = (kind: TaskFileKind) => {
    const { types, refused } = taskFiles[kind];
    const readable = types.filter(([type]) => canAttach(type)).flat();
    return readable.length ? [...readable, ...refused].join(',') : '';
  };
  return { document: list('document'), data: list('data') };
};

/** For a model that isn't known yet. */
export const ANY_TASK_FILE = getTaskAccept(() => true);

export interface StarterTask {
  id: 'summarize' | 'python' | 'chart' | 'write';
  title: string;
  line: string;
  /** What goes in the message box: after a file it is a whole message, else the start of one. */
  text: string;
  /** Opens the file picker first. */
  file?: TaskFileKind;
}

type FileTask = StarterTask & { file: TaskFileKind };

const pythonTask: StarterTask = {
  id: 'python',
  title: 'Write or fix Python code',
  line: 'Say what it should do, or what goes wrong',
  text: 'Help me with Python code that ',
};
const writeTask: StarterTask = {
  id: 'write',
  title: 'Draft or translate text',
  line: 'An email, a post, or your words in another language',
  text: 'Help me write or translate: ',
};
const summarizeFile: FileTask = {
  id: 'summarize',
  title: 'Summarize a document',
  line: 'Pick a file and get its key points',
  text: 'Summarize this document. Start with the main point, then list the key details.',
  file: 'document',
};
const chartFile: FileTask = {
  id: 'chart',
  title: 'Make a chart from data',
  line: 'Pick a CSV or Excel file to start from',
  text: 'Make a chart from this data. Choose the type that shows it best.',
  file: 'data',
};
const summarizeText: StarterTask = {
  id: 'summarize',
  title: 'Summarize a document',
  line: 'Paste its text and get the key points',
  text: 'Summarize this text: ',
};
const chartText: StarterTask = {
  id: 'chart',
  title: 'Make a chart from data',
  line: 'Paste your numbers to draw them',
  text: 'Make a chart from these numbers: ',
};

/**
 * The tasks as the chat's model can do them: one that can't read the files works from pasted text.
 * Without `accept` that isn't known yet.
 */
export const getStarterTasks = (accept?: TaskAccept): StarterTask[] => [
  accept?.document !== '' ? summarizeFile : summarizeText,
  pythonTask,
  accept?.data !== '' ? chartFile : chartText,
  writeTask,
];

const starters = new Set(
  [summarizeFile, chartFile, summarizeText, chartText, pythonTask, writeTask].map(({ text }) =>
    text.trim()
  )
);

/**
 * What a task puts in the message box and whether it goes after what is there, or nothing when its
 * text is there already.
 */
export const getTaskInsert = (draft: string, text: string) => {
  const current = draft.replace(/<[^>]*>/g, '').trim();
  if (current.includes(text.trim())) return undefined;
  const html = textToEditorHtml(text);
  // Another task's text that nobody changed makes room for this one.
  return !current || starters.has(current)
    ? { html, isAfter: false }
    : { html: `<p></p>${html}`, isAfter: true };
};
