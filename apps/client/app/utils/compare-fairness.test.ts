// Run with: pnpm test compare-fairness
// Only a complete answer may win or count, wherever Compare ranks.
import '@/utils/storage.test-helper';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { summarizeVotes } from '@/hooks/useCompareVotes';
import { compareVotesSection } from './backup/compare';
import { describeCompareError, EMPTY_RESPONSE } from './compare-errors';
import { buildRunsCsv } from './compare-export';
import {
  describeOutcomes,
  getAnswerOutcome,
  getVoteOutcome,
  getWinnerColumn,
  getRankableColumns,
  isLoneWin,
  isVoteCounted,
} from './compare-metrics';
import { buildSuiteReport, getSuiteExecutions } from './compare-suite-report';
import type { ICompareRun, ICompareRunColumn, ICompareVote, ICompareVoteResult } from './storage';

const column = (
  model: string,
  { id = model, ...extra }: Partial<ICompareRunColumn> = {}
): ICompareRunColumn => ({
  id,
  model: model as ICompareRunColumn['model'],
  modelLabel: model,
  provider: 'openrouter',
  status: 'done',
  content: 'An answer.',
  finishReason: 'stop',
  ttftMs: 100,
  totalMs: 1100,
  usage: { inputTokens: 10, outputTokens: 50 },
  costUsd: 0.01,
  ...extra,
});
const cutOff = { finishReason: 'length', ttftMs: 1, totalMs: 2, costUsd: 0.001 };
const unloaded = { pythonRuns: [{ id: '1', code: '', status: 'unavailable' as const }] };

const run = (columns: ICompareRunColumn[], extra: Partial<ICompareRun> = {}): ICompareRun => ({
  id: 'run',
  timestamp: 1,
  prompt: 'Hi',
  columns,
  winner: null,
  ...extra,
});

test('the rule names how each answer ended', () => {
  const ends: [Partial<ICompareRunColumn>, string][] = [
    [{}, 'complete'],
    // Pictures and some hosted answers report no reason.
    [{ finishReason: undefined }, 'complete'],
    [cutOff, 'cut-off'],
    // All of its tokens went to thinking.
    [{ ...cutOff, content: '' }, 'cut-off'],
    [{ finishReason: 'content-filter' }, 'filtered'],
    [{ finishReason: 'error' }, 'failed'],
    // No reason came, or only a provider's word for a break.
    [{ finishReason: 'other' }, 'ended-early'],
    [{ finishReason: 'other', content: '' }, 'ended-early'],
    [{ finishReason: 'tool-calls', content: 'Let me work that out.' }, 'ended-early'],
    [{ status: 'failed' }, 'failed'],
    [{ status: 'stopped' }, 'stopped'],
    [{ content: ' ' }, 'empty'],
    [unloaded, 'no-python'],
    [{ ...unloaded, content: '' }, 'no-python'],
    [{ ...unloaded, status: 'failed' }, 'no-python'],
    [{ finishReason: 'constructor' }, 'complete'],
  ];
  for (const [extra, outcome] of ends) {
    assert.equal(getAnswerOutcome(column('a', extra)), outcome, JSON.stringify(extra));
  }
  assert.equal(getAnswerOutcome({ content: 'So far', status: 'streaming' }), undefined);
});

const clip = {
  url: '',
  alt: '',
  status: 'ready',
  provider: 'openrouter',
  model: 'a',
  jobId: 'job',
} as unknown as NonNullable<ICompareRunColumn['video']>;

test('media that History dropped still counts, but can no longer be judged', () => {
  const pruned = column('a', { content: '', image: { url: '', alt: '', size: '' } });
  assert.equal(getAnswerOutcome(pruned), 'complete');
  const expired = column('b', { content: '', video: { ...clip, status: 'expired' } });
  assert.equal(getAnswerOutcome(expired), 'complete');
  assert.deepEqual(getRankableColumns({ columns: [pruned, expired] }), []);
  // A dropped video still says it is ready.
  const columns = [column('c', { content: '', video: clip })];
  assert.equal(getRankableColumns({ columns }).length, 1);
  assert.deepEqual(getRankableColumns({ columns, isMediaPruned: true }), []);
});

