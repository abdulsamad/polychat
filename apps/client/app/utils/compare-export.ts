import {
  getAnswerOutcome,
  getWinnerColumn,
  replacedAnswers,
  runCost,
  thinkingMs,
  tokensPerSecond,
  wordCount,
  type ResultCost,
} from './compare-metrics';
import { csvCell } from './csv';
import type { ICompareRun, ICompareRunColumn } from './storage';
import { withRunPictures } from './stored-files';

const downloadText = (content: string, filename: string, type: string) => {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const today = () => new Date().toISOString().slice(0, 10);

export const exportRunsJson = async (runs: readonly ICompareRun[]) =>
  downloadText(
    JSON.stringify(await withRunPictures(runs), null, 2),
    `polychat-compare-runs-${today()}.json`,
    'application/json;charset=utf-8'
  );

/** One row per model answer, so results load straight into a spreadsheet pivot. */
export const buildRunsCsv = (
  runs: readonly ICompareRun[],
  costOf: (column: ICompareRunColumn) => ResultCost | undefined
) => {
  const header = [
    'run_id',
    'run_date',
    'prompt',
    'model',
    'provider',
    'served_model',
    'status',
    'is_winner',
    'run_winner',
    'blind',
    'first_token_ms',
    'total_ms',
    'thinking_ms',
    'tokens_per_second',
    'input_tokens',
    'output_tokens',
    'reasoning_tokens',
    'cached_input_tokens',
    'cost_usd',
    'cost_is_estimate',
    'finish_reason',
    'words',
    'score_correctness',
    'score_clarity',
    'score_conciseness',
    'temperature',
    'max_tokens',
    'profile',
    'sample',
    'turn',
    'parent_run_id',
    'suite_name',
    'suite_run_id',
    'suite_prompt_number',
    // Appended last, so files read by column position keep their layout.
    'output_type',
    'python_runs',
    'outcome',
    'replaced_cost_usd',
  ];
  const rows = runs.flatMap((run) => {
    const winnerColumnId = getWinnerColumn(run)?.id;
    return run.columns.map((column) => {
      const cost = costOf(column);
      const speed = tokensPerSecond(column);
      return [
        run.id,
        new Date(run.timestamp).toISOString(),
        run.prompt,
        column.model,
        column.provider,
        column.servedModelId,
        column.status,
        column.id === winnerColumnId,
        run.winner ?? undefined,
        Boolean(run.blind),
        column.ttftMs,
        column.totalMs,
        thinkingMs(column),
        speed === undefined ? undefined : Number(speed.toFixed(2)),
        column.usage?.inputTokens,
        column.usage?.outputTokens,
        column.usage?.reasoningTokens,
        column.usage?.cachedInputTokens,
        cost?.usd,
        cost?.isEstimate,
        column.finishReason,
        wordCount(column.content),
        column.rubric?.correctness,
        column.rubric?.clarity,
        column.rubric?.conciseness,
        column.settings?.temperature,
        column.settings?.maxTokens === null ? 'No limit' : column.settings?.maxTokens,
        column.settings?.profile,
        column.sample,
        (column.history?.length ?? 0) + 1,
        run.parentRunId,
        run.suite?.suiteName,
        run.suite?.suiteRunId,
        run.suite ? run.suite.index + 1 : undefined,
        run.outputType ?? 'text',
        column.pythonRuns?.length ?? 0,
        getAnswerOutcome(column),
        runCost(replacedAnswers(column), costOf)?.usd,
      ]
        .map(csvCell)
        .join(',');
    });
  });

  return [header.join(','), ...rows].join('\r\n');
};

export const exportRunsCsv = (...args: Parameters<typeof buildRunsCsv>) =>
  downloadText(
    buildRunsCsv(...args),
    `polychat-compare-runs-${today()}.csv`,
    'text/csv;charset=utf-8'
  );
