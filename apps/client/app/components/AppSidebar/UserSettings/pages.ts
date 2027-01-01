import {
  BotIcon,
  DatabaseIcon,
  KeyRoundIcon,
  MessageSquareTextIcon,
  SlidersHorizontalIcon,
  type LucideIcon,
} from 'lucide-react';

import { languages } from 'utils';

import { userSettingsScrollTargets, type UserSettingsScrollTarget } from '@/store';
import { builtInProfiles } from '@/utils/assistants';
import { startsWords } from '@/utils/match-words';

/** What people may type to find the response language. */
export const languageKeywords = `${languages.map(({ text, nativeText }) => `${text} ${nativeText}`).join(' ')} 中文 Mandarin Farsi Tagalog`;

export type SettingsPageId = 'general' | 'keys' | 'defaults' | 'assistants' | 'data';

export interface SettingsPage {
  id: SettingsPageId;
  label: string;
  /** A word of its name, for the phone's tabs, which all have to fit side by side. */
  shortLabel: string;
  /** What is on it, under its name in the menu. */
  contents: string;
  description: string;
  icon: LucideIcon;
  /** Every change on it is saved as it is made, with no button to press. */
  savesItself?: boolean;
}

export const settingsPages: SettingsPage[] = [
  {
    id: 'general',
    label: 'General',
    shortLabel: 'General',
    contents: 'Language, memories, voice',
    description:
      'How PolyChat looks and sounds, the language it answers in, and what it remembers.',
    icon: SlidersHorizontalIcon,
    savesItself: true,
  },
  {
    id: 'keys',
    label: 'Providers & keys',
    shortLabel: 'Keys',
    contents: 'OpenRouter, Gemini, Firecrawl',
    description: 'Use models and tools with your own accounts.',
    icon: KeyRoundIcon,
  },
  {
    id: 'defaults',
    label: 'Chat defaults',
    shortLabel: 'Defaults',
    contents: 'Model, history, tools',
    description: 'What new chats start with. Chats you already have keep their own settings.',
    icon: MessageSquareTextIcon,
    savesItself: true,
  },
  {
    id: 'assistants',
    label: 'Assistants',
    shortLabel: 'Assistants',
    contents: 'Built-in and your own',
    description: 'Choose who answers: use a built-in assistant or write your own.',
    icon: BotIcon,
  },
  {
    id: 'data',
    label: 'Data & storage',
    shortLabel: 'Data',
    contents: 'Import, backup, delete',
    description: 'Your chats are kept in this browser.',
    icon: DatabaseIcon,
  },
];

const pageOfSection: Record<UserSettingsScrollTarget, SettingsPageId> = {
  appearance: 'general',
  install: 'general',
  language: 'general',
  'voice-input': 'general',
  'read-aloud': 'general',
  memories: 'general',
  byok: 'keys',
  tools: 'keys',
  defaults: 'defaults',
  assistants: 'assistants',
  chats: 'data',
  backup: 'data',
  danger: 'data',
};

/** The section an address names, if it names one. */
export const readSettingsSection = (value: string | null) =>
  // What the section was called before; links to it still work.
  value === 'custom-instructions'
    ? 'assistants'
    : userSettingsScrollTargets.find((name) => name === value);

/** The page an address names, by itself or by one of its sections. */
export const readSettingsPage = (value: string | null): SettingsPageId | undefined => {
  const section = readSettingsSection(value);
  return section ? pageOfSection[section] : settingsPages.find(({ id }) => id === value)?.id;
};

export interface SettingsEntry {
  label: string;
  section: UserSettingsScrollTarget;
  /** The card or row on its page to point out, when it isn't the section itself (`data-setting`). */
  card?: string;
  /** Other words people may type for it. */
  keywords?: string;
  /** More words for it while no keys are saved, when what they name isn't there yet. */
  keywordsWithoutKeys?: string;
  needsSavedKeys?: boolean;
  /** Only there while the browser offers to install the app. */
  needsInstallOffer?: boolean;
  /** A whole page, which starts with this section. */
  isPage?: boolean;
}

/** The section each page starts with. */
const firstSection: Record<SettingsPageId, UserSettingsScrollTarget> = {
  general: 'appearance',
  keys: 'byok',
  defaults: 'defaults',
  assistants: 'assistants',
  data: 'chats',
};

const UNLOCK_KEYWORDS = 'unlock lock passkey backup passphrase password remove saved keys';

