import type { ByokProvider, VaultKeyId } from '@/utils/byok-vault';

export const GOOGLE_KEYS_URL = 'https://aistudio.google.com/apikey';

export const byokProviders: Array<{ id: ByokProvider; label: string }> = [
  { id: 'google', label: 'Google Gemini' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'mistral', label: 'Mistral' },
  { id: 'deepseek', label: 'DeepSeek' },
  { id: 'openrouter', label: 'OpenRouter' },
  { id: 'ollama', label: 'Ollama' },
];

export type DangerAction = 'delete-chats' | 'reset-data' | 'remove-keys';

// Key removal and the danger-zone actions both drive one confirmation dialog.
// The dialog shell owns that state and hands it to the hooks that need it.
export interface ConfirmState {
  dangerAction: DangerAction | null;
  setDangerAction: (action: DangerAction | null) => void;
  providerToRemove: VaultKeyId | null;
  setProviderToRemove: (provider: VaultKeyId | null) => void;
  isPending: boolean;
  setIsPending: (isPending: boolean) => void;
}
