import { z } from 'zod';

import { BackupFileError, type BackupFileProblem } from './messages';
import { isStoredMedia, type BackupEntry, type StoredMedia } from './section';

/*
 * The backup file: gzipped JSON Lines, so neither side ever holds all of it.
 *
 *   {"format":"polychat-backup","version":1,"createdAt":"...","sections":[{id,label,version}]}
 *   {"section":"chats","item":{...}}                             one line per item
 *   {"section":"videos","media":{"key":"...","type":"video/mp4","size":123}}
 *   {"data":"<base64>"}                                          until `size` bytes have come
 *   {"end":true,"lines":4}                                       missing when the file is cut off
 *
 * A file is outside input: how much one line, one media file and the whole may unpack to is capped.
 */
const FORMAT = 'polychat-backup';
export const BACKUP_VERSION = 1;

const MB = 1024 * 1024;
/** Divides by 3, so every chunk but the last is base64 without padding. */
const CHUNK_BYTES = 3 * MB;
const MAX_MEDIA_BYTES = 1024 * MB;
const MAX_HEADER_CHARS = 64 * 1024;

export const backupLimits = {
  lineChars: 256 * MB,
  /** A real backup is mostly media, which barely shrinks, or text that fits in memory anyway. */
  unpackedChars: (fileBytes: number) => Math.max(1024 * MB, fileBytes * 10),
};

const headerSchema = z.object({
  createdAt: z.iso.datetime(),
  sections: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        label: z.string().min(1).max(60),
        version: z.number().int().positive(),
      })
    )
    .max(200),
});
export type BackupHeader = z.infer<typeof headerSchema>;

const lineSchema = z.union([
  z.object({ section: z.string(), item: z.record(z.string(), z.unknown()) }),
  z.object({
    section: z.string(),
    media: z.object({
      key: z.string().min(1).max(500),
      type: z.string().max(200),
      size: z.number().int().nonnegative().max(MAX_MEDIA_BYTES),
    }),
  }),
  z.object({ data: z.string() }),
  z.object({ dropped: z.literal(true) }),
  z.object({ end: z.literal(true), lines: z.number() }),
]);

export const isBackupSupported = () =>
  typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';

const toBase64 = (bytes: Uint8Array) => {
  let binary = '';
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return btoa(binary);
};

const fromBase64 = (text: string) => {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
};

/** Gathers bytes into Blobs as they come: browsers keep a large Blob on disk, not in memory. */
const createBlobBuilder = () => {
  const done: Blob[] = [];
  let recent: BlobPart[] = [];
  let recentBytes = 0;
  const settle = () => {
    if (recent.length) done.push(new Blob(recent));
    recent = [];
    recentBytes = 0;
  };
  return {
    add: (bytes: Uint8Array) => {
      recent.push(bytes as Uint8Array<ArrayBuffer>);
      recentBytes += bytes.length;
      if (recentBytes >= 8 * MB) settle();
    },
    build: (type: string) => {
      settle();
      return new Blob(done, { type });
    },
  };
};

export const createBackupWriter = async (header: BackupHeader) => {
  if (!isBackupSupported()) throw new BackupFileError('unsupported');
  const gzip = new CompressionStream('gzip');
  const input = gzip.writable.getWriter();
  const encoder = new TextEncoder();
  const output = createBlobBuilder();
  const collected = (async () => {
    const reader = gzip.readable.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      output.add(value);
    }
  })();
  // Reported by the write that hits it, or by finish.
  collected.catch(() => undefined);

  let lines = 0;
  const writeText = async (line: string) => {
    await input.write(encoder.encode(`${line}\n`));
    lines += 1;
  };
  const writeLine = (value: object) => writeText(JSON.stringify(value));
  await writeLine({ format: FORMAT, version: BACKUP_VERSION, ...header });

  const addMedia = async (
    section: string,
    { key, blob }: StoredMedia,
    onProgress?: (bytes: number) => void
  ) => {
    if (blob.size > MAX_MEDIA_BYTES) return false;
    await writeLine({ section, media: { key, type: blob.type, size: blob.size } });
    for (let start = 0; start < blob.size; start += CHUNK_BYTES) {
      let bytes: Uint8Array;
      try {
        bytes = new Uint8Array(await blob.slice(start, start + CHUNK_BYTES).arrayBuffer());
        // Data lost on disk can read as nothing, and all that comes after it would be unreadable.
        if (bytes.length !== Math.min(CHUNK_BYTES, blob.size - start)) throw new Error('Cut short');
      } catch (error) {
        console.error('Failed to read media for a backup', error);
        await writeLine({ dropped: true });
        return false;
      }
      await writeLine({ data: toBase64(bytes) });
      onProgress?.(bytes.length);
    }
    return true;
  };

  return {
    /** False when the entry is too large, or can't be read, and so was left out. */
    add: async (section: string, entry: BackupEntry, onProgress?: (bytes: number) => void) => {
      if (isStoredMedia(entry)) return addMedia(section, entry, onProgress);
      let line: string;
      try {
        line = JSON.stringify({ section, item: entry });
      } catch (error) {
        // Longer than any string can be.
        if (error instanceof RangeError) return false;
        throw error;
      }
      if (line.length > backupLimits.lineChars) return false;
      await writeText(line);
      return true;
    },
    finish: async () => {
      await writeLine({ end: true, lines });
      await input.close();
      await collected;
      return output.build('application/gzip');
    },
    cancel: () => input.abort().catch(() => undefined),
  };
};

