import type { PythonResult } from './results';
import type { PythonRequest } from './runner';

/** The runner and everything it needs load with the first piece of code, never with the chat. */
let runner: Promise<typeof import('./runner')> | undefined;

export const runPython = async (request: PythonRequest): Promise<PythonResult> => {
  runner ??= import('./runner');
  const loaded = await runner.catch(() => {
    // Tried again next time. An app updated since this tab opened no longer has the old file.
    runner = undefined;
    throw new Error("Python couldn't be loaded. Reload the page and try again.");
  });
  return loaded.runPython(request);
};

/** Closes the Python of a reply that ended, and readies one for the open chat's next reply. */
export const settlePython = (activeReplyId?: string, openThreadId?: string) => {
  void runner?.then(
    (loaded) => loaded.settlePython(activeReplyId, openThreadId),
    () => undefined
  );
};
