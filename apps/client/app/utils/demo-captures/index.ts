import type { IMessage } from '@/store';

/**
 * A chat captured in the app from a real model, word for word: what the app stored, without ids and
 * times. Python's code, output and charts are data here, so opening the chat runs nothing.
 */
export interface DemoCapture {
  /** Stands in until the chat is captured. `demo-threads.test.ts` fails on it, so it can't ship. */
  isPlaceholder?: true;
  messages: readonly (Pick<IMessage, 'role' | 'content'> &
    Partial<
      Pick<
        IMessage,
        'imageAttachments' | 'fileAttachments' | 'pythonRuns' | 'reasoning' | 'arePicturesLeftOut'
      >
    > & { metadata?: Pick<IMessage['metadata'], 'usage' | 'timing' | 'firstInputTokens'> })[];
}
