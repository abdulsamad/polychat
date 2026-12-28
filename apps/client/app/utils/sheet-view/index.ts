/*
 * Opens a workbook to be looked at, in a worker of its own for as long as it is open. Nothing of it
 * is kept afterwards.
 */
import type { ImageAttachment } from 'utils';

import { isTouchDevice } from '@/utils';
import { cutFile, getMaxBytes } from '@/utils/data-check/limits';
import { DemoFileError } from '@/utils/demo-files';
import { isCsv } from '@/utils/python/chat-files';
import { isPointer, readStoredFile } from '@/utils/stored-files';
import type { SheetAnswer, SheetRequest } from './types';

export type * from './types';

const TIME_LIMIT_MS = 30_000;

export interface OpenSheets {
  /** The sheet at that place, or the one that opens first. */
  read: (at?: number) => Promise<SheetAnswer>;
  close: () => void;
}

export const openSheets = (attachment: ImageAttachment): OpenSheets => {
  let worker: Worker | undefined;
  let isClosed = false;
  let lastId = 0;
  const waiting = new Map<number, (answer: SheetAnswer) => void>();
  /** Ends the worker, and with it all that was asked of it. */
  const fail = (problem: 'too-slow' | 'unavailable') => {
    worker?.terminate();
    worker = undefined;
    for (const finish of [...waiting.values()]) finish({ problem });
  };
  const close = () => {
    isClosed = true;
    fail('unavailable');
  };

  const ask = (request: Omit<SheetRequest, 'id'>) =>
    new Promise<SheetAnswer>((resolve) => {
      lastId += 1;
      const id = lastId;
      const timer = setTimeout(() => fail('too-slow'), TIME_LIMIT_MS);
      waiting.set(id, (answer) => {
        clearTimeout(timer);
        waiting.delete(id);
        resolve(answer);
      });
      try {
        if (!worker) {
          worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
          worker.onmessage = ({ data }: MessageEvent<{ id: number; answer: SheetAnswer }>) =>
            waiting.get(data.id)?.(data.answer);
          // The app may have been updated since this tab opened, or the browser is out of memory.
          worker.onerror = () => fail('unavailable');
        }
        worker.postMessage({ ...request, id });
      } catch {
        fail('unavailable');
      }
    });

  const read = async (at?: number): Promise<SheetAnswer> => {
    const request = { at, isTouch: isTouchDevice() };
    if (worker) return ask(request);
    try {
      const file = isPointer(attachment) ? await readStoredFile(attachment) : attachment.dataUrl;
      if (!file) return { problem: 'missing' };
      if (isClosed) return { problem: 'unavailable' };
      if (!isCsv(attachment)) return await ask({ ...request, file });
      const cut = cutFile(file, getMaxBytes(request.isTouch));
      return await ask({ ...request, ...cut, isCsv: true });
    } catch (error) {
      return { problem: error instanceof DemoFileError ? 'not-loaded' : 'unavailable' };
    }
  };
  return { read, close };
};
