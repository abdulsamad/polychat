import type { ChatResponseMetadata } from 'utils';
import type { ICompareRun, ICompareRunColumn, ICompareVoteResult, ReplacedAnswer } from './storage';
import type { ModelPrice } from './model-pricing';

interface TimedResult {
  ttftMs?: number;
  totalMs?: number;
  reasoningStartMs?: number;
  usage?: ChatResponseMetadata['usage'];
  costUsd?: number;
  ranPython?: boolean;
}

export interface ResultCost {
  usd: number;
  /** True when derived from published prices rather than reported by the provider. */
  isEstimate: boolean;
}

/**
 * Answer tokens per second while text streamed. Reasoning tokens are excluded because they are
 * generated before the first text token, often without being streamed. An answer that ran Python
 * has no speed: its code counts as output, and its runs as time.
 */
export const tokensPerSecond = ({ ttftMs, totalMs, usage, ranPython }: TimedResult) => {
  if (ranPython) return undefined;
  const outputTokens = usage?.outputTokens;
  if (outputTokens === undefined || ttftMs === undefined || totalMs === undefined) return undefined;
  const answerTokens = outputTokens - (usage?.reasoningTokens ?? 0);
  const streamingMs = totalMs - ttftMs;
  return answerTokens > 0 && streamingMs > 0 ? answerTokens / (streamingMs / 1000) : undefined;
};

/** Time spent streaming visible reasoning before the answer started (or until it ended). */
export const thinkingMs = ({ reasoningStartMs, ttftMs, totalMs }: TimedResult) => {
  if (reasoningStartMs === undefined) return undefined;
  const end = ttftMs ?? totalMs;
  return end !== undefined && end > reasoningStartMs ? end - reasoningStartMs : undefined;
};

export const median = (values: readonly number[]) => {
  if (!values.length) return undefined;
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

export const wordCount = (content: string) => content.trim().split(/\s+/).filter(Boolean).length;

/** Prefers the provider-reported cost; otherwise estimates from token usage and published prices. */
export const resultCost = (
  { usage, costUsd }: TimedResult,
  price: ModelPrice | undefined
): ResultCost | undefined => {
  if (costUsd !== undefined) return { usd: costUsd, isEstimate: false };
  if (!price || !usage) return undefined;

  const inputTokens = usage.inputTokens ?? 0;
  const outputTokens = usage.outputTokens ?? 0;
  if (!inputTokens && !outputTokens) return undefined;
  const cachedTokens = Math.min(usage.cachedInputTokens ?? 0, inputTokens);
  const usd =
    (inputTokens - cachedTokens) * price.input +
    cachedTokens * (price.cacheRead ?? price.input) +
    outputTokens * price.output;
  return { usd, isEstimate: true };
};

const isBilled = ({ usage, costUsd }: ReplacedAnswer) => Boolean(usage) || costUsd !== undefined;

/** A column's replaced answers, with this one added if it was billed. */
export const withReplaced = (
  { replaced }: Pick<ICompareRunColumn, 'replaced'>,
  answer: ReplacedAnswer
): Pick<ICompareRunColumn, 'replaced'> => {
  const { usage, costUsd } = answer;
  const all = [
    ...(replaced ?? []),
    ...(isBilled(answer)
      ? [{ ...(usage && { usage }), ...(costUsd !== undefined && { costUsd }) }]
      : []),
  ];
  return all.length ? { replaced: all } : {};
};

type PaidColumn = TimedResult & Pick<ICompareRunColumn, 'replaced'>;

/** What retries replaced in a column, each as a column of its own to price. */
export const replacedAnswers = <T extends PaidColumn>(column: T): T[] =>
  (column.replaced ?? []).map(({ usage, costUsd }) => ({
    ...column,
    usage,
    costUsd,
    replaced: undefined,
  }));

/**
 * Sum of every answer that produced usage, those that a retry replaced included. Undefined when
 * any of them has no known cost, since a partial total would understate the run.
 */
export const runCost = <T extends PaidColumn>(
  columns: readonly T[],
  costOf: (column: T) => ResultCost | undefined
): ResultCost | undefined => {
  const billed = columns.flatMap((column) => [column, ...replacedAnswers(column)]).filter(isBilled);
  if (!billed.length) return undefined;

  let total: ResultCost = { usd: 0, isEstimate: false };
  for (const column of billed) {
    const cost = costOf(column);
    if (!cost) return undefined;
    total = { usd: total.usd + cost.usd, isEstimate: total.isEstimate || cost.isEstimate };
  }
  return total;
};

const usdFormat = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumSignificantDigits: 2,
});

export const formatCost = (cost?: ResultCost) => {
  if (!cost) return '-';
  if (cost.usd === 0) return '$0';
  return `${cost.isEstimate ? '~' : ''}${usdFormat.format(cost.usd)}`;
};

export const formatDuration = (ms?: number) => {
  if (ms === undefined) return '-';
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
};

