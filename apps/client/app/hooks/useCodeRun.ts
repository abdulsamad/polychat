import { useEffect, useRef, useState } from 'react';
import type { PythonProgress } from 'utils';

import type { CodeRunSource } from '@/components/Message/code-run';
import { startPythonReply } from '@/utils/python';
import type { PythonResult } from '@/utils/python/results';
import type { FinishedRun } from '@/utils/saved-reports/choose';

export interface CodeRunOutcome {
  result: PythonResult;
  fileNames: string[];
  /** Files this browser no longer has, by the names the code knows them by. */
  missingNames: string[];
  /** Names of the earlier blocks that ran first, in order. */
  earlierNames: string[];
  earlierFailures: { name: string; error: string }[];
  /** All of them as they ran, for keeping them as steps. */
  runs: FinishedRun[];
}

export interface PythonBlock {
  name: string;
  code: string;
}

export type CodeRunState =
  | { status: 'idle' | 'stopped' }
  /** The last outcome stays while the code runs again, so the page keeps its height. */
  | { status: 'running'; progress: PythonProgress; previous?: CodeRunOutcome }
  | { status: 'done'; outcome: CodeRunOutcome }
  | { status: 'unavailable'; error: string };

/** Runs a reply's Python when the person asks. Results live only as long as the block is shown. */
const useCodeRun = (
  { name, code }: PythonBlock,
  source: CodeRunSource | null,
  earlier: readonly PythonBlock[] = []
) => {
  const [state, setState] = useState<CodeRunState>({ status: 'idle' });
  const stopRef = useRef<(() => void) | undefined>(undefined);

  useEffect(() => () => stopRef.current?.(), []);

  const run = async () => {
    if (!source || stopRef.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    let python: ReturnType<typeof startPythonReply> | undefined;
    // Ended at once: one still waiting for its turn would otherwise hold on to it.
    const stop = () => {
      controller.abort();
      python?.end();
      stopRef.current = undefined;
    };
    stopRef.current = stop;
    const previous = state.status === 'done' ? state.outcome : undefined;
    const showProgress = (progress: PythonProgress) =>
      setState({ status: 'running', progress, previous });
    showProgress({ phase: 'starting' });
    try {
      const { files, missing } = await source.getFiles();
      if (signal.aborted) return;
      const { threadId, isCompare } = source;
      python = startPythonReply({ threadId, isCompare, files, signal });
      const result = await python.run(
        code,
        (progress) => {
          if (!signal.aborted) showProgress(progress);
        },
        earlier.map((block) => block.code)
      );
      if (!signal.aborted) {
        const names = earlier.slice(0, result.earlier ?? 0).map((block) => block.name);
        // Python numbers what it runs, which would read as the name of another block.
        const nameBlocks = (error: string) =>
          error.replace(/"run-(\d+)\.py"/g, (whole, number) => {
            const found = [...names, name][number - 1];
            return found ? `"${found}"` : whole;
          });
        setState({
          status: 'done',
          outcome: {
            result: { ...result, ...(result.error && { error: nameBlocks(result.error) }) },
            earlierNames: names,
            earlierFailures: (result.earlierFailures ?? []).flatMap(({ at, error }) =>
              names[at] ? [{ name: names[at], error: nameBlocks(error) }] : []
            ),
            fileNames: files.map(({ name }) => name),
            missingNames: missing,
            runs: [
              ...earlier.slice(0, names.length).map((block, index): FinishedRun => {
                const failure = result.earlierFailures?.find(({ at }) => at === index);
                return failure
                  ? { code: block.code, status: 'failed', error: failure.error }
                  : { code: block.code, status: 'done' };
              }),
              { code, status: result.error ? 'failed' : 'done', ...result },
            ],
          },
        });
      }
    } catch (error) {
      if (!signal.aborted) {
        const message = error instanceof Error ? error.message : 'Python could not run.';
        setState({ status: 'unavailable', error: message });
      }
    } finally {
      if (stopRef.current === stop) stop();
    }
  };

  const stop = () => {
    if (!stopRef.current) return;
    stopRef.current();
    setState({ status: 'stopped' });
  };

  return { state, run, stop };
};

export default useCodeRun;
