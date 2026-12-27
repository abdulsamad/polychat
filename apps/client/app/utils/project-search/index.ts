import type { FoundPassage, SearchRequest } from './passages';

const TIME_LIMIT_MS = 30_000;

/** Runs a search in a worker of its own, which ends with the signal. Rejects when it can't. */
export const searchPassages = (request: SearchRequest, signal?: AbortSignal) =>
  new Promise<FoundPassage[]>((resolve, reject) => {
    signal?.throwIfAborted();
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const end = () => {
      clearTimeout(timer);
      worker.terminate();
      signal?.removeEventListener('abort', stop);
    };
    const fail = (error: unknown) => {
      end();
      reject(error);
    };
    const stop = () => fail(signal?.reason);
    const timer = setTimeout(() => fail(new Error('The search took too long.')), TIME_LIMIT_MS);
    signal?.addEventListener('abort', stop);
    worker.onmessage = ({ data }: MessageEvent<FoundPassage[]>) => {
      end();
      resolve(data);
    };
    // The app may have been updated since this tab opened, or the browser is out of memory.
    worker.onerror = () => fail(new Error("The search couldn't run."));
    worker.postMessage(request);
  });
