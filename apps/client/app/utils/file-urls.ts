/*
 * Addresses for pictures kept apart from their messages (`utils/stored-files.ts`). Everything that
 * shows one shares its address, which is revoked once nothing has shown it for a while.
 */
import type { ImageAttachment } from 'utils';

import { isDrawableImage } from '@/utils';
import { getActiveWorkspaceAccount } from '@/utils/lforage';
import { readStoredFile } from '@/utils/stored-files';

/** So the pictures of a chat opened again soon are there at once. */
const KEEP_MS = 30_000;

export interface FileUrl {
  url: string;
  type: string;
  size: number;
  /** Nothing when the browser can't show it. */
  width?: number;
  height?: number;
}

interface Entry {
  file: ImageAttachment;
  /** One for each place that shows it. */
  listeners: Set<() => void>;
  /** Undefined until it was read, and null when this browser no longer has it. */
  read?: FileUrl | null;
  timer?: ReturnType<typeof setTimeout>;
}

const entries = new Map<string, Entry>();
const waiting: string[] = [];
let isReading = false;

/** The same content may be kept under two types, and another account may not have it. */
export const getFileUrlKey = ({ fileId, mediaType }: ImageAttachment) =>
  `${getActiveWorkspaceAccount()} ${fileId} ${mediaType}`;

const measure = async (url: string) => {
  const image = new Image();
  image.src = url;
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = reject;
  });
  return { width: image.naturalWidth, height: image.naturalHeight };
};

/** With its size, so the page can keep its place before it is drawn. */
const read = async (file: ImageAttachment): Promise<FileUrl | null> => {
  // By its own type alone: what the content looks like must never make it an SVG.
  const blob = isDrawableImage(file) ? await readStoredFile(file) : null;
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  const { width, height } = await measure(url).catch(() => ({ width: 0, height: 0 }));
  return {
    url,
    type: blob.type,
    size: blob.size,
    ...(width && height && { width, height }),
  };
};

const remove = (key: string, { read, timer }: Entry) => {
  clearTimeout(timer);
  entries.delete(key);
  if (read) URL.revokeObjectURL(read.url);
};

const keepForNow = (key: string, entry: Entry) => {
  // One that is missing is looked for again: attaching the same file brings it back.
  if (entry.read === null) remove(key, entry);
  else entry.timer = setTimeout(() => remove(key, entry), KEEP_MS);
};

/**
 * One at a time, as each is held in memory while its content is checked. The last asked for goes
 * first: a chat opens at its end.
 */
const readWaiting = async () => {
  if (isReading) return;
  isReading = true;
  for (let key = waiting.pop(); key !== undefined; key = waiting.pop()) {
    const entry = entries.get(key);
    if (!entry || entry.read !== undefined) continue;
    if (!entry.listeners.size) {
      remove(key, entry);
      continue;
    }
    const file = await read(entry.file).catch((error) => {
      console.error('Failed to show a picture', error);
      return null;
    });
    if (entries.get(key) !== entry) {
      if (file) URL.revokeObjectURL(file.url);
      continue;
    }
    entry.read = file;
    if (!entry.listeners.size && !file) remove(key, entry);
    entry.listeners.forEach((listener) => listener());
  }
  isReading = false;
};

/** Holds the picture's address until the function it returns is called. */
export const holdFileUrl = (key: string, file: ImageAttachment, onRead: () => void) => {
  const entry = entries.get(key) ?? { file, listeners: new Set() };
  clearTimeout(entry.timer);
  entry.listeners.add(onRead);
  entries.set(key, entry);
  // Asked for again while it waits, it moves to the front. Its older place is passed over.
  if (entry.read === undefined) {
    waiting.push(key);
    // Once all that render together have asked.
    queueMicrotask(() => void readWaiting());
  }
  return () => {
    if (entry.listeners.delete(onRead) && !entry.listeners.size) keepForNow(key, entry);
  };
};

/** The address if it is known by now: see `read` of an entry. */
export const peekFileUrl = (key: string) => entries.get(key)?.read;
