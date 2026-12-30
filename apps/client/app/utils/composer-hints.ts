import type { profilesType } from 'utils';

import { ENTER, LEAVE } from './swap-motion';

/** What an empty composer says, and what a round of hints starts from and ends on. */
export const PLAIN_PLACEHOLDER = 'Ask anything...';

/** In milliseconds: how long the box stays empty before the first hint, and how long each one stays. */
export const HINT_TIMING = { firstAfter: 8000, stay: 6000 } as const;

/** Slower than what a person sets off themselves, as nobody asked for this one. */
export const HINT_ROLL = {
  leave: { ...LEAVE, duration: 0.22 },
  enter: { ...ENTER, duration: 0.45, delay: 0.06 },
};

interface HintFacts {
  /** Set only where there is a keyboard to press it on. */
  paletteShortcut?: string;
  profile: profilesType;
  searchesWeb: boolean;
}

/**
 * One round of hints. Each has to be true of the chat's model, fit on one line of a phone and say
 * what the page doesn't: the task cards above already offer files, code, charts and writing.
 */
export const getComposerHints = ({
  paletteShortcut,
  profile,
  searchesWeb,
}: HintFacts): string[] => [
  ...(paletteShortcut ? [`Press ${paletteShortcut} to find a chat or setting`] : []),
  // The other assistants have a job of their own, which these would not suit.
  ...(profile === 'normal'
    ? [searchesWeb ? "Ask what's in the news today" : 'Ask for a week of easy dinners']
    : []),
  'Type /model to switch models',
];

/** What the composer says at a step of the round: the plain text at the first, and past the last. */
export const getHintLine = (hints: readonly string[], step: number) =>
  hints[step - 1] ?? PLAIN_PLACEHOLDER;

/** How long a step stays, or undefined once the round is over. */
export const getHintWait = (hints: readonly string[], step: number): number | undefined => {
  if (!hints.length || step > hints.length) return undefined;
  return step === 0 ? HINT_TIMING.firstAfter : HINT_TIMING.stay;
};

const SHOWN_KEY = 'polychat-hints-shown';

/** Once per tab: someone who opens many chats has read them. */
export const haveHintsShown = () => {
  try {
    return sessionStorage.getItem(SHOWN_KEY) === '1';
  } catch {
    return false;
  }
};

export const noteHintsShown = () => {
  try {
    sessionStorage.setItem(SHOWN_KEY, '1');
  } catch {
    // Without sessionStorage they come again when the composer is next loaded.
  }
};
