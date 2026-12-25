import { useEffect, useRef, useState } from 'react';
import type { ImageAttachment, PythonProgress } from 'utils';

import useScreenWakeLock, { REPLY_AWAKE_LIMIT_MS } from '@/hooks/useScreenWakeLock';
import { startPythonReply } from '@/utils/python';
import type { RunCode } from '@/utils/saved-reports/run';

type PythonWork<T> =
  | { status: 'idle' | 'stopped' }
  | { status: 'running'; at: number; progress: PythonProgress }
  | { status: 'finished'; result: T }
  | { status: 'failed'; error: unknown };

/** Work done in one new Python of its own, started only by a press. Nothing of it is stored. */
export const usePythonWork = <T>() => {
  const [state, setState] = useState<PythonWork<T>>({ status: 'idle' });
  const stopRef = useRef<(() => void) | undefined>(undefined);
  useScreenWakeLock(state.status === 'running', REPLY_AWAKE_LIMIT_MS);

  useEffect(() => () => stopRef.current?.(), []);

  /** Resolves with the result, or with nothing when it was stopped or failed. */
  const start = async (
    files: readonly Pick<ImageAttachment, 'name' | 'dataUrl' | 'size'>[],
    work: (run: RunCode, signal: AbortSignal) => Promise<T>
  ) => {
    if (stopRef.current) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    const python = startPythonReply({
      files: files.map(({ name, dataUrl, size }) => ({ name, dataUrl, size })),
      signal,
    });
    // Ended at once: one still waiting for its turn would otherwise hold on to it.
    const stop = () => {
      controller.abort();
      python.end();
      stopRef.current = undefined;
    };
    stopRef.current = stop;
    setState({ status: 'running', at: 0, progress: { phase: 'starting' } });
    try {
      const result = await work(
        (code, at) =>
          python.run(code, (progress) => {
            if (!signal.aborted) setState({ status: 'running', at, progress });
          }),
        signal
      );
      if (signal.aborted) return undefined;
      setState({ status: 'finished', result });
      return result;
    } catch (error) {
      if (!signal.aborted) setState({ status: 'failed', error });
      return undefined;
    } finally {
      if (stopRef.current === stop) stop();
    }
  };

  const end = (status: 'idle' | 'stopped') => {
    stopRef.current?.();
    setState({ status });
  };

  return { state, start, stop: () => end('stopped'), reset: () => end('idle') };
};
