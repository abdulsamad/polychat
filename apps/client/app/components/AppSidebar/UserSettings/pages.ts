import {
  BotIcon,
  DatabaseIcon,
  KeyRoundIcon,
  MessageSquareTextIcon,
  SlidersHorizontalIcon,
  type LucideIcon,
} from 'lucide-react';

import { userSettingsScrollTargets, type UserSettingsScrollTarget } from '@/store';
import { builtInProfiles } from '@/utils/assistants';
import { startsWords } from '@/utils/match-words';

export type SettingsPageId = 'general' | 'keys' | 'defaults' | 'assistants' | 'data';

export interface SettingsPage {
  id: SettingsPageId;
  label: string;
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
    contents: 'Appearance, language',
    description: 'How PolyChat looks and the language it answers in.',
    icon: SlidersHorizontalIcon,
    savesItself: true,
  },
  {
    id: 'keys',
    label: 'Providers & keys',
    contents: 'OpenRouter, Gemini, Firecrawl',
    description: 'Use models and tools with your own accounts.',
    icon: KeyRoundIcon,
  },
  {
    id: 'defaults',
    label: 'Chat defaults',
    contents: 'Model, memory, tools',
    description: 'What new chats start with. Chats you already have keep their own settings.',
    icon: MessageSquareTextIcon,
    savesItself: true,
  },
  {
    id: 'assistants',
    label: 'Assistants',
    contents: 'Built-in and your own',
    description: 'Choose who answers: use a built-in assistant or write your own.',
    icon: BotIcon,
  },
  {
    id: 'data',
    label: 'Data & storage',
    contents: 'Import, backup, delete',
    description: 'Your chats are kept in this browser.',
    icon: DatabaseIcon,
  },
];

const pageOfSection: Record<UserSettingsScrollTarget, SettingsPageId> = {
  appearance: 'general',
  language: 'general',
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
}

const entries: SettingsEntry[] = [
  { label: 'Theme', section: 'appearance', keywords: 'appearance light dark system mode look' },
  { label: 'Response language', section: 'language', keywords: 'translate' },
  {
    label: 'Provider keys',
    section: 'byok',
    keywords:
      'api bring your own byok unlock lock passkey passphrase google gemini openai anthropic claude mistral deepseek openrouter ollama',
  },
  { label: 'Firecrawl key', section: 'tools', keywords: 'tools web search pictures api' },
  { label: 'Default model', section: 'defaults', card: 'model' },
  { label: 'Default assistant', section: 'defaults', card: 'model', keywords: 'profile' },
  { label: 'Thinking', section: 'defaults', card: 'generation', keywords: 'reasoning' },
  { label: 'Temperature', section: 'defaults', card: 'generation', keywords: 'creative focused' },
  { label: 'Top P', section: 'defaults', card: 'generation', keywords: 'sampling' },
  { label: 'Reply limit', section: 'defaults', card: 'generation', keywords: 'max output tokens' },
  {
    label: 'Remember the chat',
    section: 'defaults',
    card: 'memory',
    keywords: 'context history messages memory',
  },
  { label: 'Web search', section: 'defaults', card: 'tools', keywords: 'internet links' },
  { label: 'Find pictures', section: 'defaults', card: 'tools', keywords: 'images photos' },
  { label: 'Run Python', section: 'defaults', card: 'tools', keywords: 'code charts' },
  {
    label: 'Speak results',
    section: 'defaults',
    card: 'preferences',
    keywords: 'voice aloud read',
  },
  {
    label: 'Detailed usage',
    section: 'defaults',
    card: 'preferences',
    keywords: 'tokens prices cost time credits',
  },
  { label: 'Your assistants', section: 'assistants', keywords: 'custom instructions prompts new' },
  { label: 'Built-in assistants', section: 'assistants', card: 'built-in', keywords: 'profile' },
  ...builtInProfiles.map(({ code, text }): SettingsEntry => ({
    label: text,
    section: 'assistants',
    card: code,
  })),
  { label: 'Import chats', section: 'chats', keywords: 'json' },
  { label: 'Backup', section: 'backup', keywords: 'back up export restore download' },
  { label: 'Delete all chats', section: 'danger', keywords: 'danger clear remove' },
  { label: 'Delete everything', section: 'danger', keywords: 'danger reset clear remove data' },
];

export const getPageOfEntry = ({ section }: SettingsEntry) =>
  settingsPages.find(({ id }) => id === pageOfSection[section]);

/** Settings whose name matches come before those that only have another word for it. */
export const findSettings = (typed: string) => {
  // Names are matched by their words, and "built-in" is two of them.
  const query = typed.replaceAll('-', ' ');
  if (!query.trim()) return [];
  const named = entries.filter(({ label }) => startsWords(label, query));
  const related = entries.filter(
    (entry) =>
      !named.includes(entry) && startsWords(`${entry.label} ${entry.keywords ?? ''}`, query)
  );
  return [...named, ...related];
};
