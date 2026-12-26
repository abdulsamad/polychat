/* Parquet files on the page. What reads them is large and loads only with the worker. */
import { isTouchDevice } from '@/utils';
import type { ParquetPreviewRequest, ParquetPreviewResult } from './answer';
import type { ParquetProblem } from './errors';
import type { ParquetPreview } from './preview';

/** Enough for the largest file on a slow phone. A crafted one could go on forever. */
const TIME_LIMIT_MS = 20_000;

export const createParquetWorker = () =>
  new Worker(new URL('./parquet-worker.ts', import.meta.url), { type: 'module' });

export class ParquetFileError extends Error {
  constructor(readonly problem: ParquetProblem | 'too-slow' | 'unavailable') {
    super(problem);
  }

  /** Or else it may be fine, but couldn't be looked at here. */
  get isFileAtFault() {
    return !['too-big', 'too-slow', 'unavailable'].includes(this.problem);
  }
}

/** The start of a file as text. Rejects with why it can't be read. */
export const readParquetStart = (file: Blob | string, maxChars: number) =>
  new Promise<ParquetPreview>((resolve, reject) => {
    let worker: Worker | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = () => {
      clearTimeout(timer);
      worker?.terminate();
    };
    const fail = (problem: ParquetFileError['problem']) => {
      end();
      reject(new ParquetFileError(problem));
    };
    const request: ParquetPreviewRequest = {
      kind: 'parquet-preview',
      file,
      maxChars,
      isTouch: isTouchDevice(),
    };
    try {
      worker = createParquetWorker();
      worker.onmessage = ({ data }: MessageEvent<ParquetPreviewResult>) => {
        if ('failure' in data) return fail(data.failure);
        end();
        resolve(data.preview);
      };
      // The app may have been updated since this tab opened, or the browser is out of memory.
      worker.onerror = () => fail('unavailable');
      timer = setTimeout(() => fail('too-slow'), TIME_LIMIT_MS);
      worker.postMessage(request);
    } catch {
      fail('unavailable');
    }
  });
