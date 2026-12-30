import type { ByokProvider } from './byok-vault';

/**
 * Whether a key asks for the scripted models of `utils/src/mock-model`. Only ask behind
 * `import.meta.env.DEV`. Not for Ollama, whose "key" is a server's address.
 */
export const isMockKey = (provider: ByokProvider, key: string) =>
  provider !== 'ollama' && key === 'mock';
