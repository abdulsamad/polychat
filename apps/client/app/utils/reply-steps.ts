import type { ChatCitation, ProjectCitation, PythonRun, ReplyProjectSearch } from 'utils';

const MAX_LINE_CHARS = 200;
const MAX_LABEL_CHARS = 120;

/** Markdown that plain text would show wrongly, once bold and code marks are gone. */
const HAS_MARKUP = /^(?:#{1,6}\s|[-+]\s|\d+[.)]\s|>|\||~~~)|\]\(|https?:\/\/|[*`$<]/i;

const OPENER =
  /^(?:(?:okay|ok|now|first|next|then|great|good|perfect|alright|finally|so|and)\b[,!:]?\s*)*/i;
const PLAN = /^(?:let me(?! know)|let['’]s|i['’]ll|i will|i['’]m going to|i am going to)\b/i;
const DID =
  /^i(?:['’]ve| have) (?:now |already )?(?:read|opened|loaded|parsed|extracted|checked|looked|got|cleaned)\b(?!.*(?:\d|\bthat\b))/i;

/**
 * Whether a text only says what the model does next. A finding between two runs is part of the
 * answer, and so is anything this doesn't know, other languages included: it stays where it is.
 */
const isPlan = (text: string) => {
  const clauses = text.split(/[.;!:]+(?:\s+|$)/).filter(Boolean);
  const isPlanned = (clause: string) => PLAN.test(clause.replace(OPENER, ''));
  return (
    clauses.some(isPlanned) &&
    clauses.every(
      (clause) => isPlanned(clause) || DID.test(clause) || !clause.replace(OPENER, '').trim()
    )
  );
};

const toLine = (part: string) => {
  const text = part
    .trim()
    .replace(/(?<!\w)\*\*([^*]+)\*\*(?!\w)/g, '$1')
    .replace(/`([^`]+)`/g, '$1');
  const isLine =
    text.length <= MAX_LINE_CHARS && !text.includes('\n') && !HAS_MARKUP.test(text) && isPlan(text);
  return isLine ? text : undefined;
};

export interface ReplyStep {
  /** Absent for thinking that led to no run: before the answer, or all of it in an older chat. */
  run?: PythonRun;
  number?: number;
  thinking?: string;
  /** What the model wrote just before the run. */
  line?: string;
  label: string;
  isCode?: boolean;
  /** All of a chat's thinking that has no order, too long to show at once. */
  isUnordered?: true;
}

interface Reply {
  content: string;
  reasoning?: string;
  pythonRuns?: readonly PythonRun[];
  citations?: ChatCitation[];
  projectSearch?: Pick<ReplyProjectSearch, 'citations'>;
}

/** Where each run began in a text, or null when the chat doesn't say, as older ones don't. */
const getStarts = (runs: readonly PythonRun[], of: 'content' | 'reasoning', length: number) => {
  let last = 0;
  const starts: number[] = [];
  for (const { startedAt } of runs) {
    const start = startedAt?.[of];
    if (start === undefined || start < last || start > length) return null;
    starts.push(start);
    last = start;
  }
  return starts;
};

/** The parts of a text before each run, then the one after the last. */
const split = (starts: readonly number[], length: number) =>
  [...starts, length].map((end, index) => ({ start: starts[index - 1] ?? 0, end }));

/**
 * The answer without the short lines between runs ("Now I'll build the file"), and those lines by
 * run. The newest text always stays, so a line gives its place to the next one as that arrives. Its
 * run is named after it from the start, so names never change.
 */
export const getReplyAnswer = ({ content, pythonRuns = [], citations, projectSearch }: Reply) => {
  const projectCitations = projectSearch?.citations;
  const whole = {
    text: content,
    citations,
    projectCitations,
    lines: [] as (string | undefined)[],
    start: 0,
  };
  const starts = pythonRuns.length ? getStarts(pythonRuns, 'content', content.length) : null;
  if (!starts) return whole;

  const parts = split(starts, content.length);
  const newest = parts.findLastIndex(({ start, end }) => content.slice(start, end).trim());
  // A mark comes after what it is about, so one between two parts belongs to the first, and one
  // before all text to none.
  const isIn = ({ at }: ProjectCitation, { start, end }: (typeof parts)[number]) =>
    at <= end && at > start;
  const lines = parts
    .slice(0, -1)
    .map(({ start, end }) =>
      citations?.some((citation) => citation.start < end && citation.end > start) ||
      projectCitations?.some((citation) => isIn(citation, { start, end }))
        ? undefined
        : toLine(content.slice(start, end))
    );
  const isFolded = (index: number) => index < newest && Boolean(lines[index]);
  if (!lines.some((_, index) => isFolded(index))) return { ...whole, lines };

  /** Where the shown text begins, which changes when a new one takes its place. */
  let first = 0;
  let text = '';
  const moved: ChatCitation[] = [];
  const movedProject: ProjectCitation[] = (projectCitations ?? []).filter(({ at }) => at === 0);
  parts.forEach(({ start, end }, index) => {
    if (isFolded(index)) return;
    const part = content.slice(start, end);
    // The gap before the first text left is only the one that parted it from a line.
    const kept = text ? part : part.trimStart();
    if (!text) first = end - kept.length;
    const shift = text.length - (end - kept.length);
    for (const citation of citations ?? []) {
      if (citation.start < start || citation.start >= end) continue;
      moved.push({ ...citation, start: citation.start + shift, end: citation.end + shift });
    }
    for (const citation of projectCitations ?? []) {
      if (!isIn(citation, { start, end })) continue;
      movedProject.push({ ...citation, at: Math.max(text.length, citation.at + shift) });
    }
    text += kept;
  });
  return {
    text,
    citations: citations && moved,
    projectCitations: projectCitations && movedProject,
    lines,
    start: first,
  };
};

const cut = (text: string) =>
  text.length > MAX_LABEL_CHARS ? `${text.slice(0, MAX_LABEL_CHARS).trimEnd()}...` : text;

/** A name from the code alone. Only a comment it opens with is about all of it. */
const describeCode = (code: string) => {
  const lines = code.split('\n').filter((line) => line.trim());
  const comment = lines[0]?.match(/^#+(?!!)[\s\-=#]*(.*?)[\s\-=#]*$/)?.[1];
  if (comment && /\p{L}{2}/u.test(comment)) return { label: cut(comment), isCode: false };
  const statement = lines.find(
    (line) => !/^(?:\s|#|@|["')\]}]|(?:import|from|def|class|async)\b)/.test(line)
  );
  return { label: statement ? cut(statement.trim()) : '', isCode: true };
};

const describeSize = (code: string) => {
  const count = code.trim().split('\n').length;
  return `Python, ${count === 1 ? '1 line' : `${count} lines`}`;
};

/** A reply's thinking and runs in order, each stretch of thinking with the run it led to. */
export const getReplySteps = (
  { reasoning = '', pythonRuns = [] }: Pick<Reply, 'reasoning' | 'pythonRuns'>,
  lines: readonly (string | undefined)[] = []
): ReplyStep[] => {
  const starts = getStarts(pythonRuns, 'reasoning', reasoning.length);
  const thinking = starts
    ? split(starts, reasoning.length).map(
        ({ start, end }) => reasoning.slice(start, end).trim() || undefined
      )
    : [];
  const fromCode = pythonRuns.map(({ code }) => describeCode(code));
  const isRepeated = (label: string) =>
    fromCode.filter((described) => described.label === label).length > 1;

  const steps = pythonRuns.map((run, index): ReplyStep => {
    const line = lines[index];
    const named = run.title || line;
    const described = fromCode[index];
    return {
      run,
      number: index + 1,
      thinking: thinking[index],
      line,
      ...(named
        ? { label: named }
        : !described.label || isRepeated(described.label)
          ? { label: describeSize(run.code) }
          : described),
    };
  });
  if (!starts) {
    return reasoning.trim()
      ? [{ label: 'Thinking', thinking: reasoning.trim(), isUnordered: true }, ...steps]
      : steps;
  }
  const last = thinking.at(-1);
  return last ? [...steps, { label: 'Thinking', thinking: last }] : steps;
};

/** How the work ended, only when that isn't well: a failure that was worked around is in its step. */
export const getRunsProblem = (runs: readonly PythonRun[]) => {
  switch (runs.at(-1)?.status) {
    case 'failed':
      return 'last one hit an error';
    case 'stopped':
      return 'last one was stopped';
    case 'unavailable':
      return "last one didn't run";
    default:
      return undefined;
  }
};

/** Between a run and the text or run it leads to. */
export const isBetweenRuns = ({ content, pythonRuns }: Pick<Reply, 'content' | 'pythonRuns'>) => {
  const last = pythonRuns?.at(-1);
  return Boolean(last?.startedAt && !content.slice(last.startedAt.content).trim());
};
