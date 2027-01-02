import { findLanguage, languages, type LanguageCode } from 'utils';

import type { IConfig } from '@/store';
import { getLanguageTag } from '@/utils';
import { canFindLanguage, speechEngine } from '@/utils/speech-to-text';
import {
  findVoicePack,
  getPacksState,
  isPackChosen,
  isPackKept,
  voicePacks,
  type VoicePack,
} from '@/utils/speech-to-text/tinyasr/packs';
import { AUTOMATIC } from '@/utils/text-to-speech';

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

/**
 * Languages the detector takes for each other, and ways to write one language. Of the recordings in
 * one of each group, at least a tenth was still taken for another one after 3 seconds of speech.
 */
const LOOKALIKES: readonly (readonly LanguageCode[])[] = [
  ['hi', 'mr', 'ur'],
  ['ru', 'uk'],
  ['id', 'ms'],
  ['ta', 'te', 'kn', 'ml'],
  ['gu', 'pa'],
  ['pl', 'cs'],
  ['sv', 'nb'],
  ['zh-Hans', 'zh-Hant'],
];

/**
 * What isn't listened for, as it would be mistaken for the language of the replies, and that one is
 * likelier. Without a pack for the language of the replies nothing says which is likelier.
 */
export const getLookalikes = ({ language }: LanguageSettings) => {
  const own = findLanguage(language);
  if (!own || !isFindable(own.code)) return [];
  const group = LOOKALIKES.find((codes) => codes.includes(own.code)) ?? [];
  return languages.filter(({ code }) => code !== own.code && group.includes(code));
};

/** For an engine's `listen`. */
export const getDetection = (settings: LanguageSettings) => ({
  findLanguage: isLanguageDetected(settings),
  exceptLanguages: getLookalikes(settings).map(({ code }) => getLanguageTag(code)),
});

const findPack = (code: string) => findVoicePack(getLanguageTag(code))?.pack;
const isCodeKept = (code: string) => {
  const pack = findPack(code);
  return Boolean(pack && isPackKept(pack));
};

/**
 * Every language that is listened for now: one, or those on this device that are told apart. None
 * while the download it starts with is gone, as voice input then waits for that one.
 */
export const getHeardLanguages = (settings: LanguageSettings) => {
  const first = getVoiceInputLanguage(settings);
  if (!isLanguageDetected(settings)) return [first];
  if (!isCodeKept(first.code)) return [];
  const lookalikes = getLookalikes(settings);
  return languages.filter(
    (language) => isCodeKept(language.code) && !lookalikes.includes(language)
  );
};

/** " in Hindi", or nothing while it may be one of several. */
export const getListeningSuffix = (settings: LanguageSettings) => {
  const heard = getHeardLanguages(settings);
  return heard.length === 1 ? ` in ${heard[0].text}` : '';
};

/**
 * What `voiceInputLanguage` becomes once a pack was downloaded. A language someone picked stays if
 * the pack is for it, or if it is heard now and detection would leave it out. So does everything
 * when the pack was chosen before, and only its files had gone missing.
 */
export const getLanguageAfterDownload = (
  settings: LanguageSettings,
  pack: VoicePack,
  wasChosen: boolean
) => {
  const { voiceInputLanguage } = settings;
  const picked = languages.find(({ code }) => code === voiceInputLanguage);
  const isPickNeeded =
    picked &&
    (findPack(picked.code) === pack ||
      (!isFindable(picked.code) && speechEngine.isSupported(getLanguageTag(picked.code))) ||
      getLookalikes(settings).includes(picked));
  return wasChosen || isPickNeeded ? voiceInputLanguage : DETECT;
};

/** The same for a pack that is removed. Without any, the browser listens, in one language. */
export const getLanguageAfterRemoval = (
  { voiceInputLanguage }: LanguageSettings,
  pack: VoicePack
) => {
  const hasOther =
    getPacksState().download || voicePacks.some((other) => other !== pack && isPackChosen(other));
  return voiceInputLanguage === DETECT && !hasOther ? AUTOMATIC : voiceInputLanguage;
};
