import { useAtomValue, useSetAtom } from 'jotai';
import {
  ArchiveIcon,
  BotIcon,
  DownloadIcon,
  GlobeIcon,
  ImportIcon,
  KeyRoundIcon,
  LanguagesIcon,
  MicIcon,
  MonitorIcon,
  MoonIcon,
  NotebookPenIcon,
  Settings2Icon,
  SlidersHorizontalIcon,
  SunIcon,
  Trash2Icon,
  Volume2Icon,
} from 'lucide-react';
import { useTheme } from 'next-themes';
import { useLocation } from 'react-router';
import { toast } from 'sonner';
import { languages } from 'utils';

import { configAtom, openThreadHasMessagesAtom, threadAtom, threadSettingsOpenAtom } from '@/store';
import { builtInProfiles } from '@/utils/assistants';
import { useSettingsPanel } from '@/hooks/useUrlPanel';
import { useInstallApp } from '@/hooks/useInstallApp';
import { languageKeywords } from '@/components/AppSidebar/UserSettings/pages';
import { byokProviders } from '@/components/AppSidebar/UserSettings/shared';
import type { Action } from './Palette';

const themes = [
  { id: 'light', label: 'Light', icon: SunIcon },
  { id: 'dark', label: 'Dark', icon: MoonIcon },
  { id: 'system', label: 'System', icon: MonitorIcon },
];

/** What a chat's settings and the defaults for new ones both hold. */
const CHAT_KEYWORDS =
  'temperature top p context history earlier messages speak results aloud detailed usage bar tokens input output prices cost time speed credits';

/** The parts of Settings. All but the theme and Install app only open their place there. */
export const useSettingsActions = (): Action[] => {
  const { theme = 'system', setTheme } = useTheme();
  const { language } = useAtomValue(configAtom);
  const thread = useAtomValue(threadAtom);
  const hasAssistantRow =
    useAtomValue(openThreadHasMessagesAtom) && (thread?.settings.modelType ?? 'text') === 'text';
  // The other pages have no button for the chat's settings, though a chat may still be loaded.
  const hasChat = useLocation().pathname === `/${thread?.id}`;
  const setChatSettingsOpen = useSetAtom(threadSettingsOpenAtom);
  const { openSettings } = useSettingsPanel();
  const { canInstall, install } = useInstallApp();

  return [
    ...(hasChat
      ? [
          {
            id: 'chat-settings',
            label: 'Chat settings',
            // An empty chat picks its assistant on its page, and only text models take one.
            keywords: `this ${hasAssistantRow ? 'assistant ' : ''}${CHAT_KEYWORDS}`,
            icon: Settings2Icon,
            detail: 'This chat',
            run: () => setChatSettingsOpen(true),
          },
        ]
      : []),
    ...themes.map(({ id, label, icon }) => ({
      id: `theme-${id}`,
      label: `Theme: ${label}`,
      keywords: 'appearance mode look',
      icon,
      detail: theme === id ? 'Current' : undefined,
      run: () => {
        setTheme(id);
        toast.success('Settings updated');
      },
    })),
    ...(canInstall
      ? [
          {
            id: 'install',
            label: 'Install app',
            keywords: 'pwa home screen desktop download add',
            icon: DownloadIcon,
            run: install,
          },
        ]
      : []),
    {
      id: 'language',
      label: 'Response language',
      keywords: languageKeywords,
      icon: LanguagesIcon,
      detail: languages.find(({ code }) => code === language)?.text,
      run: () => openSettings('language'),
    },
    {
      id: 'memories',
      label: 'Memories',
      keywords: 'memory remember about me personal facts',
      icon: NotebookPenIcon,
      run: () => openSettings('memories'),
    },
    {
      id: 'voice-input',
      label: 'Voice input',
      keywords: 'better language packs dictate dictation microphone speech to text offline download',
      icon: MicIcon,
      run: () => openSettings('voice-input'),
    },
    {
      id: 'read-aloud',
      label: 'Read aloud',
      keywords: 'voice speech text to speech tts speak accent speed pitch sound audio listen',
      icon: Volume2Icon,
      run: () => openSettings('read-aloud'),
    },
    {
      id: 'assistants',
      label: 'Assistants',
      keywords: `custom instructions built-in ${builtInProfiles.map(({ text }) => text).join(' ')}`,
      icon: BotIcon,
      run: () => openSettings('assistants'),
    },
    {
      id: 'keys',
      label: 'API keys',
      keywords: `bring your own byok free unlock passkey passphrase ${byokProviders.map(({ label }) => label).join(' ')}`,
      icon: KeyRoundIcon,
      run: () => openSettings('byok'),
    },
    {
      id: 'tools',
      label: 'Tools',
      keywords: 'firecrawl web search key',
      icon: GlobeIcon,
      run: () => openSettings('tools'),
    },
    {
      id: 'defaults',
      label: 'Chat defaults',
      keywords: `new model assistant ${CHAT_KEYWORDS}`,
      icon: SlidersHorizontalIcon,
      run: () => openSettings('defaults'),
    },
    {
      id: 'import',
      label: 'Import chats',
      keywords: 'json',
      icon: ImportIcon,
      run: () => openSettings('chats'),
    },
    {
      id: 'backup',
      label: 'Backup',
      keywords: 'back up export restore download',
      icon: ArchiveIcon,
      run: () => openSettings('backup'),
    },
    {
      id: 'danger',
      label: 'Danger zone',
      keywords: 'delete all chats everything reset clear remove data',
      icon: Trash2Icon,
      run: () => openSettings('danger'),
    },
  ];
};