test('a run says how many answered and what became of the rest', () => {
  const columns = [
    column('a'),
    column('b'),
    column('c', cutOff),
    column('d', { status: 'failed' }),
  ];
  assert.equal(describeOutcomes(columns), '2 of 4 answered, 1 cut off, 1 failed');
});

test('a vote goes to its column, or without one to the model only if all its answers are complete', () => {
  const columns = [column('a', { id: '1', ...cutOff }), column('a', { id: '2' }), column('b')];
  assert.equal(getWinnerColumn(run(columns, { winner: 'a' })), undefined);
  assert.equal(getWinnerColumn(run(columns, { winner: 'b' }))?.id, 'b');
  const forCutOff = run(columns, { winner: 'a', winnerColumnId: '1' });
  assert.equal(getWinnerColumn(forCutOff), undefined);
  assert.equal(isVoteCounted(forCutOff), false);
  assert.equal(isVoteCounted(run(columns, { winner: 'tie' })), true);
  assert.equal(isVoteCounted(run(columns)), false);
});

const result = (model: string, extra: Partial<ICompareVoteResult> = {}): ICompareVoteResult => ({
  model: model as ICompareVoteResult['model'],
  provider: 'openrouter',
  ttftMs: 100,
  totalMs: 1100,
  usage: { outputTokens: 50 },
  costUsd: 0.01,
  finishReason: 'stop',
  failed: false,
  ...extra,
});
const vote = (winner: string, results: ICompareVoteResult[], id = winner): ICompareVote => ({
  id,
  timestamp: 1,
  prompt: 'Hi',
  winner: winner as ICompareVote['winner'],
  results,
});
const summarize = (votes: ICompareVote[]) => {
  const summary = summarizeVotes(votes, ({ costUsd }) =>
    costUsd === undefined ? undefined : { usd: costUsd, isEstimate: false }
  );
  return { ...summary, rows: new Map(summary.tally.map((row) => [String(row.model), row])) };
};

test('an incomplete answer is no opponent, and enters no median or average', () => {
  const { rows, getHeadToHead } = summarize([
    vote('a', [
      result('a'),
      result('b'),
      result('c', { ...cutOff, rubric: { clarity: 5 } }),
      result('d', { stopped: true, finishReason: undefined }),
      result('e', { failed: true, finishReason: undefined }),
      result('f', { pythonDidNotLoad: true }),
    ]),
  ]);
  assert.equal(rows.get('a')?.matches, 1);
  assert.deepEqual(getHeadToHead('a', 'b'), { wins: 1, losses: 0, ties: 0 });
  assert.equal(getHeadToHead('a', 'c'), undefined);
  for (const model of ['c', 'd', 'e', 'f']) {
    const row = rows.get(model);
    assert.equal(row?.rating, 1000, model);
    assert.equal(row?.appearances, 0, model);
    assert.equal(row?.medianTtftMs, undefined, model);
    assert.equal(row?.medianSpeed, undefined, model);
    assert.equal(row?.avgCost, undefined, model);
    assert.equal(row?.avgScore, undefined, model);
  }
  const rates = (model: string) => [rows.get(model)?.failureRate, rows.get(model)?.cutOffRate];
  assert.deepEqual(rates('c'), [0, 1]);
  assert.deepEqual(rates('d'), [0, 0]);
  assert.deepEqual(rates('e'), [1, 0]);
  assert.deepEqual(rates('f'), [0, 0]);
});

test('a tie is between complete answers only', () => {
  const { ties, getHeadToHead } = summarize([
    vote('tie', [result('a'), result('b'), result('c', cutOff)]),
  ]);
  assert.equal(ties, 1);
  assert.equal(getHeadToHead('a', 'b')?.ties, 1);
  assert.equal(getHeadToHead('a', 'c'), undefined);
});

