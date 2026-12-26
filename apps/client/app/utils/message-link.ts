import type { Location, NavigateOptions, To } from 'react-router';

import type { SearchSnippet } from '@/utils/thread-search';

/** What a search found in the message. It is chat text, so it goes in history state, not the address. */
export interface FoundText {
  snippet: SearchSnippet;
  query: string;
}

type LinkLocation = Pick<Location, 'pathname' | 'search' | 'hash' | 'state'>;

const MESSAGE_PARAM = 'm';

/** Opens a chat at one of its messages. */
export const getMessageLink = (chatId: string, messageId: string, found?: FoundText) => ({
  to: { pathname: `/${chatId}`, search: `?${new URLSearchParams({ [MESSAGE_PARAM]: messageId })}` },
  state: found ? { found } : undefined,
});

/** The message an address names, which may not exist. */
export const readLinkedMessage = (search: string) => new URLSearchParams(search).get(MESSAGE_PARAM);

/** The same address once it was used, so a reload or Back doesn't jump again. */
export const withoutLinkedMessage = ({
  pathname,
  search,
  hash,
  state,
}: LinkLocation): { to: To; options: NavigateOptions } => {
  const params = new URLSearchParams(search);
  params.delete(MESSAGE_PARAM);
  const { found: _found, ...rest } = state ?? {};
  return {
    to: { pathname, search: params.toString(), hash },
    options: {
      replace: true,
      state: Object.keys(rest).length ? rest : null,
      preventScrollReset: true,
    },
  };
};
