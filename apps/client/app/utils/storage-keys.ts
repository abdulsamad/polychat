/**
 * Every key PolyChat keeps in this browser for good, and what a backup does with it. IndexedDB and
 * localStorage only take keys listed here (the types below), so a new one can't be added without
 * deciding whether a backup carries it. `sessionStorage` is left out: it ends with its tab.
 */

/** The parts of a backup, in the order they are written and restored (`utils/backup`). */
export const backupSectionIds = [
  'settings',
  // Before the chats that use them.
  'assistants',
  'saved-reports',
  'chats',
  // After the chats that show them.
  'videos',
  'compare-runs',
  'compare-votes',
  'compare-suites',
  'movies',
] as const;
export type BackupSectionId = (typeof backupSectionIds)[number];

type BackupDecision =
  | { section: BackupSectionId }
  /** Why a backup leaves it out. */
  | { leftOut: string };

export const storedKeys = {
  config: { section: 'settings' },
  'user-settings': { section: 'settings' },
  /** Written by next-themes. */
  theme: { section: 'settings' },
  'polychat-compare-blind': { section: 'settings' },
  assistants: { section: 'assistants' },
  'saved-reports': { section: 'saved-reports' },
  'chat-video': { section: 'videos' },
  'compare-runs': { section: 'compare-runs' },
  'compare-votes': { section: 'compare-votes' },
  'compare-suites': { section: 'compare-suites' },
  'movie-universes': { section: 'movies' },
  'movie-world': { section: 'movies' },
  'movie-stories': { section: 'movies' },
  'movie-takes': { section: 'movies' },
  'movie-blob': { section: 'movies' },

  'byok-vault': { leftOut: 'API and tool keys never leave the browser.' },
  'byok-meta': { leftOut: 'The passkey and passphrase records of the key vault.' },
  'anonymous-workspace-account': {
    leftOut: 'Names this browser. A second browser with the same name would be mistaken for it.',
  },
  'has-seen-started-toast': { leftOut: 'Only says a welcome was shown in this browser.' },
  'polychat-web-search-notice-seen': {
    leftOut: 'Each browser says once that a search may cost money.',
  },
  'asked-to-keep-storage': {
    leftOut: 'Each browser is asked once not to clear the data here.',
  },
  'demo-threads-dismissed': { leftOut: 'About the example chats, which come with the app.' },
  'empty-chats-cleared': { leftOut: 'A one-time cleanup of what this browser stored.' },
  'chat-videos-unused': { leftOut: 'When this browser found a video unused, to remove it later.' },
  'last-backup': {
    leftOut:
      'When this browser made a backup. Restored elsewhere, it would claim one not made there.',
  },
  'openrouter-model-pricing': { leftOut: 'A copy of public prices, downloaded again when old.' },
  /** A cookie that lasts a week. */
  sidebar_state: { leftOut: 'Only says whether the sidebar was open.' },
} as const satisfies Record<string, BackupDecision>;

/**
 * The tables of the database for chats, messages and files (`db.ts`), which is made from this: every
 * table needs the same decision. Each key starts with the account. A primary key can't be changed
 * later; an index or a table can be added in a new version.
 */
export const storedTables = {
  chats: { schema: '[account+id]', section: 'chats' },
  messages: { schema: '[account+chatId+id]', section: 'chats' },
  files: { schema: '[account+id]', section: 'chats' },
  fileData: { schema: '[account+id]', section: 'chats' },
  fileUses: {
    schema: '[account+owner+item+slot], [account+fileId], [account+kind+createdAt]',
    leftOut: 'Worked out again from the messages that are restored.',
  },
} as const satisfies Record<string, BackupDecision & { schema: string }>;

export type StoredTableName = keyof typeof storedTables;

export type StoredKeyName = keyof typeof storedKeys;
/** A key as stored: most end in the account, and some in a record's id after it. */
export type StoredKey = StoredKeyName | `${StoredKeyName}:${string}`;

/** A localforage store that only takes the keys above. */
export type DeclaredStore = Omit<LocalForage, 'getItem' | 'setItem' | 'removeItem'> & {
  getItem<T>(key: StoredKey): Promise<T | null>;
  setItem<T>(key: StoredKey, value: T): Promise<T>;
  removeItem(key: StoredKey): Promise<void>;
};

/** localStorage, for the keys above. Reading it throws where the browser blocks site storage. */
export const getDeviceStorage = (): {
  getItem(key: StoredKey): string | null;
  setItem(key: StoredKey, value: string): void;
} => window.localStorage;