const entries: SettingsEntry[] = [
  ...settingsPages.map(({ id, label }): SettingsEntry => ({
    label,
    section: firstSection[id],
    isPage: true,
  })),
  { label: 'Theme', section: 'appearance', keywords: 'appearance light dark system mode look' },
  {
    label: 'Install app',
    section: 'install',
    keywords: 'pwa home screen desktop download add',
    needsInstallOffer: true,
  },
  {
    label: 'Response language',
    section: 'language',
    keywords: `translate ${languageKeywords}`,
  },
  {
    label: 'Memories',
    section: 'memories',
    keywords: 'memory remember about me personal facts preferences free models',
  },
  {
    label: 'Voice input',
    section: 'voice-input',
    keywords:
      'better language packs languages dictate dictation microphone mic speech to text stt recognition offline model download tinyasr',
  },
  {
    label: 'Read aloud',
    section: 'read-aloud',
    keywords:
      'voice speech text to speech tts speak language accent speed rate pitch sound audio listen',
  },
  {
    label: 'Provider keys',
    section: 'byok',
    keywords:
      'api bring your own byok free gpt chatgpt google gemini openai anthropic claude mistral deepseek openrouter ollama',
    keywordsWithoutKeys: UNLOCK_KEYWORDS,
  },
  {
    label: 'Ways to unlock',
    section: 'byok',
    card: 'unlock',
    keywords: UNLOCK_KEYWORDS,
    needsSavedKeys: true,
  },
  { label: 'Firecrawl key', section: 'tools', keywords: 'tools web search pictures api' },
  { label: 'Default model', section: 'defaults', card: 'model', keywords: 'assistant' },
  { label: 'Default assistant', section: 'defaults', card: 'model', keywords: 'model profile' },
  { label: 'Thinking', section: 'defaults', card: 'generation', keywords: 'generation reasoning' },
  {
    label: 'Temperature',
    section: 'defaults',
    card: 'generation',
    keywords: 'generation creative focused',
  },
  { label: 'Top P', section: 'defaults', card: 'generation', keywords: 'generation sampling' },
  {
    label: 'Reply limit',
    section: 'defaults',
    card: 'generation',
    keywords: 'generation max output tokens',
  },
  {
    label: 'Remember the chat',
    section: 'defaults',
    card: 'earlier-messages',
    keywords: 'context history earlier messages memory',
  },
  {
    label: 'Web search',
    section: 'defaults',
    card: 'tools',
    keywords: 'tools internet links with',
  },
  { label: 'Find pictures', section: 'defaults', card: 'tools', keywords: 'tools images photos' },
  { label: 'Run Python', section: 'defaults', card: 'tools', keywords: 'tools code charts' },
  {
    label: 'Speak results',
    section: 'defaults',
    card: 'preferences',
    keywords: 'preferences voice aloud read text to speech tts',
  },
  {
    label: 'Detailed usage',
    section: 'defaults',
    card: 'preferences',
    keywords: 'preferences tokens prices cost time credits',
  },
  {
    label: 'Your assistants',
    section: 'assistants',
    keywords: 'custom instructions system prompts new',
  },
  { label: 'Built-in assistants', section: 'assistants', card: 'built-in', keywords: 'profile' },
  ...builtInProfiles.map(({ code, text }): SettingsEntry => ({
    label: text,
    section: 'assistants',
    card: code,
  })),
  { label: 'Import chats', section: 'chats', keywords: 'json' },
  { label: 'Backup', section: 'backup', keywords: 'back up export restore download' },
  { label: 'Delete all chats', section: 'danger', keywords: 'danger zone clear remove' },
  {
    label: 'Delete everything',
    section: 'danger',
    keywords: 'danger zone reset clear remove data',
  },
];

export const getPageOfEntry = ({ section }: SettingsEntry) =>
  settingsPages.find(({ id }) => id === pageOfSection[section]);

/** Settings whose name matches come before those that only have another word for it. */
export const findSettings = (typed: string, hasSavedKeys = false, canInstall = false) => {
  // Names are matched by their words: "built-in" is two, and the "&" in a name is none.
  const query = typed.replace(/[^\p{L}\p{N}.]+/gu, ' ');
  if (!query.trim()) return [];
  const offered = entries.filter(
    ({ needsSavedKeys, needsInstallOffer }) =>
      (hasSavedKeys || !needsSavedKeys) && (canInstall || !needsInstallOffer)
  );
  const wordsOf = ({ label, keywords = '', keywordsWithoutKeys = '' }: SettingsEntry) =>
    `${label} ${keywords} ${hasSavedKeys ? '' : keywordsWithoutKeys}`;
  const named = offered.filter(({ label }) => startsWords(label, query));
  const related = offered.filter(
    (entry) => !named.includes(entry) && startsWords(wordsOf(entry), query)
  );
  return [...named, ...related];
};