export const formatSpeed = (value?: number) =>
  value === undefined ? '-' : `${value < 100 ? value.toFixed(1) : Math.round(value)} tok/s`;

export type BestMetric = 'ttft' | 'total' | 'speed' | 'cost';

/**
 * The winning column id per metric. A metric only has a winner when at least two answered
 * columns report it, so a lone value is never marked best.
 */
export const getBests = <T extends { id: string }>(
  columns: readonly T[],
  values: (column: T) => Partial<Record<BestMetric, number>>
): Partial<Record<BestMetric, string>> => {
  const lowerIsBetter: Record<BestMetric, boolean> = {
    ttft: true,
    total: true,
    speed: false,
    cost: true,
  };
  const bests: Partial<Record<BestMetric, string>> = {};

  for (const metric of Object.keys(lowerIsBetter) as BestMetric[]) {
    const candidates = columns.flatMap((column) => {
      const value = values(column)[metric];
      return value === undefined ? [] : [{ id: column.id, value }];
    });
    if (candidates.length < 2) continue;
    const isBetter = (a: number, b: number) => (lowerIsBetter[metric] ? a < b : a > b);
    const best = candidates.reduce((winner, candidate) =>
      isBetter(candidate.value, winner.value) ? candidate : winner
    );
    // Equal values everywhere carry no signal.
    if (candidates.every(({ value }) => value === best.value)) continue;
    bests[metric] = best.id;
  }
  return bests;
};

/** Python or a library never loaded, say after a failed download, so the answer isn't fair. */
export const didPythonFailToStart = ({ pythonRuns }: Pick<ICompareRunColumn, 'pythonRuns'>) =>
  Boolean(pythonRuns?.some(({ status }) => status === 'unavailable'));

/** A column produced something to judge: text, a chart, a file, an image, or a finished video. */
export const hasOutput = ({
  content,
  image,
  video,
  pythonRuns,
  fileAttachments,
}: Pick<ICompareRunColumn, 'content' | 'image' | 'video' | 'pythonRuns' | 'fileAttachments'>) =>
  content.trim().length > 0 ||
  Boolean(image?.url || image?.fileId) ||
  video?.status === 'ready' ||
  Boolean(fileAttachments?.length || pythonRuns?.some(({ charts }) => charts?.length));

export type AnswerOutcome =
  | 'complete'
  | 'cut-off'
  | 'filtered'
  | 'ended-early'
  | 'stopped'
  | 'failed'
  | 'empty'
  | 'no-python';

const finishOutcomes = new Map<string | undefined, AnswerOutcome>([
  ['length', 'cut-off'],
  ['content-filter', 'filtered'],
  ['error', 'failed'],
  // The stream broke off, or the last thing the model did was call a tool.
  ['other', 'ended-early'],
  ['tool-calls', 'ended-early'],
]);

type SettledAnswer = Pick<
  ICompareRunColumn,
  'status' | 'finishReason' | 'content' | 'image' | 'video' | 'pythonRuns' | 'fileAttachments'
>;
type LiveAnswer = Omit<SettledAnswer, 'status'> & {
  status: SettledAnswer['status'] | 'waiting' | 'streaming';
};

/**
 * The one rule for what counts: only a `complete` answer may win, be rated, be an opponent, or
 * enter a median or an average. What the others cost stays in the totals. Undefined while it runs.
 * Media and older records have no finish reason, and are complete without one.
 */
export function getAnswerOutcome(answer: SettledAnswer): AnswerOutcome;
export function getAnswerOutcome(answer: LiveAnswer): AnswerOutcome | undefined;
export function getAnswerOutcome(answer: LiveAnswer): AnswerOutcome | undefined {
  const { status, finishReason, image, video } = answer;
  if (status === 'waiting' || status === 'streaming') return undefined;
  if (status === 'stopped') return status;
  // Before the failures: what follows from it says nothing about the model.
  if (didPythonFailToStart(answer)) return 'no-python';
  if (status === 'failed') return status;
  const ending = finishOutcomes.get(finishReason);
  if (ending) return ending;
  // Media that History dropped, or the provider no longer has, was an answer all the same.
  return hasOutput(answer) || image || video ? 'complete' : 'empty';
}

/** The same rule for a saved vote. Votes from before `stopped` was saved can't tell those apart. */
export const getVoteOutcome = ({
  failed,
  stopped,
  finishReason,
  pythonDidNotLoad,
}: Pick<
  ICompareVoteResult,
  'failed' | 'stopped' | 'finishReason' | 'pythonDidNotLoad'
>): AnswerOutcome => {
  if (stopped) return 'stopped';
  if (pythonDidNotLoad) return 'no-python';
  return finishOutcomes.get(finishReason) ?? (failed ? 'failed' : 'complete');
};

const isComplete = (answer: LiveAnswer) => getAnswerOutcome(answer) === 'complete';