interface ReadOptions {
  /** How much of the file has been read, from 0 to 1. */
  onProgress?: (fraction: number) => void;
  /** Checks media without unpacking it; its Blob is then empty. */
  skipMedia?: boolean;
}

async function* readLines(file: Blob, { onProgress }: ReadOptions) {
  const start = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const isGzip = start[0] === 0x1f && start[1] === 0x8b;
  // Safari unpacks a download by itself, so the lines may come as plain text.
  if (!isGzip && start[0] !== 0x7b) throw new BackupFileError('foreign');

  // Small steps: when a file is cut off, what its last step unpacked to is lost.
  const step = Math.min(MB, Math.max(16 * 1024, Math.ceil(file.size / 1000)));
  let offset = 0;
  const source = new ReadableStream<BufferSource>(
    {
      pull: async (controller) => {
        if (offset >= file.size) {
          controller.close();
          return;
        }
        const bytes = await file.slice(offset, offset + step).arrayBuffer();
        offset += step;
        onProgress?.(Math.min(1, offset / file.size));
        controller.enqueue(bytes);
      },
    },
    { highWaterMark: 0 }
  );
  const reader = (isGzip ? source.pipeThrough(new DecompressionStream('gzip')) : source)
    .pipeThrough(new TextDecoderStream('utf-8', { fatal: true }))
    .getReader();

  const limit = backupLimits.unpackedChars(file.size);
  let total = 0;
  let line: string[] = [];
  let lineChars = 0;
  let isHeader = true;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      let from = 0;
      for (let end = value.indexOf('\n'); end !== -1; end = value.indexOf('\n', from)) {
        line.push(value.slice(from, end));
        yield line.join('');
        line = [];
        lineChars = 0;
        isHeader = false;
        from = end + 1;
      }
      line.push(value.slice(from));
      lineChars += value.length - from;
      if (isHeader && lineChars > MAX_HEADER_CHARS) throw new BackupFileError('foreign');
      if (lineChars > backupLimits.lineChars || total > limit) throw new BackupFileError('damaged');
    }
  } catch (error) {
    // Bad gzip, bad text, or a file that is gone since it was picked.
    throw error instanceof BackupFileError ? error : new BackupFileError('damaged');
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  if (lineChars) throw new BackupFileError(isHeader ? 'foreign' : 'damaged');
}

const parseLine = (line: string): unknown => {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
};

export interface BackupRecord {
  section: string;
  value: Record<string, unknown> | StoredMedia;
  /** About how much memory or storage it takes. */
  bytes: number;
}

/**
 * Opens a backup. `records` throws a "damaged" BackupFileError where the file stops making sense;
 * what came before it is whole and can be used.
 */
export const openBackup = async (file: Blob, options: ReadOptions = {}) => {
  if (!isBackupSupported()) throw new BackupFileError('unsupported');
  const lines = readLines(file, options);
  const first = parseLine((await lines.next()).value ?? '') as
    { format?: unknown; version?: unknown } | undefined;
  const refuse = async (problem: BackupFileProblem) => {
    await lines.return(undefined);
    throw new BackupFileError(problem);
  };
  if (first?.format !== FORMAT || typeof first.version !== 'number') return refuse('foreign');
  if (first.version > BACKUP_VERSION) return refuse('newer');
  const header = headerSchema.safeParse(first);
  if (!header.success) return refuse('damaged');
  return { header: header.data, records: readRecords(lines, options) };
};

async function* readRecords(
  lines: AsyncGenerator<string, void>,
  { skipMedia = false }: ReadOptions
): AsyncGenerator<BackupRecord> {
  const damaged = () => new BackupFileError('damaged');
  let count = 1;
  let hasEnded = false;
  let open:
    | {
        section: string;
        media: { key: string; type: string; size: number };
        bytes: number;
        content: ReturnType<typeof createBlobBuilder>;
      }
    | undefined;

  for await (const text of lines) {
    const parsed = lineSchema.safeParse(parseLine(text));
    if (!parsed.success || hasEnded) throw damaged();
    const line = parsed.data;
    if ('end' in line) {
      if (open || line.lines !== count) throw damaged();
      hasEnded = true;
      continue;
    }
    count += 1;

    if (Boolean(open) !== ('data' in line || 'dropped' in line)) throw damaged();
    if ('item' in line) {
      yield { section: line.section, value: line.item, bytes: text.length };
      continue;
    }
    if ('dropped' in line) {
      open = undefined;
      continue;
    }
    if ('media' in line) open = { ...line, bytes: 0, content: createBlobBuilder() };
    else if (open) {
      const padding = line.data.endsWith('==') ? 2 : line.data.endsWith('=') ? 1 : 0;
      open.bytes += (line.data.length / 4) * 3 - padding;
      if (open.bytes > open.media.size) throw damaged();
      if (!skipMedia) {
        try {
          open.content.add(fromBase64(line.data));
        } catch {
          throw damaged();
        }
      }
    }
    if (open && open.bytes === open.media.size) {
      const { section, media, content } = open;
      open = undefined;
      yield {
        section,
        value: { key: media.key, blob: content.build(media.type) },
        bytes: media.size,
      };
    }
  }
  if (!hasEnded) throw damaged();
}
