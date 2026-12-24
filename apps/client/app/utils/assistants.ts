import { modelProviderLabels, type enabledModelsType, type modelProviderType } from 'utils';

import type { IThreadSettings } from '@/store';

/**
 * Assistants a person writes themselves. A chat using one is sent as the `custom` profile with the
 * assistant's instructions, so the server knows nothing of them. The chat keeps only a reference.
 * Run `utils/assistants.test.ts` (see its header) after changing it.
 */
export interface Assistant {
  id: string;
  name: string;
  instructions: string;
  /** Picking the assistant switches the chat to this model. Unset, the chat keeps its own. */
  model?: AssistantModel;
  createdAt: number;
}

export interface AssistantModel {
  name: enabledModelsType;
  provider: modelProviderType;
  /** What the model was listed as, for when its key is locked or gone. */
  text: string;
}

export type AssistantDraft = Pick<Assistant, 'name' | 'instructions' | 'model'>;

/** The name says what a chat used once the assistant is deleted. */
export type AssistantRef = Pick<Assistant, 'id' | 'name'>;

export const MAX_ASSISTANTS = 20;
export const MAX_ASSISTANT_NAME = 30;
/** What the server accepts too (`customInstructions` in packages/utils/src/schemas.ts). */
export const MAX_ASSISTANT_INSTRUCTIONS = 4000;

/**
 * The assistant made from the single "Custom instructions" text older versions kept. Chats set to
 * Custom back then hold no reference, so one without a reference means this one.
 */
export const LEGACY_ASSISTANT_ID = 'custom';

/** How many the row above an empty chat shows before "More". */
const MAX_ROW_ASSISTANTS = 5;

export const emptyAssistantDraft: AssistantDraft = { name: '', instructions: '' };

/** Unsaved text, with the saved version an edit started from. */
export type UnsavedAssistant = AssistantDraft & { base?: AssistantDraft };

type AssistantSettings = Pick<IThreadSettings<enabledModelsType>, 'profile' | 'assistant'>;

export const toAssistantSettings = ({ id, name }: AssistantRef): AssistantSettings => ({
  profile: 'custom',
  assistant: { id, name },
});

/** The saved assistant a chat uses, if it uses one that still exists. */
export const findAssistant = (
  assistants: readonly Assistant[],
  { profile, assistant }: AssistantSettings
) =>
  profile === 'custom'
    ? assistants.find(({ id }) => id === (assistant?.id ?? LEGACY_ASSISTANT_ID))
    : undefined;

/** The profile a chat answers with: Normal once its assistant is deleted. */
export const getActiveProfile = (assistants: readonly Assistant[], settings: AssistantSettings) =>
  settings.profile === 'custom' && !findAssistant(assistants, settings)
    ? 'normal'
    : settings.profile;

/** The name of the deleted assistant a chat still refers to. */
export const getDeletedAssistantName = (
  assistants: readonly Assistant[],
  settings: AssistantSettings
) =>
  settings.profile === 'custom' && !findAssistant(assistants, settings)
    ? settings.assistant?.name
    : undefined;

export const sortAssistants = (assistants: readonly Assistant[]) =>
  [...assistants].sort((a, b) => b.createdAt - a.createdAt);

/** The newest few, with `keptId` in the last place when it is an older one. */
export const getRowAssistants = (assistants: readonly Assistant[], keptId?: string) => {
  const newest = assistants.slice(0, MAX_ROW_ASSISTANTS);
  const kept = assistants.slice(MAX_ROW_ASSISTANTS).find(({ id }) => id === keptId);
  return kept ? [...newest.slice(0, -1), kept] : newest;
};

/** The old "Custom instructions" text as an assistant, or nothing when there was none. */
export const migrateCustomInstructions = (customInstructions: string | undefined): Assistant[] => {
  const instructions = customInstructions?.trim();
  return instructions
    ? [{ id: LEGACY_ASSISTANT_ID, name: 'Custom', instructions, createdAt: Date.now() }]
    : [];
};

export interface AssistantProblems {
  name?: string;
  instructions?: string;
  /** Not about a field: the list is full. */
  form?: string;
}

export const ASSISTANT_LIMIT_TEXT = `You have ${MAX_ASSISTANTS} assistants, the most you can save. Delete one to add another.`;

/** What stops a draft from being saved over `id`, or as a new assistant without one. */
export const getAssistantProblems = (
  { name, instructions }: AssistantDraft,
  assistants: readonly Assistant[],
  id?: string
): AssistantProblems => {
  const problems: AssistantProblems = {};
  const cleanName = name.trim();
  const isTaken = assistants.some(
    (other) => other.id !== id && other.name.toLowerCase() === cleanName.toLowerCase()
  );
  if (!cleanName) problems.name = 'Add a name.';
  else if (cleanName.length > MAX_ASSISTANT_NAME)
    problems.name = `Use ${MAX_ASSISTANT_NAME} characters or fewer.`;
  else if (isTaken) problems.name = 'You already have an assistant with this name.';

  const over = instructions.trim().length - MAX_ASSISTANT_INSTRUCTIONS;
  if (!instructions.trim()) problems.instructions = 'Add instructions.';
  // How far over is in the counter: here it would be announced again with every key.
  else if (over > 0) problems.instructions = 'Too long. Shorten it to save.';
  if (!id && assistants.length >= MAX_ASSISTANTS) problems.form = ASSISTANT_LIMIT_TEXT;
  return problems;
};

