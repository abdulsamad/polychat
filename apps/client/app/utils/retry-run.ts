import type { IMessage } from '@/store';

/**
 * The prompt Retry (or Send) starts from, and the prompts never sent that follow it. That is the
 * latest sent prompt when its request failed, was cut off or never went out; when a closed page
 * left several prompts not sent, the first of them, or the failed or cut-off prompt just before
 * them. Prompts still waiting in the queue (`queuedRequestIds`) don't count.
 */
export const getRetryRun = (
  messages: readonly IMessage[],
  queuedRequestIds: ReadonlySet<string>
) => {
  const prompts = messages.filter(
    ({ role, metadata }) => role === 'user' && !queuedRequestIds.has(metadata.requestId ?? '')
  );
  const stateAt = (index: number) => prompts[index]?.metadata.requestState;
  let first = prompts.length - 1;
  while (stateAt(first) === 'unsent' && stateAt(first - 1) === 'unsent') first -= 1;
  if (
    stateAt(first) === 'unsent' &&
    (stateAt(first - 1) === 'failed' || stateAt(first - 1) === 'interrupted')
  ) {
    first -= 1;
  }
  const state = stateAt(first);
  return state === 'failed' || state === 'interrupted' || state === 'unsent'
    ? { retryableMessage: prompts[first], unsentAfter: prompts.slice(first + 1) }
    : { retryableMessage: undefined, unsentAfter: [] };
};
