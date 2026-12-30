import { z } from 'zod';
import { cleanMemory, MAX_MEMORY_CHARS } from 'utils';

import {
  MEMORY_LIMIT_TEXT,
  MemoryProblemError,
  restoreMemory,
  type Memory,
} from '@/utils/memories';
import { updateMemories } from '@/utils/storage';

import { defineSection, deriveId, exact, idSchema, parseWith, plural, timeSchema } from './section';

const schema = exact<Memory>({
  id: idSchema,
  text: z.string().transform(cleanMemory).pipe(z.string().min(1).max(MAX_MEMORY_CHARS)),
  createdAt: timeSchema,
});

/** A memory that was changed here stays, and the one in the file comes in beside it. */
export const memoriesSection = defineSection<Memory>({
  label: 'Memories',
  version: 1,
  describe: plural('memory', 'memories'),
  read: async function* () {
    yield* await updateMemories();
  },
  parse: parseWith(schema),
  createRestorer: ({ write }) => ({
    add: async (items) => {
      const withCopyIds = await Promise.all(
        items.map(async (item) => ({ item, copyId: await deriveId(item.id, item.text) }))
      );
      const none = { added: 0, copied: 0, kept: 0, different: 0, failed: 0, note: '' };
      let outcome = none;
      await write(() =>
        updateMemories((stored) => {
          // It may run twice (`withRoom` in `db.ts`).
          outcome = { ...none };
          let memories = stored;
          for (const { item, copyId } of withCopyIds) {
            if (memories.some(({ text }) => text === item.text)) {
              outcome.kept += 1;
              continue;
            }
            if (memories.some(({ id }) => id === copyId)) {
              outcome.kept += 1;
              outcome.different += 1;
              continue;
            }
            const isTaken = memories.some(({ id }) => id === item.id);
            try {
              memories = restoreMemory(memories, isTaken ? { ...item, id: copyId } : item);
              outcome.added += 1;
              if (isTaken) outcome.copied += 1;
            } catch (error) {
              if (!(error instanceof MemoryProblemError)) throw error;
              outcome.failed += 1;
              outcome.note = MEMORY_LIMIT_TEXT;
            }
          }
          return memories;
        })
      );
      return outcome;
    },
  }),
});
