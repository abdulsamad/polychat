import { findLanguage, languages } from 'utils';

import type { IConfig } from '@/store';
import { getLanguageTag } from '@/utils';
import { canFindLanguage } from '@/utils/speech-to-text';

/** `voiceInputLanguage` when the app is to tell by itself which language is spoken. */
export const DETECT = 'detect';

type LanguageSettings = Pick<IConfig, 'language' | 'voiceInputLanguage'>;

const isFindable = (code: string) => canFindLanguage(getLanguageTag(code));

/** The language a person speaks to the microphone. With `DETECT`, the one listening starts with. */
export const getVoiceInputLanguage = ({ language, voiceInputLanguage }: LanguageSettings) => {
  // `AUTOMATIC` and `DETECT` are no languages, so they fall through to that of the replies.
  const own = findLanguage(voiceInputLanguage) ?? findLanguage(language) ?? languages[0];
  if (voiceInputLanguage !== DETECT || isFindable(own.code)) return own;
  return languages.find(({ code }) => isFindable(code)) ?? own;
};

/** Its BCP 47 tag. */
export const getVoiceInputTag = (settings: LanguageSettings) =>
  getLanguageTag(getVoiceInputLanguage(settings).code);

/** Whether the app tells the language by itself. Without a pack it can't, whatever was picked. */
export const isLanguageDetected = (settings: LanguageSettings) =>
  settings.voiceInputLanguage === DETECT && canFindLanguage(getVoiceInputTag(settings));
