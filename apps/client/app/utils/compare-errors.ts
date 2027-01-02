import { REPLY_IDLE_MESSAGE } from './reply-stream';
import { VIDEO_REQUEST_LOST } from './video-jobs';

export const CONNECTION_CLOSED = 'Connection closed while waiting for the response.';
export const EMPTY_RESPONSE = 'The model returned an empty response.';

const ownMessages = new Set([
  CONNECTION_CLOSED,
  EMPTY_RESPONSE,
  REPLY_IDLE_MESSAGE,
  VIDEO_REQUEST_LOST,
]);

/**
 * An error as a pane may show it: until a blind run is revealed, only the app's own words, which
 * name no one. It goes under a heading that already says the request failed.
 */
export const describeCompareError = (error: string, isIdentityHidden: boolean, canVote = true) => {
  if (!isIdentityHidden || ownMessages.has(error)) return error;
  return canVote
    ? 'The reason could name the model, so it shows after you vote.'
    : 'The reason could name the model. Turn Blind off to reveal it.';
};