/** Thrown when the stored list, which another tab may have changed, refuses a save. */
export class AssistantProblemError extends Error {
  constructor(readonly problems: AssistantProblems) {
    super('The assistant could not be saved.');
  }
}

/** An edit over what is saved now: fields it left alone follow changes made in another tab. */
export const rebaseDraft = (
  { base, ...draft }: UnsavedAssistant,
  saved?: AssistantDraft
): AssistantDraft =>
  base && saved
    ? {
        name: draft.name === base.name ? saved.name : draft.name,
        instructions:
          draft.instructions === base.instructions ? saved.instructions : draft.instructions,
        model: draft.model?.name === base.model?.name ? saved.model : draft.model,
      }
    : draft;

/** The list with a draft saved over `id` (added back if another tab deleted it), or added. */
export const saveAssistantDraft = (
  assistants: readonly Assistant[],
  unsaved: UnsavedAssistant,
  { id, newId, now }: { id?: string; newId: string; now: number }
) => {
  const existing = assistants.find((assistant) => assistant.id === id);
  const draft = rebaseDraft(unsaved, existing);
  const problems = getAssistantProblems(draft, assistants, existing?.id);
  if (Object.keys(problems).length) throw new AssistantProblemError(problems);
  const saved: Assistant = {
    id: id ?? newId,
    name: draft.name.trim(),
    instructions: draft.instructions.trim(),
    ...(draft.model && { model: draft.model }),
    createdAt: existing?.createdAt ?? now,
  };
  return {
    saved,
    assistants: sortAssistants([saved, ...assistants.filter((other) => other.id !== saved.id)]),
  };
};

const withNumber = (name: string, count: number) => {
  const suffix = ` (${count})`;
  return name.slice(0, MAX_ASSISTANT_NAME - suffix.length).trimEnd() + suffix;
};

/** Whether `name` is what `restoreAssistant` makes of `original` when that is taken. */
export const isNumberedName = (name: string, original: string) => {
  const count = Number(/ \((\d+)\)$/.exec(name)?.[1]);
  return count >= 2 && name === withNumber(original, count);
};

/** The list with a deleted assistant back, renamed if its name was taken meanwhile. */
export const restoreAssistant = (assistants: readonly Assistant[], deleted: Assistant) => {
  const existing = assistants.find(({ id }) => id === deleted.id);
  if (existing) return { restored: existing, assistants: [...assistants] };
  if (assistants.length >= MAX_ASSISTANTS) {
    throw new AssistantProblemError({ form: ASSISTANT_LIMIT_TEXT });
  }
  const taken = new Set(assistants.map(({ name }) => name.toLowerCase()));
  let { name } = deleted;
  for (let count = 2; taken.has(name.toLowerCase()); count += 1) {
    name = withNumber(deleted.name, count);
  }
  const restored = { ...deleted, name };
  return { restored, assistants: sortAssistants([restored, ...assistants]) };
};

export const isSameDraft = (a: AssistantDraft, b: AssistantDraft) =>
  a.name === b.name && a.instructions === b.instructions && a.model?.name === b.model?.name;

type KeyStatus = 'ready' | 'locked' | 'missing';

/**
 * Whether an assistant's preferred model can be used now, and if not, why. One a ready key
 * doesn't list is used anyway, since providers leave some models out of their lists. Not Ollama:
 * its list is what is installed.
 */
export const getPreferredModelBlocker = (
  model: AssistantModel,
  {
    listedType,
    isListLoaded,
    isHosted,
    isSignedIn,
    keyStatus,
  }: {
    /** What the picker lists the model as, if it does. */
    listedType?: 'text' | 'image' | 'video';
    /** The provider's models are listed, so a missing one is really missing. */
    isListLoaded: boolean;
    isHosted: boolean;
    isSignedIn: boolean;
    keyStatus: KeyStatus;
  }
): { text: string; needsKey?: boolean } | null => {
  if (listedType && listedType !== 'text') return { text: `${model.text} isn't available.` };
  if (keyStatus === 'locked') return { text: `${model.text} is still locked.` };
  if (model.provider === 'ollama' && keyStatus === 'ready' && isListLoaded && !listedType) {
    return { text: `${model.text} isn't on your Ollama server.` };
  }
  if (keyStatus === 'ready' || (isHosted && isSignedIn)) return null;
  const key =
    model.provider === 'ollama' ? 'Ollama server' : `${modelProviderLabels[model.provider]} key`;
  return {
    text: isHosted
      ? `Sign in or add your ${key} to use ${model.text}.`
      : `${model.text} needs your ${key}.`,
    needsKey: true,
  };
};
