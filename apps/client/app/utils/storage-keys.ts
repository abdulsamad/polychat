/**
 * Every key and table PolyChat keeps in this browser for good, and what a backup does with it. The
 * stores only take those listed here (the types below), so a new one can't be added without deciding
 * whether a backup carries it. `sessionStorage` is left out: it ends with its tab.
 */

/** The parts of a backup, in the order they are written and restored (`utils/backup`). */
export const backupSectionIds = [
  'settings',
  // Before the chats that use them.
  'assistants',
  'memories',
  'projects',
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

/** Rows of the `settings` table, and the keys of localStorage and the key vault. */
export const storedKeys = {
  config: { section: 'settings' },
  'user-settings': { section: 'settings' },
  /** Written by next-themes. */
  theme: { section: 'settings' },
  'polychat-compare-blind': { section: 'settings' },

  'byok-vault': { leftOut: 'API and tool keys never leave the browser.' },
  'byok-meta': { leftOut: 'The passkey and passphrase records of the key vault.' },
  'anonymous-workspace-account': {
    leftOut: 'Names this browser. A second browser with the same name would be mistaken for it.',
  },
  'last-account': {
    leftOut: 'Whose chats this browser opens offline. Another browser has its own.',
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
  'voice-packs-chosen': {
    leftOut: 'Which speech models this browser is to use. Another one has its own downloads.',
  },
  'projects-folded': { leftOut: 'Only says whether the sidebar had its projects folded away.' },
  /** A cookie that lasts a week. */
  sidebar_state: { leftOut: 'Only says whether the sidebar was open.' },
} as const satisfies Record<string, BackupDecision>;

/**
 * The tables of the database (`db.ts`), which is made from this: every table needs the same decision.
 * Each key starts with the account. A primary key can't be changed later; an index or a table can be
 * added in a new version.
 */
export const storedTables = {
  chats: { schema: '[account+id]', section: 'chats' },
  messages: { schema: '[account+chatId+id]', section: 'chats' },
  files: { schema: '[account+id]', section: 'chats' },
  fileData: { schema: '[account+id]', section: 'chats' },
  fileUses: {
    schema: '[account+owner+item+slot], [account+fileId], [account+kind+createdAt]',
    leftOut: 'Worked out again from the messages and Compare runs that are restored.',
  },
  /** One row per setting. Each name is in `storedKeys`, with a decision of its own. */
  settings: { schema: '[account+id]', section: 'settings' },
  assistants: { schema: '[account+id]', section: 'assistants' },
  memories: { schema: '[account+id]', section: 'memories' },
  projects: { schema: '[account+id]', section: 'projects' },
  savedReports: { schema: '[account+id]', section: 'saved-reports' },
  compareRuns: { schema: '[account+id]', section: 'compare-runs' },
  compareVotes: { schema: '[account+id]', section: 'compare-votes' },
  compareSuites: { schema: '[account+id]', section: 'compare-suites' },
  videos: { schema: '[account+id]', section: 'videos' },
  videoData: { schema: '[account+id]', section: 'videos' },
  movieUniverses: { schema: '[account+id]', section: 'movies' },
  movieWorlds: { schema: '[account+id]', section: 'movies' },
  movieStories: { schema: '[account+id]', section: 'movies' },
  movieTakes: { schema: '[account+id]', section: 'movies' },
  movieBlobs: { schema: '[account+id]', section: 'movies' },
} as const satisfies Record<string, BackupDecision & { schema: string }>;

/**
 * Cache Storage of `hosted-files.ts`, one for each kind of file. The service worker has its own
 * (`offline-build.ts`).
 */
export const storedCaches = {
  'polychat-python': {
    leftOut: 'Files of Python that code has used, downloaded again when missing.',
  },
  'polychat-voice-input': {
    leftOut: 'Public speech models. Their size is why a person picks them for each device.',
  },
} as const satisfies Record<string, BackupDecision>;

export type StoredTableName = keyof typeof storedTables;

export type StoredKeyName = keyof typeof storedKeys;
/** A key as stored: most end in the account, and some in a record's id after it. */
export type StoredKey = StoredKeyName | `${StoredKeyName}:${string}`;

/** localStorage, for the keys above. Reading it throws where the browser blocks site storage. */
export const getDeviceStorage = (): {
  getItem(key: StoredKey): string | null;
  setItem(key: StoredKey, value: string): void;
} => window.localStorage;