/** The answers that can be voted on and continued: complete, and still here to be judged. */
export const getRankableColumns = <C extends LiveAnswer>({
  columns,
  isMediaPruned,
}: {
  columns: readonly C[];
  isMediaPruned?: boolean;
}) => (isMediaPruned ? [] : columns.filter((column) => isComplete(column) && hasOutput(column)));

type VotedRun<C> = Pick<ICompareRun, 'winnerColumnId'> & {
  winner?: string | null;
  columns: readonly C[];
};
type VotableColumn = LiveAnswer &
  Pick<ICompareRunColumn, 'votedAs'> & { id: string; model: string };

/**
 * The column that won. None when the vote went to an incomplete answer, which older versions
 * allowed. Votes from before column ids don't say which of a model's samples won, so they count
 * only if all of them are complete.
 */
export const getWinnerColumn = <C extends VotableColumn>({
  winner,
  winnerColumnId,
  columns,
}: VotedRun<C>): C | undefined => {
  if (!winner || winner === 'tie' || winner === 'none') return undefined;
  const voted = columns.filter(({ id, model }) =>
    winnerColumnId ? id === winnerColumnId : model === winner
  );
  return voted.every(isComplete) ? voted[0] : undefined;
};

/** False for a run without a vote, and for a vote on an answer that never finished. */
export const isVoteCounted = <C extends VotableColumn>(run: VotedRun<C>) =>
  run.winner === 'tie' || run.winner === 'none' || Boolean(getWinnerColumn(run));

/** An answer that came after the vote, which judged the one it replaced. */
export const isNewerThanVote = (column: VotableColumn) =>
  Boolean(column.votedAs) && isComplete(column);

/** The winner was the only complete answer, so it beat nothing and ranks nowhere. */
export const isLoneWin = <C extends VotableColumn>(run: VotedRun<C>) =>
  Boolean(getWinnerColumn(run)) &&
  run.columns.filter((column) =>
    column.votedAs ? getVoteOutcome(column.votedAs) === 'complete' : isComplete(column)
  ).length < 2;

export const outcomeLabels: Record<AnswerOutcome, string> = {
  complete: 'Done',
  'cut-off': 'Cut off',
  filtered: 'Filtered',
  'ended-early': 'Ended early',
  stopped: 'Stopped',
  failed: 'Failed',
  empty: 'No answer',
  'no-python': "Python didn't load",
};

const rankingBlockers: Record<Exclude<AnswerOutcome, 'complete'>, string> = {
  'cut-off': "This answer was cut off, so it can't be ranked.",
  filtered: "A content filter ended this answer, so it can't be ranked.",
  'ended-early': "This answer ended early, so it can't be ranked.",
  stopped: "This answer was stopped before it finished, so it can't be ranked.",
  failed: "This answer failed, so it can't be ranked.",
  empty: 'There is no answer here to rank.',
  'no-python': "Python didn't load for this answer, so it can't be ranked.",
};

/** Why a pane's numbers count for nothing, in one line. */
export const incompleteNotes: Record<Exclude<AnswerOutcome, 'complete'>, string> = {
  'cut-off': 'Cut off at the output token limit. Not ranked.',
  filtered: "Stopped by the provider's content filter. Not ranked.",
  'ended-early': 'Ended early. Not ranked.',
  stopped: 'Stopped. Not ranked.',
  failed: 'Failed. Not ranked.',
  empty: 'No answer. Not ranked.',
  'no-python': "Python didn't load. Not ranked.",
};

/** Why an answer that has ended can't be picked or rated, if it can't. */
export const getRankingBlocker = (answer: LiveAnswer, isMediaPruned = false) => {
  const outcome = getAnswerOutcome(answer);
  if (!outcome) return undefined;
  if (outcome !== 'complete') return rankingBlockers[outcome];
  return isMediaPruned || !hasOutput(answer)
    ? "This answer's picture or video is gone, so it can't be ranked."
    : undefined;
};

const outcomeCounts: Record<AnswerOutcome, string> = {
  complete: 'answered',
  'cut-off': 'cut off',
  filtered: 'filtered',
  'ended-early': 'ended early',
  stopped: 'stopped',
  failed: 'failed',
  empty: 'without an answer',
  'no-python': "whose Python didn't load",
};

/** Such as "2 of 4 answered, 1 cut off, 1 failed". */
export const describeOutcomes = (answers: readonly LiveAnswer[]) => {
  const outcomes = answers.map((answer) => getAnswerOutcome(answer));
  return (Object.keys(outcomeCounts) as AnswerOutcome[])
    .flatMap((outcome) => {
      const count = outcomes.filter((one) => one === outcome).length;
      if (outcome === 'complete') return `${count} of ${answers.length} ${outcomeCounts.complete}`;
      return count ? `${count} ${outcomeCounts[outcome]}` : [];
    })
    .join(', ');
};
