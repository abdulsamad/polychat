import { isOffline } from '@/utils/connection';

/**
 * Why Python, or a library, isn't here. A model's run keeps it with the chat, so it is worded to be
 * true later too. Offline a reload can't help, and ends incognito chats and keys used without saving.
 */
export const describeLoadError = (what: string, otherwise: string) =>
  isOffline()
    ? `You were offline, so ${what} couldn't be downloaded and the code didn't run. Try again once you're online. After that, it also works offline.`
    : otherwise;
