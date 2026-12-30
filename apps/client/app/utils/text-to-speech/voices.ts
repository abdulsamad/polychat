import type { Voice } from './types';

/** For a voice or language that nobody picked. */
export const AUTOMATIC = 'auto';

const getBaseLanguage = (tag: string) => tag.toLowerCase().split('-')[0];

/** The voices that can say `language`: its own region first, then other regions. */
export const getVoicesFor = (voices: Voice[], language: string) => {
  const tag = language.toLowerCase();
  const isExact = (voice: Voice) => !voice.language || voice.language.toLowerCase() === tag;
  const speaking = voices.filter(
    (voice) => isExact(voice) || getBaseLanguage(voice.language ?? '') === getBaseLanguage(tag)
  );
  return [...speaking.filter(isExact), ...speaking.filter((voice) => !isExact(voice))];
};

export const isVoice = ({ id, otherIds }: Voice, picked: string) =>
  id === picked || Boolean(otherIds?.includes(picked));

/** The voice that is used: the one picked if it can say the language, else the best that can. */
export const findVoice = (voices: Voice[], language: string, id: string): Voice | undefined => {
  const speaking = getVoicesFor(voices, language);
  return speaking.find((voice) => isVoice(voice, id)) ?? speaking[0];
};
