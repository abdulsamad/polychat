/*
 * Runs checks in the browser, one at a time, each in a worker of its own that is ended afterwards.
 * Results are kept with the attachment in memory only: never in the chat, in storage or in a log.
 */
import type { ImageAttachment } from 'utils';

import { isTouchDevice } from '@/utils';
import { DemoFileError } from '@/utils/demo-files';
import { createParquetWorker } from '@/utils/parquet';
import { isDataFile, isParquet, isSpreadsheet } from '@/utils/python/chat-files';
import { isPointer, readStoredFile } from '@/utils/stored-files';
import { getMaxBytes } from './limits';
import type { DataCheckFailure, DataCheckRequest, DataCheckResult } from './types';

/** Bigger files wait to be asked for, so attaching one costs a phone nothing. */
const MAX_UNASKED_BYTES = 5 * 1024 * 1024;
const TIME_LIMIT_MS = 30_000;

export type DataCheckState =
  { status: 'waiting' | 'checking' | 'stopped' } | { status: 'done'; result: DataCheckResult };

/** The table that opens first is kept under no number. */
type States = ReadonlyMap<number | undefined, DataCheckState>;

const none: States = new Map();
const checks = new WeakMap<ImageAttachment, States>();
const listeners = new Set<() => void>();

interface Job {
  attachment: ImageAttachment;
  table?: number;
}
let queue: Job[] = [];
/** One for each view that shows a check, so closing one of two doesn't stop it. */
let waiting: Job[] = [];
let running: (Job & { end: () => void }) | undefined;

export const subscribeToDataChecks = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getDataChecks = (attachment?: ImageAttachment): States =>
  (attachment && checks.get(attachment)) || none;

const setState = ({ attachment, table }: Job, state?: DataCheckState) => {
  const states = new Map(checks.get(attachment));
  if (state) states.set(table, state);
  else states.delete(table);
  checks.set(attachment, states);
  for (const listener of listeners) listener();
};

const isSame = (a: Job, b: Job) => a.attachment === b.attachment && a.table === b.table;

export const canCheckData = (attachment: ImageAttachment) =>
  isDataFile(attachment) && (attachment.dataUrl.startsWith('data:') || isPointer(attachment));

export const isCheckedUnasked = (attachment: ImageAttachment) =>
  canCheckData(attachment) && attachment.size <= MAX_UNASKED_BYTES;

const createRequest = (
  attachment: ImageAttachment,
  file: Blob | string,
  table?: number
): DataCheckRequest | undefined => {
  const { mediaType } = attachment;
  const kind = isSpreadsheet(attachment)
    ? 'xlsx'
    : isParquet(attachment)
      ? 'parquet'
      : mediaType === 'text/csv'
        ? 'csv'
        : 'json';
  const isTouch = isTouchDevice();
  const maxBytes = getMaxBytes(isTouch);
  const start = typeof file === 'string' ? file.indexOf(',') + 1 : 0;
  const size =
    typeof file === 'string'
      ? Math.floor(((file.length - start) * 3) / 4) - /=*$/.exec(file.slice(-2))![0].length
      : file.size;
  // The limits of these are on what is unpacked.
  if (size <= maxBytes || kind === 'xlsx' || kind === 'parquet')
    return { kind, file, size, table, isTouch };
  const end = typeof file === 'string' ? start + Math.floor(maxBytes / 3) * 4 : maxBytes;
  return kind === 'csv' ? { kind, file: file.slice(0, end), size } : undefined;
};

const runNext = () => {
  if (running) return;
  const job = queue.shift();
  if (!job) return;

  let worker: Worker | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const end = () => {
    clearTimeout(timer);
    worker?.terminate();
    running = undefined;
    // After whatever ended it has set its state.
    queueMicrotask(runNext);
  };
  running = { ...job, end };
  const finish = (result: DataCheckResult) => {
    if (running?.end !== end) return;
    end();
    setState(job, { status: 'done', result });
  };

  const check = (file: Blob | string | null) => {
    if (running?.end !== end) return;
    if (!file) return finish({ failure: 'missing' });
    const request = createRequest(job.attachment, file, job.table);
    if (!request) return finish({ failure: 'too-big' });
    setState(job, { status: 'checking' });
    try {
      worker =
        request.kind === 'parquet'
          ? createParquetWorker()
          : new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<DataCheckResult>) => finish(data);
      // The app may have been updated since this tab opened, or the browser is out of memory.
      worker.onerror = () => finish({ failure: 'unavailable' });
      timer = setTimeout(() => finish({ failure: 'too-slow' }), TIME_LIMIT_MS);
      worker.postMessage(request);
    } catch {
      finish({ failure: 'unavailable' });
    }
  };
  if (!isPointer(job.attachment)) return check(job.attachment.dataUrl);
  setState(job, { status: 'checking' });
  readStoredFile(job.attachment).then(check, (error: unknown) =>
    finish({ failure: error instanceof DemoFileError ? 'not-loaded' : 'unavailable' })
  );
};

const canTryAgain = (failure: DataCheckFailure) =>
  failure === 'unavailable' || failure === 'not-loaded';

/** Checks a file unless that is done already. One that someone is looking at goes first. */
export const requestDataCheck = (job: Job, isWaitedFor = false) => {
  const state = checks.get(job.attachment)?.get(job.table);
  if (state?.status === 'done' && !('failure' in state.result && canTryAgain(state.result.failure)))
    return;
  if (state?.status === 'checking' || !canCheckData(job.attachment)) return;
  if (state?.status === 'stopped' && !isWaitedFor) return;
  queue = queue.filter((other) => !isSame(other, job));
  if (isWaitedFor) queue.unshift(job);
  else queue.push(job);
  setState(job, { status: 'waiting' });
  // Not in the middle of a render or of attaching the file.
  setTimeout(runNext);
};

const stop = (job: Job, state?: DataCheckState) => {
  const status = checks.get(job.attachment)?.get(job.table)?.status;
  if (status !== 'waiting' && status !== 'checking') return;
  queue = queue.filter((other) => !isSame(other, job));
  if (running && isSame(running, job)) running.end();
  setState(job, state);
};

/** Stops a check because someone asked, so it doesn't start again by itself. */
export const stopDataCheck = (job: Job) => stop(job, { status: 'stopped' });

/** Checks a file for as long as something waits for it: call the function this returns to leave. */
export const waitForDataCheck = (job: Job, isWaitedFor = false) => {
  waiting.push(job);
  requestDataCheck(job, isWaitedFor);
  return () => {
    waiting = waiting.filter((other) => other !== job);
    if (!waiting.some((other) => isSame(other, job))) stop(job);
  };
};