test('an old vote for an answer that was cut off does not count, for or against anyone', () => {
  const { rows, uncounted, total } = summarize([vote('c', [result('a'), result('c', cutOff)])]);
  assert.deepEqual([uncounted, total], [1, 1]);
  for (const model of ['a', 'c']) {
    const { wins, matches, rating, appearances } = rows.get(model)!;
    assert.deepEqual([wins, matches, rating, appearances], [0, 0, 1000, 0], model);
  }
});

test("a vote for a sample that was cut off does not count, though the model's other one is complete", () => {
  const results = [
    result('a', { columnId: '1', ...cutOff }),
    result('a', { columnId: '2' }),
    result('b', { columnId: '3' }),
  ];
  const uncounted = (winnerColumnId: string | undefined, hasIds = true) =>
    summarize([
      {
        ...vote('a', hasIds ? results : results.map(({ columnId: _, ...rest }) => rest)),
        winnerColumnId,
      },
    ]);
  for (const summary of [
    uncounted('1'),
    // Before column ids were saved with the results, and before they were saved at all.
    uncounted('1', false),
    uncounted(undefined, false),
  ]) {
    assert.equal(summary.uncounted, 1);
    assert.equal(summary.rows.get('a')?.wins, 0);
    assert.equal(summary.getHeadToHead('a', 'b'), undefined);
  }
  const { uncounted: none, rows } = uncounted('2');
  assert.deepEqual([none, rows.get('a')?.wins], [0, 1]);
});

test('an answer that never got its Python is no failure, though nothing came back', () => {
  const { rows } = summarize([
    vote('a', [
      result('a'),
      result('b'),
      result('c', { failed: true, pythonDidNotLoad: true, finishReason: undefined }),
      result('d', { finishReason: 'other' }),
    ]),
  ]);
  assert.equal(rows.get('c')?.failureRate, 0);
  assert.equal(rows.get('d')?.failureRate, 1);
});

test('a win over no other complete answer is saved but ranks nowhere', () => {
  const { rows, uncounted, tally } = summarize([vote('a', [result('a'), result('b', cutOff)])]);
  const { wins, appearances, rating, isRanked } = rows.get('a')!;
  assert.deepEqual([uncounted, wins, appearances, rating, isRanked], [1, 0, 0, 1000, true]);
  assert.equal(rows.get('b')?.isRanked, false);
  assert.deepEqual(
    tally.map(({ model }) => model),
    ['a', 'b']
  );

  const alone = run([column('a'), column('b', cutOff)], {
    winner: 'a',
    winnerColumnId: 'a',
    suite: suite(0),
  });
  assert.equal(isLoneWin(alone), true);
  const { models, unvotedRunIds, bests } = report([alone]);
  assert.deepEqual([models[0].wins, models[0].winRate], [0, undefined]);
  assert.deepEqual([unvotedRunIds, bests.wins], [[], undefined]);
});

test('a backup keeps how a voted answer ended, and takes votes from before that was saved', () => {
  const old = vote('a', [result('a'), result('b')]);
  const now = vote('a', [
    result('a', { columnId: '1' }),
    result('b', { stopped: true }),
    result('c', { pythonDidNotLoad: true }),
  ]);
  const read = (value: ICompareVote) =>
    compareVotesSection.parse(JSON.parse(JSON.stringify(value)), 1) as ICompareVote;
  assert.deepEqual(read(old), old);
  assert.deepEqual(read(now), now);
  assert.deepEqual(read(now).results.map(getVoteOutcome), ['complete', 'stopped', 'no-python']);
});

const suite = (index: number) => ({
  suiteId: 's',
  suiteName: 'Suite',
  suiteRunId: 'sr',
  index,
  total: 2,
});
const report = (runs: ICompareRun[]) =>
  buildSuiteReport(getSuiteExecutions(runs)[0], ({ costUsd }) =>
    costUsd === undefined ? undefined : { usd: costUsd, isEstimate: false }
  );

