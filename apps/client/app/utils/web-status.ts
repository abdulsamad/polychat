import type { ChatStreamPart } from 'utils';

import type { IMessage } from '@/store';

export interface WebStatus {
  shown?: IMessage['webActivity'];
  /** It searched or read, and nothing else has begun since. */
  hasResults: boolean;
}

export const NO_WEB_STATUS: WebStatus = { hasResults: false };

/** What a reply's line about the web says after each part of its stream. */
export const getNextWebStatus = (status: WebStatus, part: ChatStreamPart): WebStatus => {
  switch (part.type) {
    case 'text':
      return NO_WEB_STATUS;
    case 'web-activity': {
      const { activity, detail } = part;
      if (activity) {
        return {
          shown: { activity, detail },
          hasResults: status.hasResults || activity !== 'thinking',
        };
      }
      return { ...status, shown: status.hasResults ? { activity: 'results' } : undefined };
    }
    case 'python-progress':
      if (!part.progress) return status;
      break;
    case 'project-search':
      if (!part.activity) return status;
      break;
    case 'python-run':
    case 'image-progress':
      break;
    default:
      return status;
  }
  // Other work has begun, and when it ends the reply is past what it found.
  return {
    shown: status.shown?.activity === 'results' ? undefined : status.shown,
    hasResults: false,
  };
};
