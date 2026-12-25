import { createContext } from 'react';

import type { PythonFile } from '@/utils/python/chat-files';

export interface CodeRunSource {
  /** The open chat, whose next run gets a Python started ahead. Compare has none. */
  threadId?: string;
  /** Read when Run is pressed, so files attached later are there too. */
  getFiles: () => PythonFile[];
  /** The conversation had files, but History kept only their names. */
  areFilesGone?: boolean;
  /** Puts a result in the composer, so the model can see it. False when there is no composer. */
  addToMessage?: (text: string) => boolean;
  /** Whether Python that worked on a data file can be kept to run on another one. */
  canSaveReport?: boolean;
}

/** Set where the Python in a reply can be run. Without it, code blocks have no Run button. */
export const CodeRunContext = createContext<CodeRunSource | null>(null);
