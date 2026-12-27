import type { enabledModelsType } from 'utils';

import type { IMessage, IThreadSettings } from '@/store';

/** The settings a model switch changes, which come back with the reply they were used for. */
export type ReplySettings = Pick<
  IThreadSettings<enabledModelsType>,
  'model' | 'modelProvider' | 'modelType' | 'modelConfig'
>;

/** The other version of a chat's last answer: the one Regenerate replaced, or the newer one. */
export interface PreviousReply {
  /** The prompt and what followed it, as they were. */
  messages: IMessage[];
  /** The chat's settings when these messages were the ones shown. */
  settings: ReplySettings;
  /** The prompt the version shown now starts at. */
  shownFrom: IMessage['id'];
  shownSettings: ReplySettings;
  /** These messages are the newer version: the earlier one is shown. */
  isNewer: boolean;
}

/** What a regeneration took the place of, so cancelling it while it waits puts everything back. */
export interface ReplacedAnswer {
  messages: IMessage[];
  settings: ReplySettings;
  previous?: PreviousReply;
}

export const toReplySettings = ({
  model,
  modelProvider,
  modelType,
  modelConfig,
}: ReplySettings): ReplySettings => ({
  model,
  modelProvider,
  modelType,
  modelConfig,
});

/** With `searchAllowedIn` as given: it is the person's word on the files, not part of a reply. */
const withSearchAllowedIn = (settings: ReplySettings, allowedIn?: string): ReplySettings => {
  const { searchAllowedIn: _own, ...modelConfig } = settings.modelConfig;
  return {
    ...toReplySettings(settings),
    modelConfig: { ...modelConfig, ...(allowedIn && { searchAllowedIn: allowedIn }) },
  };
};

// Settings are plain data, but a chat loaded again from storage holds a copy of them.
export const isSameSettings = (a: ReplySettings, b: ReplySettings) =>
  JSON.stringify(withSearchAllowedIn(a)) === JSON.stringify(withSearchAllowedIn(b));

/**
 * Puts a reply's settings back. The person's latest answer on searching beside a project's files
 * stays, or a yes they took back would return with an old reply.
 */
export const restoreReplySettings = (
  current: IThreadSettings<enabledModelsType>,
  earlier: ReplySettings
): IThreadSettings<enabledModelsType> => ({
  ...current,
  ...withSearchAllowedIn(earlier, current.modelConfig.searchAllowedIn),
});

const hasOutput = (message: IMessage) =>
  message.role === 'assistant' &&
  (message.type === 'video_url'
    ? message.video_url.status !== 'failed' &&
      Boolean(message.video_url.url || message.video_url.jobId)
    : message.type === 'image_url' ||
      Boolean(
        message.content.trim() ||
        message.reasoning ||
        message.fileAttachments?.length ||
        message.foundImages?.length ||
        message.pythonRuns?.length
      ));

/** Whether a version of the answer holds a reply worth going back to. */
const hasReply = (messages: readonly IMessage[]) => messages.some(hasOutput);

const hasFinishedReply = (messages: readonly IMessage[]) =>
  messages.some(
    (message) => hasOutput(message) && !message.metadata.cancelled && !message.metadata.requestState
  );

/** Whether the version shown is still the end of the chat: nothing was asked after it. */
export const isPreviousReplyCurrent = (
  previous: PreviousReply | undefined,
  messages: readonly IMessage[]
): previous is PreviousReply =>
  Boolean(previous) && messages.findLast(({ role }) => role === 'user')?.id === previous?.shownFrom;

/**
 * What to keep when the chat's last answer, `replaced`, is asked for again by the prompt
 * `shownFrom`. A reply that failed or was stopped doesn't push out the good one kept before it, so
 * retrying never loses it.
 */
export const keepReplacedReply = (
  current: PreviousReply | undefined,
  replaced: IMessage[],
  settings: ReplySettings,
  shownFrom: IMessage['id'],
  shownSettings: ReplySettings
): PreviousReply | undefined => {
  if (current?.shownFrom === replaced[0]?.id && current && !hasFinishedReply(replaced)) {
    return { ...current, shownFrom, shownSettings, isNewer: false };
  }
  return hasReply(replaced)
    ? { messages: replaced, settings, shownFrom, shownSettings, isNewer: false }
    : undefined;
};

/**
 * Shows the kept version in place of the one shown, which is kept instead if it has a reply. The
 * chat's settings go back too, unless they were changed since.
 */
export const swapPreviousReply = (
  previous: PreviousReply,
  messages: readonly IMessage[],
  settings: IThreadSettings<enabledModelsType>
) => {
  const at = messages.findIndex(({ id }) => id === previous.shownFrom);
  const shown = at === -1 ? [] : messages.slice(at);
  return {
    messages: [...(at === -1 ? messages : messages.slice(0, at)), ...previous.messages],
    settings: isSameSettings(settings, previous.shownSettings)
      ? restoreReplySettings(settings, previous.settings)
      : settings,
    previous: hasReply(shown)
      ? {
          messages: shown,
          settings: previous.shownSettings,
          shownFrom: previous.messages[0].id,
          shownSettings: previous.settings,
          isNewer: !previous.isNewer,
        }
      : undefined,
  };
};
