import { useCallback } from 'react';
import { useNavigate } from 'react-router';
import { useStore } from 'jotai';
import { toast } from 'sonner';

import {
  assistantsAtom,
  enqueuePersistence,
  interruptPendingRequests,
  getDefaultThread,
  refreshThreadsAtom,
  removeThreadMessagesAtom,
  threadMessagesAtom,
  waitForPersistence,
  workspaceReadyAtom,
  type IMessage,
  type IThreads,
} from '@/store';
import { getActiveProfile } from '@/utils/assistants';
import { formatList } from '@/hooks/useFileDrop';
import {
  getActiveWorkspaceAccount,
  getMessages,
  removeChats,
  THREAD_VERSION,
  updateThreads,
} from '@/utils/storage';
import { isTouchDevice, readFileAsDataUrl } from '@/utils';
import { countForks } from '@/utils/thread-forks';
import {
  isBackupFile,
  isJsonFile,
  MAX_IMPORT_MB,
  MAX_TOUCH_IMPORT_MB,
  parseThreadExport,
  type ForkImport,
  type ThreadImport,
  type ThreadImportResult,
} from '@/utils/thread-import';

type ImportedChat = { thread: IThreads[number]; messages: IMessage[] };
/** What one file held. */
type Imported = ImportedChat & { name: string; forks: ImportedChat[] };

const MAX_LISTED_SKIPS = 2;

/** "a.json isn't valid JSON, b.txt isn't a JSON file and 3 more." */
const describeSkipped = (skipped: readonly string[]) => {
  const listed = skipped.slice(0, MAX_LISTED_SKIPS);
  const more = skipped.length - listed.length;
  return `${formatList(more ? [...listed, `${more} more`] : listed)}.`;
};

/** Reads an example's file once, however many messages and forks name it. */
const createExampleReader = () => {
  const files = new Map<string, Promise<{ type: string; dataUrl: string } | null>>();
  return (address: string) => {
    let file = files.get(address);
    if (!file) {
      file = fetch(address)
        .then((response) => response.blob())
        .then(async (blob) => ({ type: blob.type, dataUrl: await readFileAsDataUrl(blob) }))
        .catch(() => null);
      files.set(address, file);
    }
    return file;
  };
};

/**
 * An example chat names its files by their address on this site. A model is sent the file itself, so
 * a chat made from one needs its content. A missing file is answered with a page, hence the check.
 */
const embedExampleFiles = (
  messages: readonly IMessage[],
  readExample: ReturnType<typeof createExampleReader>
) =>
  Promise.all(
    messages.map(async (message) => {
      if (!message.imageAttachments?.some(({ dataUrl }) => dataUrl.startsWith('/demo/'))) {
        return message;
      }
      const imageAttachments = await Promise.all(
        message.imageAttachments.map(async (file) => {
          if (!file.dataUrl.startsWith('/demo/')) return file;
          const example = await readExample(file.dataUrl);
          return example?.type === file.mediaType ? { ...file, dataUrl: example.dataUrl } : file;
        })
      );
      return { ...message, imageAttachments };
    })
  );

/** A chat name short enough for a toast button. */
const shortName = (name: string) => (name.length > 24 ? `${name.slice(0, 23).trimEnd()}…` : name);

const readFile = async (file: File): Promise<ThreadImportResult> => {
  if (isBackupFile(file)) {
    return {
      ok: false,
      reason: 'looks like a PolyChat backup, which you can restore in Settings > Backup',
    };
  }
  if (!isJsonFile(file)) return { ok: false, reason: "isn't a JSON file" };
  const maxMegabytes = isTouchDevice() ? MAX_TOUCH_IMPORT_MB : MAX_IMPORT_MB;
  if (file.size > maxMegabytes * 1024 * 1024) {
    return { ok: false, reason: `is larger than ${maxMegabytes} MB` };
  }
  try {
    return parseThreadExport(await file.text());
  } catch {
    return { ok: false, reason: "couldn't be read" };
  }
};

/**
 * Imports chats exported as JSON, each as a new chat of its own: never merged with or replacing
 * one already here, and without the pin or incognito it had. Forks in its file come in under it. One
 * chat opens; several offer to open the first. A toast says what came in and what was skipped, and
 * why. `onDone` runs before that toast, so whatever started the import (the phone's sidebar sheet)
 * can close first.
 */
