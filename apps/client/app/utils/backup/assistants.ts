import { z } from 'zod';
import { modelProviders } from 'utils';

import {
  ASSISTANT_LIMIT_TEXT,
  AssistantProblemError,
  isNumberedName,
  MAX_ASSISTANT_INSTRUCTIONS,
  MAX_ASSISTANT_NAME,
  restoreAssistant,
  type Assistant,
  type AssistantModel,
} from '@/utils/assistants';
import { updateAssistants } from '@/utils/storage';
import { optional } from '@/utils/thread-import';

import {
  defineSection,
  deriveId,
  exact,
  idSchema,
  parseWith,
  plural,
  text,
  timeSchema,
} from './section';

const schema = exact<Assistant>({
  id: idSchema,
  name: z.string().trim().min(1).max(MAX_ASSISTANT_NAME),
  instructions: z.string().trim().min(1).max(MAX_ASSISTANT_INSTRUCTIONS),
  model: optional(
    exact<AssistantModel>({
      name: text<AssistantModel['name']>(),
      provider: z.enum(modelProviders),
      text: z.string(),
    })
  ),
  createdAt: timeSchema,
});

/**
 * Whether the assistant here is the file's: the same, or with the number it was given when it came
 * in because its name was taken. While that name is free, a number is the person's own change.
 */
const isSame = (here: Assistant, item: Assistant, assistants: readonly Assistant[]) =>
  here.instructions === item.instructions &&
  here.model?.name === item.model?.name &&
  (here.name === item.name ||
    (isNumberedName(here.name, item.name) &&
      assistants.some(
        ({ id, name }) => id !== here.id && name.toLowerCase() === item.name.toLowerCase()
      )));

/** An assistant that reads differently here stays, and the one in the file comes in beside it. */
export const assistantsSection = defineSection<Assistant>({
  label: 'Assistants',
  version: 1,
  describe: plural('assistant'),
  read: async function* () {
    yield* await updateAssistants();
  },
  parse: parseWith(schema),
  createRestorer: ({ write }) => ({
    add: async (items) => {
      const withCopyIds = await Promise.all(
        items.map(async (item) => ({
          item,
          copyId: await deriveId(item.id, item.name, item.instructions, item.model?.name ?? ''),
        }))
      );
      const none = { added: 0, copied: 0, kept: 0, different: 0, failed: 0, note: '' };
      let outcome = none;
      await write(() =>
        updateAssistants((stored) => {
          // It may run twice (`withRoom` in `db.ts`).
          outcome = { ...none };
          let assistants = stored;
          for (const { item, copyId } of withCopyIds) {
            const existing = assistants.find(({ id }) => id === item.id);
            if (existing && isSame(existing, item, assistants)) {
              outcome.kept += 1;
              continue;
            }
            const copy = assistants.find(({ id }) => id === copyId);
            if (copy) {
              outcome.kept += 1;
              if (!isSame(copy, item, assistants)) outcome.different += 1;
              continue;
            }
            try {
              ({ assistants } = restoreAssistant(
                assistants,
                existing ? { ...item, id: copyId } : item
              ));
              outcome.added += 1;
              if (existing) outcome.copied += 1;
            } catch (error) {
              if (!(error instanceof AssistantProblemError)) throw error;
              outcome.failed += 1;
              outcome.note = ASSISTANT_LIMIT_TEXT;
            }
          }
          return assistants;
        })
      );
      return outcome;
    },
  }),
});
