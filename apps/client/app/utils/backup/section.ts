import { z } from 'zod';
import type { useStore } from 'jotai';

import { SaveBlockedError } from '@/utils/save-status';

/** What a section puts in the file: a JSON value, or a media file with the key it is kept under. */
export type BackupEntry = object | StoredMedia;
export interface StoredMedia {
  key: string;
  blob: Blob;
}
export const isStoredMedia = (value: unknown): value is StoredMedia =>
  typeof value === 'object' && value !== null && 'blob' in value && value.blob instanceof Blob;

/** The media under a type of the given kinds, so a file can't bring in a page or a script. */
export const withMediaType = (
  { key, blob }: StoredMedia,
  kinds: readonly ('image' | 'video' | 'audio')[],
  fallback: string
): StoredMedia => {
  const isExpected =
    kinds.some((kind) => blob.type.startsWith(`${kind}/`)) && !blob.type.startsWith('image/svg');
  return { key, blob: isExpected ? blob : blob.slice(0, blob.size, fallback) };
};

/** Parts of items that stay out, though the items themselves come in. */
export interface Loss {
  count: number;
  /** One of them, such as "message". */
  what: string;
  /** Ends the sentence for one or several. Being damaged when unset. */
  why?: string;
}

export interface RestoreOutcome {
  added: number;
  /** Of those added, the ones that differ from what is here and so came in as a copy. */
  copied?: number;
  /** Already here, and left as they are. */
  kept: number;
  /** Of those kept, the ones that aren't the same here. */
  different?: number;
  failed?: number;
  /** What the items added came in without. */
  lost?: Loss[];
  /** Why some failed, as a short sentence. */
  note?: string;
}

/** Why a write failed, for a `note`. */
export const describeFailure = (error: unknown) =>
  error instanceof DOMException && error.name === 'QuotaExceededError'
    ? 'This browser is out of storage space.'
    : error instanceof SaveBlockedError
      ? 'Another PolyChat tab was holding up saving.'
      : "This browser couldn't save it.";

export interface RestoreContext {
  store: ReturnType<typeof useStore>;
  /** Runs a write in turn with the app's own, and only while the same account is open. */
  write: <T>(change: () => Promise<T>) => Promise<T>;
}

export interface Restorer<Item> {
  /** Items arrive in the file's order, a batch at a time. A throw fails that batch only. */
  add: (items: Item[]) => Promise<RestoreOutcome>;
  /** Runs once after the last batch, also when the restore was stopped. */
  finish?: () => Promise<void>;
}

/**
 * One part of a backup. The writer, the reader and Settings go through `backupSections` and know
 * nothing about any of them, so a new part is a new section (see docs/agents/backup-export.md).
 */
export interface BackupSection<Item = unknown> {
  label: string;
  /** Raised when its items change shape; `parse` then brings older ones up to date. */
  version: number;
  /** "3 chats" */
  describe: (count: number) => string;
  /** Reads what this browser has. Never keys, incognito chats or anything that ends with its tab. */
  read: () => AsyncIterable<BackupEntry>;
  /** Large media, offered as a choice when backing up. Counts it without reading it all. */
  media?: { measure: () => Promise<{ count: number; bytes: number }> };
  /** Whether an entry is one of the things `describe` counts. All of them are when unset. */
  isCounted?: (item: Item) => boolean;
  /** The item as this version stores it, or null when it can't be used. The file may be anyone's. */
  parse: (value: unknown, version: number) => Item | null;
  /** What of an item can't be used, for a warning while the person still has the rest. */
  getLost?: (item: Item) => Loss[];
  /** Restoring replaces something here, so the person is asked. The rest of a restore only adds. */
  replaces?: {
    question: string;
    hint: string;
    hasNothingToLose: () => Promise<boolean>;
    /** Whether what is here is the same already. */
    isSame: (item: Item) => Promise<boolean>;
  };
  /** Copies carry "(restored)" in their name. */
  marksCopies?: true;
  /** Said after a restore in place of "3 added". */
  summarize?: (outcome: RestoreOutcome) => string;
  createRestorer: (context: RestoreContext) => Restorer<Item>;
}

/** Keeps a section's own item type while it is written; the registry holds them all as one. */
export const defineSection = <Item>(section: BackupSection<Item>) =>
  section as unknown as BackupSection;

export const plural = (one: string, many = `${one}s`) => {
  const format = new Intl.NumberFormat('en');
  return (count: number) => `${format.format(count)} ${count === 1 ? one : many}`;
};

/**
 * Ids become storage and object keys, so names every object has ("constructor") are refused, and
 * what a missing id turns into ("undefined").
 */
export const idSchema = z
  .string()
  .regex(/^[A-Za-z0-9][\w-]{0,99}$/)
  .refine((id) => !(id in {}) && id !== 'undefined' && id !== 'null');

/** A time a Date can hold: any other one throws when it is shown. */
export const timeSchema = z.number().min(0).max(8.64e15);

/**
 * A plain object with exactly the fields of a stored type. A field added to the type and not here
 * fails the typecheck, or a restore would drop it without a word. Use it for every nested type too:
 * in a plain `z.object`, a new optional field is dropped in silence.
 */
export const exact = <T extends object>(shape: { [K in keyof T]-?: z.ZodType<T[K]> }) =>
  z.object(shape) as unknown as z.ZodType<T>;

/** The same for a union of names: each has to be listed. */
export const oneOf = <T extends string>(names: Record<T, true>) =>
  z.enum(Object.keys(names) as [T, ...T[]]) as unknown as z.ZodType<T>;

/** Model names and the like, which the types narrow but the app takes as any text. */
export const text = <T extends string = string>() => z.string() as unknown as z.ZodType<T>;

/** Drops fields left undefined, at any depth, so an item is stored as it was. */
export const withoutUndefined = <T>(value: T): T => {
  if (Array.isArray(value)) return value.map(withoutUndefined) as T;
  if (typeof value !== 'object' || value === null || value instanceof Blob) return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) =>
      item === undefined ? [] : [[key, withoutUndefined(item)]]
    )
  ) as T;
};

/** Whether two items hold the same, whatever the order of their fields. */
export const isSameContent = (a: unknown, b: unknown) => describeContent(a) === describeContent(b);

const describeContent = (item: unknown) =>
  JSON.stringify(item, (_key, value: unknown) =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value
  );

export const parseWith =
  <T>(schema: z.ZodType<T>) =>
  (value: unknown): T | null => {
    const result = schema.safeParse(value);
    return result.success ? withoutUndefined(result.data) : null;
  };

/**
 * An id made from content, for a copy of something whose own id is taken. The same content gives
 * the same id, so restoring a file twice finds the copy instead of adding another.
 */
export const deriveId = async (...parts: readonly string[]) => {
  const bytes = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(parts)))
  ).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
};