export const useThreadImport = ({ onDone }: { onDone?: () => void } = {}) => {
  const store = useStore();
  const navigate = useNavigate();

  return useCallback(
    async (files: readonly File[]) => {
      if (!files.length) return;
      // Chats load with the chat page: on a page opened straight to Compare they aren't there yet.
      if (!store.get(workspaceReadyAtom)) {
        onDone?.();
        toast.error("Chats can't be imported here yet", {
          description: 'Open a chat, then try again.',
        });
        return;
      }
      const accountId = getActiveWorkspaceAccount();
      const isStale = () => getActiveWorkspaceAccount() !== accountId;
      // One at a time, so several large files are never all in memory at once.
      const results: ThreadImportResult[] = [];
      const readExample = createExampleReader();
      for (const file of files) {
        const result = await readFile(file);
        if (result.ok) {
          for (const chat of [result.chat, ...result.forks]) {
            chat.messages = await embedExampleFiles(chat.messages, readExample);
          }
        }
        results.push(result);
      }
      if (isStale()) return;

      // One time for all, so forks keep the order of their file.
      const timestamp = Date.now();
      const toChat = (chat: ThreadImport | ForkImport): ImportedChat => {
        const base = getDefaultThread(chat.settings);
        // The file only names its assistant: the chat uses it when it is saved here too.
        const profile = getActiveProfile(store.get(assistantsAtom), base.settings);
        if (profile !== base.settings.profile) {
          base.settings = { ...base.settings, profile, assistant: undefined };
        }
        return {
          thread: {
            ...base,
            id: chat.id,
            metadata: {
              ...base.metadata,
              // Its forks are listed under it.
              name: 'fork' in chat ? chat.name : `${chat.name} (imported)`,
              nameSource: 'custom',
              timestamp,
              // Read back through getThreads, which migrates an older export's settings.
              version: Math.min(chat.version ?? THREAD_VERSION, THREAD_VERSION),
              ...('fork' in chat && { fork: chat.fork }),
            },
          },
          // A video the provider had already taken is not offered as a Retry, which bills another.
          messages: interruptPendingRequests({ chat: chat.messages }).chat,
        };
      };

      const imported: Imported[] = [];
      const skipped: string[] = [];
      results.forEach((result, index) => {
        if (!result.ok) {
          skipped.push(`${files[index].name} ${result.reason}`);
          return;
        }
        const { chat, forks } = result;
        imported.push({ ...toChat(chat), name: chat.name, forks: forks.map(toChat) });
      });
      const chats = imported.flatMap(({ forks, ...chat }): ImportedChat[] => [chat, ...forks]);

      if (imported.length) {
        const ids = new Set<string>(chats.map(({ thread }) => thread.id));
        try {
          store.set(threadMessagesAtom, (current) => ({
            ...current,
            ...Object.fromEntries(chats.map(({ thread, messages }) => [thread.id, messages])),
          }));
          await enqueuePersistence(() =>
            updateThreads((threads) => [...chats.map(({ thread }) => thread), ...threads])
          );
          // Messages on disk too, so the chat opens from storage like any other. The message save
          // reports no failure of its own (a full disk, say), so what is stored is checked.
          await waitForPersistence();
          const stored = await getMessages([...ids]);
          if (![...ids].every((id) => stored[id]?.length)) throw new Error('Messages not saved');
        } catch (error) {
          console.error('Failed to import chats', error);
          // Nothing half-imported is kept: no record without its messages, nor the reverse.
          for (const id of ids) store.set(removeThreadMessagesAtom, id);
          await enqueuePersistence(() => removeChats(() => [...ids])).catch((cleanupError) =>
            console.error('Failed to undo an import', cleanupError)
          );
          if (!isStale()) {
            onDone?.();
            toast.error(
              imported.length === 1 ? "Couldn't import the chat" : "Couldn't import the chats"
            );
          }
          return;
        } finally {
          store.set(refreshThreadsAtom);
        }
        // Signed out or switched account meanwhile: the chats are that account's, not this one's.
        if (isStale()) return;
      }

      onDone?.();
      const open = (thread: IThreads[number]) => {
        if (!isStale()) navigate(`/${thread.id}`);
      };
      const forkCount = chats.length - imported.length;
      const skippedDetail = skipped.length ? `Skipped: ${describeSkipped(skipped)}` : undefined;

      if (!imported.length) {
        toast.error(files.length === 1 ? "Couldn't import the file" : "Couldn't import the files", {
          description: describeSkipped(skipped),
        });
      } else if (imported.length === 1) {
        open(imported[0].thread);
        toast.success(
          `Imported "${imported[0].name}"${forkCount ? ` and its ${countForks(forkCount)}` : ''}`,
          { description: skippedDetail }
        );
      } else {
        toast.success(
          `Imported ${imported.length} chats${forkCount ? ` and ${forkCount === 1 ? '1 fork' : countForks(forkCount)}` : ''}`,
          {
            description: skippedDetail,
            action: {
              label: `Open "${shortName(imported[0].name)}"`,
              onClick: () => open(imported[0].thread),
            },
          }
        );
      }
    },
    [navigate, onDone, store]
  );
};
