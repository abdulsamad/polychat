import { answerParquet, type ParquetRequest } from './answer';

/** Answers like parquet-worker.ts, on this thread. */
class ParquetWorker {
  onmessage?: (event: { data: unknown }) => void;
  onerror?: () => void;
  postMessage(request: ParquetRequest) {
    if (parquetWorker.isBroken) queueMicrotask(() => this.onerror?.());
    else void answerParquet(request).then((data) => this.onmessage?.({ data }));
  }
  terminate() {
    this.onmessage = undefined;
  }
}

export const parquetWorker = { isBroken: false };

export const useParquetWorker = () => Object.assign(globalThis, { Worker: ParquetWorker });
