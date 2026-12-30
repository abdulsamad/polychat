import { z } from 'zod';
import { languageSchema, type enabledModelsType, type ImageSizeType } from 'utils';

import {
  defaultConfig,
  enqueuePersistence,
  forgetUnsavedConfig,
  getDefaultThread,
  withUnsavedConfig,
  type IConfig,
  type IThreadSettings,
} from '@/store';
import {
  getConfig,
  getUserSettings,
  setConfig,
  setUserSettings,
  updateMemories,
} from '@/utils/storage';
import { DETECT } from '@/utils/voice-input-language';
import { AUTOMATIC } from '@/utils/text-to-speech';
import { READ_ALOUD_MAX, READ_ALOUD_MIN } from '@/utils/read-aloud';
import { getDeviceStorage } from '@/utils/storage-keys';
import { optional, readSettings, settingsSchema } from '@/utils/thread-import';

import {
  defineSection,
  exact,
  isSameContent,
  oneOf,
  parseWith,
  text,
  withoutUndefined,
} from './section';

const THEME_KEY = 'theme';
const COMPARE_BLIND_KEY = 'polychat-compare-blind';

/** The old custom instructions are an assistant by now, so they go with those. */
type SavedConfig = Omit<IConfig, 'customInstructions'>;

interface SavedSettings {
  config?: Partial<SavedConfig>;
  /** How new chats begin. */
  chatDefaults?: Partial<IThreadSettings<enabledModelsType>>;
  theme?: 'light' | 'dark' | 'system';
  compareBlind?: '1' | '0';
}

interface SettingsItem {
  settings: SavedSettings;
  /** How many could not be used. */
  lost: number;
}

const schema = exact<SavedSettings>({
  // One by one: a value from an older version must not cost the others.
  config: optional(
    exact<Partial<SavedConfig>>({
      language: optional(languageSchema),
      imageSize: optional(text<ImageSizeType>()),
      quality: optional(oneOf<SavedConfig['quality']>({ standard: true, hd: true })),
      style: optional(oneOf<SavedConfig['style']>({ vivid: true, natural: true })),
      usesMemories: optional(z.boolean()),
      sharesMemoriesWithFreeModels: optional(z.boolean()),
      voiceInputLanguage: optional(z.union([z.literal([AUTOMATIC, DETECT]), languageSchema])),
      readAloudLanguage: optional(z.string().regex(/^[a-z]{2,8}(-[a-z\d]{1,8})*$/i)),
      // One this browser doesn't have is never used, so any will do.
      readAloudVoice: optional(z.string().max(500)),
      readAloudSpeed: optional(z.number().min(READ_ALOUD_MIN).max(READ_ALOUD_MAX)),
      readAloudPitch: optional(z.number().min(READ_ALOUD_MIN).max(READ_ALOUD_MAX)),
    })
  ),
  chatDefaults: optional(
    settingsSchema.transform(
      (settings) => readSettings(settings) as Partial<IThreadSettings<enabledModelsType>>
    )
  ),
  theme: optional(
    oneOf<NonNullable<SavedSettings['theme']>>({ light: true, dark: true, system: true })
  ),
  compareBlind: optional(oneOf<NonNullable<SavedSettings['compareBlind']>>({ 1: true, 0: true })),
});

const countSettings = (settings: object) =>
  Object.entries(settings).reduce(
    (sum, [key, value]) =>
      sum + (key === 'config' && value ? Object.keys(value as object).length : 1),
    0
  );

const parseSettings = (value: unknown): SettingsItem | null => {
  const settings = parseWith(schema)(value);
  if (!settings) return null;
  const count = countSettings(settings);
  return count ? { settings, lost: countSettings(value as object) - count } : null;
};

const getLost = ({ lost }: SettingsItem) => (lost ? [{ count: lost, what: 'setting' }] : []);

const readPreference = (key: typeof THEME_KEY | typeof COMPARE_BLIND_KEY) => {
  try {
    return getDeviceStorage().getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
};

const writePreference = (key: typeof THEME_KEY | typeof COMPARE_BLIND_KEY, value: string) => {
  getDeviceStorage().setItem(key, value);
  // What the browser tells other tabs. The theme listens for it, so it changes here too.
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: value }));
};

const readCurrent = async () => {
  const [stored, chatDefaults] = await enqueuePersistence(() =>
    Promise.all([getConfig(), getUserSettings()])
  );
  const { customInstructions: _instructions, ...config } = { ...defaultConfig, ...stored };
  return withoutUndefined({
    config,
    chatDefaults: chatDefaults ?? undefined,
    theme: readPreference(THEME_KEY),
    compareBlind: readPreference(COMPARE_BLIND_KEY),
  });
};

/** Whether every setting of the file has the same value here. */
const isSame = async ({ settings }: SettingsItem) => {
  const here = parseSettings(await readCurrent())?.settings;
  return isSameContent(
    {
      ...here,
      ...settings,
      config: { ...here?.config, ...settings.config },
      ...(settings.chatDefaults && {
        chatDefaults: { ...here?.chatDefaults, ...settings.chatDefaults },
      }),
    },
    here
  );
};

export const settingsSection = defineSection<SettingsItem>({
  label: 'Settings',
  version: 1,
  describe: () => 'Look, language, voice and how new chats begin',
  read: async function* () {
    yield await readCurrent();
  },
  parse: parseSettings,
  getLost,
  replaces: {
    question: 'Use the settings from this file',
    hint: 'Replaces your look, language, voice, memory switches and new chat defaults.',
    hasNothingToLose: async () => {
      const { config, chatDefaults, theme = 'system', compareBlind = '0' } = await readCurrent();
      const { customInstructions: _instructions, ...defaults } = defaultConfig;
      // The file may let free models have them. In a new browser there are none, and the switch
      // comes along with those of the file.
      const hasMemories = await updateMemories().then(
        ({ length }) => length > 0,
        () => true
      );
      return (
        !hasMemories &&
        JSON.stringify(config) === JSON.stringify(defaults) &&
        !chatDefaults &&
        theme === 'system' &&
        compareBlind === '0'
      );
    },
    isSame,
  },
  summarize: ({ added, failed }) =>
    failed ? "Couldn't be restored" : added ? 'Restored' : 'Already the same',
  createRestorer: ({ write }) => ({
    add: async (items) => {
      let added = 0;
      for (const item of items) {
        if (await isSame(item)) continue;
        added += 1;
        const { settings } = item;
        const { config, chatDefaults, theme, compareBlind } = settings;
        await write(async () => {
          if (config) {
            await setConfig({ ...withUnsavedConfig(await getConfig()), ...config });
            forgetUnsavedConfig();
          }
          if (chatDefaults) await setUserSettings(getDefaultThread(chatDefaults).settings);
          if (theme) writePreference(THEME_KEY, theme);
          if (compareBlind) writePreference(COMPARE_BLIND_KEY, compareBlind);
        });
      }
      return { added, kept: items.length - added, lost: items.flatMap(getLost) };
    },
  }),
});