test('a suite ranks complete answers, and still adds up everything spent', () => {
  const { models, bests, prompts, voted, unvotedRunIds, totalCost } = report([
    run([column('a'), column('b', cutOff), column('c', { ttftMs: 200, totalMs: 1300 })], {
      id: '1',
      suite: suite(0),
      winner: 'a',
      winnerColumnId: 'a',
    }),
    // An older version let this cut-off answer win.
    run([column('a'), column('b', cutOff), column('c', { costUsd: 0.05 })], {
      id: '2',
      suite: suite(1),
      winner: 'b',
      winnerColumnId: 'b',
    }),
  ]);
  const b = models.find(({ model }) => model === 'b')!;
  const keyOf = (model: string) => models.find((entry) => entry.model === model)?.key;
  assert.deepEqual([b.wins, b.answered, b.cutOffs, b.failures], [0, 0, 2, 0]);
  assert.deepEqual([b.winRate, b.medianTtft, b.medianSpeed], [undefined, undefined, undefined]);
  assert.equal(b.totalCost?.usd, 0.002);
  assert.equal(totalCost?.usd.toFixed(3), '0.082');
  assert.equal(bests.cost, keyOf('a'));
  assert.equal(bests.ttft, keyOf('a'));
  assert.equal(prompts[0].cells[b.key].state, 'cut-off');
  assert.deepEqual([voted, unvotedRunIds], [1, ['2']]);
});

test('what a retry replaced is in what a suite spent, and not in who was cheapest', () => {
  const { models, bests, totalCost } = report([
    run([column('a', { replaced: [{ costUsd: 0.05 }] }), column('b', { costUsd: 0.02 })], {
      suite: suite(0),
    }),
  ]);
  const a = models.find(({ model }) => model === 'a')!;
  assert.equal(a.totalCost?.usd.toFixed(2), '0.06');
  assert.equal(totalCost?.usd.toFixed(2), '0.08');
  assert.equal(bests.cost, a.key);
});

test('a blind suite is not kept hidden by a prompt that nobody can vote on', () => {
  const unanswered = run([column('a', cutOff), column('b', { status: 'failed', content: '' })], {
    id: '1',
    suite: suite(0),
    blind: true,
  });
  const open = run([column('a'), column('b')], { id: '2', suite: suite(1), blind: true });
  assert.equal(report([unanswered, open]).isHidden, true);
  const judged = report([unanswered, { ...open, winner: 'a', winnerColumnId: 'a' }]);
  assert.equal(judged.isHidden, false);
  assert.deepEqual(judged.unvotedRunIds, []);
});

test('the CSV marks only the voted column, and says how each answer ended', () => {
  const samples = [column('a', { id: '1', sample: 1 }), column('a', { id: '2', sample: 2 })];
  const read = (saved: ICompareRun) => {
    const [header, ...rows] = buildRunsCsv([saved], () => undefined)
      .split('\r\n')
      .map((line) => line.replaceAll('"', '').split(','));
    return rows.map((cells) => [
      cells[header.indexOf('is_winner')],
      cells[header.indexOf('outcome')],
    ]);
  };
  assert.deepEqual(read(run(samples, { winner: 'a', winnerColumnId: '2' })), [
    ['false', 'complete'],
    ['true', 'complete'],
  ]);
  const [first, second] = samples;
  assert.deepEqual(read(run([{ ...first, ...cutOff }, second], { winner: 'a' })), [
    ['false', 'cut-off'],
    ['false', 'complete'],
  ]);
});

test('a hidden model is not named by its error', () => {
  const error = 'OpenAI is limiting requests. Wait a moment, then retry.';
  assert.equal(describeCompareError(error, false), error);
  assert.doesNotMatch(describeCompareError(error, true), /OpenAI/);
  assert.equal(describeCompareError(EMPTY_RESPONSE, true), EMPTY_RESPONSE);
});
