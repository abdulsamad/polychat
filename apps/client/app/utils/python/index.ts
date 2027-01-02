import { describeLoadError } from './load-errors';
import type { PythonResult } from './results';
import type { PythonRequest } from './runner';

/** The runner and everything it needs load with the first piece of code, never with the chat. */
let runner: Promise<typeof import('./runner')> | undefined;

/**
 * Python for one reply. Call `end` however the reply ends: until then it keeps its place, and
 * other replies may be waiting for one.
 */
export const startPythonReply = (
  request: Pick<PythonRequest, 'threadId' | 'isCompare' | 'files' | 'signal'>
) => {
  const replyId = crypto.randomUUID();
  let isEnded = false;
  return {
    run: async (
      code: string,
      onProgress: PythonRequest['onProgress'],
      earlier?: string[]
    ): Promise<PythonResult> => {
      runner ??= import('./runner');
      const loaded = await runner.catch(() => {
        // Tried again next time. An app updated since this tab opened no longer has the old file.
        runner = undefined;
        throw new Error(
          describeLoadError(
            'Python',
            "Python couldn't be loaded. Check your connection, or reload the page, and try again."
          )
        );
      });
      if (isEnded) throw new Error('Python was closed.');
      loaded.setPythonChat(openThread);
      return loaded.runPython({ ...request, replyId, code, earlier, onProgress });
    },
    end: () => {
      isEnded = true;
      void runner?.then(
        (loaded) => loaded.endPythonReply(replyId),
        () => undefined
      );
    },
  };
};

let openThread: string | undefined;

export const setPythonChat = (threadId?: string) => {
  openThread = threadId;
  void runner?.then(
    (loaded) => loaded.setPythonChat(threadId),
    () => undefined
  );
};
