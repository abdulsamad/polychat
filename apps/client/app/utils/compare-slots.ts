import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { configurationKey } from '@/utils/compare-settings';
import type { CompareSlotSettings, ICompareRunColumn } from '@/utils/storage';

export const MIN_COMPARE_MODELS = 2;
/** Columns one run may fill. */
export const MAX_COMPARE_MODELS = 8;
/**
 * Columns that may run on the shared (hosted) keys in one run; the rest need the user's own key.
 * Every shared column is a request to PolyChat's API, so this bounds its load and spend.
 */
export const MAX_SHARED_COMPARE_MODELS = 4;
/** Past this many columns answers get hard to compare side by side; more are still allowed. */
export const COMFORTABLE_COMPARE_MODELS = 4;
/** Blind runs label columns by position, one letter per possible column. */
export const BLIND_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;

/** One model configuration to compare. The id is stable for the slot's lifetime. */
export interface CompareSlot {
  id: string;
  model: string;
  settings?: CompareSlotSettings;
  /** How many columns this configuration fills (1-3). */
  samples?: number;
}

type FindModel = (name: string) => ModelOption | undefined;

export const createCompareSlot = (
  model: string,
  extra: Pick<CompareSlot, 'settings' | 'samples'> = {}
): CompareSlot => ({
  id: crypto.randomUUID(),
  model,
  ...extra,
});

/** Columns the slots will produce; this is what the column limits apply to. */
export const countSlotColumns = (slots: readonly CompareSlot[]) =>
  slots.reduce((total, { samples }) => total + (samples ?? 1), 0);

/**
 * The output type of a run: that of its first slot whose model is known, text until there is one.
 * Models on the person's own key are unknown until it is unlocked and their list has loaded.
 */
export const getSlotsOutputType = (
  slots: readonly CompareSlot[],
  findModel: FindModel
): ModelOption['type'] => {
  for (const { model } of slots) {
    const option = findModel(model);
    if (option) return option.type;
  }
  return 'text';
};

/** Columns the slots would run on the shared keys. */
export const countSharedColumns = (
  slots: readonly CompareSlot[],
  isSharedModel: (name: string) => boolean
) => countSlotColumns(slots.filter(({ model }) => isSharedModel(model)));

/**
 * Slots for the configurations of saved columns, one per slot with its samples counted. Columns
 * keep the id of the slot they ran from, so reopening a run (or stepping through a suite) keeps
 * its panes. Older saved runs have no slot ids and fall back to the configuration, which is unique
 * within a run. `fixedOrder` sorts the slots by configuration, so an unvoted blind run's shuffled
 * column order is not copied into the visible slot order.
 *
 * A slot keeps room for its highest sample number, not just its column count: a follow-up drops
 * columns without an answer, so a slot may be left with only its second sample.
 */
export const slotsFromColumns = (
  columns: readonly Pick<ICompareRunColumn, 'model' | 'settings' | 'slotId' | 'sample'>[],
  { fixedOrder = false }: { fixedOrder?: boolean } = {}
) => {
  const slots = new Map<string, CompareSlot>();
  const counts = new Map<string, number>();
  for (const { model, settings, slotId, sample } of columns) {
    const key = configurationKey(model, settings);
    const group = slotId ?? `config:${key}`;
    const count = (counts.get(group) ?? 0) + 1;
    counts.set(group, count);
    const existing = slots.get(group);
    const slot = existing ?? {
      ...createCompareSlot(model, { settings }),
      ...(slotId ? { id: slotId } : {}),
    };
    const samples = Math.max(count, sample ?? 1, existing?.samples ?? 1);
    slots.set(group, samples > 1 ? { ...slot, samples } : slot);
  }
  const result = [...slots.values()];
  return fixedOrder
    ? result.sort((a, b) =>
        configurationKey(a.model, a.settings).localeCompare(configurationKey(b.model, b.settings))
      )
    : result;
};

const outputTypeNouns: Record<ModelOption['type'], string> = {
  text: 'chat',
  image: 'image',
  video: 'video',
};

/**
 * Why a model isn't known: it may be on a key that is still locked, in a list on its way, or in one
 * that didn't arrive.
 */
export type UnknownModelReason = 'locked' | 'loading' | 'unlisted';

const unknownModelProblems: Record<UnknownModelReason, { title: string; hint: string }> = {
  locked: { title: 'may need your saved keys.', hint: 'Unlock them, or pick another model.' },
  loading: { title: 'is still loading.', hint: 'Try again in a moment.' },
  unlisted: {
    title: "couldn't be loaded.",
    hint: 'Check your connection, or pick another model.',
  },
};

/** What blocks a slot from running, and how to fix it. */
export interface SlotProblem {
  kind: UnknownModelReason | 'unavailable' | 'mismatch' | 'duplicate' | 'shared-limit';
  title: string;
  hint: string;
}

/**
 * The problem of each slot that blocks a run, shown on that slot's panes. A slot has at most one,
 * in the order to fix them. Only the later of two identical slots is flagged, and only the slots
 * that push the run past the shared limit. `unknownBecause` says why a model may not be known yet.
 * `areNamesHidden` leaves duplicates out: a retry can make one in a blind run, and saying so would
 * tell which panes share a model.
 */
export const getSlotProblems = (
  slots: readonly CompareSlot[],
  runnableModels: readonly ModelOption[],
  findModel: FindModel,
  isSharedModel: (name: string) => boolean,
  unknownBecause?: UnknownModelReason,
  areNamesHidden = false
) => {
  const problems = new Map<string, SlotProblem>();
  const runnable = new Set(runnableModels.map(({ name }) => name));
  const outputType = getSlotsOutputType(slots, findModel);
  const seen = new Set<string>();
  let sharedColumns = 0;
  for (const { id, model, settings, samples = 1 } of slots) {
    const option = findModel(model);
    const key = configurationKey(model, settings);
    const isDuplicate = !areNamesHidden && seen.has(key);
    seen.add(key);
    if (!option && unknownBecause) {
      const { title, hint } = unknownModelProblems[unknownBecause];
      problems.set(id, { kind: unknownBecause, title: `${model} ${title}`, hint });
      continue;
    }
    if (!runnable.has(model)) {
      problems.set(id, {
        kind: 'unavailable',
        title: `${option?.text ?? model} isn't available.`,
        hint: 'Pick another model.',
      });
      continue;
    }
    if (option && option.type !== outputType) {
      problems.set(id, {
        kind: 'mismatch',
        title: `Can't mix ${outputTypeNouns[outputType]} and ${outputTypeNouns[option.type]} models.`,
        hint: `Pick a ${outputTypeNouns[outputType]} model.`,
      });
      continue;
    }
    if (isDuplicate) {
      problems.set(id, {
        kind: 'duplicate',
        title: 'Identical to another pane.',
        hint: 'Change a setting, or use samples.',
      });
      continue;
    }
    if (isSharedModel(model)) {
      sharedColumns += samples;
      if (sharedColumns > MAX_SHARED_COMPARE_MODELS) {
        problems.set(id, {
          kind: 'shared-limit',
          title: `Free models are limited to ${MAX_SHARED_COMPARE_MODELS} per run.`,
          hint: 'Pick a model on your own key, or remove one.',
        });
      }
    }
  }
  return problems;
};

/**
 * A problem in words, outside its pane. Answers sit in a shuffled order, so while a blind run is
 * unvoted (`isHidden`), naming a pane or its model would give the run away.
 */
export const describeSlotProblem = (
  { kind, title, hint }: SlotProblem,
  paneIndex: number,
  { isHidden, canVote }: { isHidden: boolean; canVote: boolean }
) => {
  if (!isHidden) return { title: `Pane ${paneIndex + 1}: ${title}`, hint };
  if (kind === 'loading') {
    return { title: 'Your models are still loading.', hint: 'Try again in a moment.' };
  }
  return {
    title: "A model can't run right now.",
    hint:
      kind === 'locked'
        ? 'Unlock your saved keys.'
        : kind === 'unlisted'
          ? 'Check your connection.'
          : canVote
            ? 'Vote to see which.'
            : 'Press Blind to see which.',
  };
};

/**
 * The model a new slot starts with: the run's type, not in use yet, and within the shared limit.
 * The same model may still be picked again to compare it under different settings.
 */
export const nextSlotModel = (
  slots: readonly CompareSlot[],
  runnableModels: readonly ModelOption[],
  findModel: FindModel,
  isSharedModel: (name: string) => boolean
) => {
  const outputType = getSlotsOutputType(slots, findModel);
  const hasSharedRoom = countSharedColumns(slots, isSharedModel) < MAX_SHARED_COMPARE_MODELS;
  const candidates = runnableModels.filter(
    ({ name, type }) => type === outputType && (hasSharedRoom || !isSharedModel(name))
  );
  const used = new Set(slots.map(({ model }) => model));
  return candidates.find(({ name }) => !used.has(name)) ?? candidates[0];
};

/**
 * Why ticking or unticking a model in the models list would break a column limit, or nothing
 * when it fits. Unticking removes every pane of the model; ticking adds one pane. A model of
 * another type may still be added: its pane explains the mismatch, and that is how a run
 * switches type (add the new models, then untick the old ones).
 */
export const getModelToggleBlocker = (
  slots: readonly CompareSlot[],
  model: string,
  isSharedModel: (name: string) => boolean
) => {
  const columns = countSlotColumns(slots);
  const modelColumns = countSlotColumns(slots.filter((slot) => slot.model === model));
  if (modelColumns) {
    return columns - modelColumns < MIN_COMPARE_MODELS
      ? `Keep at least ${MIN_COMPARE_MODELS} models to compare.`
      : undefined;
  }
  if (columns >= MAX_COMPARE_MODELS) {
    return `A comparison can have up to ${MAX_COMPARE_MODELS} models.`;
  }
  if (
    isSharedModel(model) &&
    countSharedColumns(slots, isSharedModel) >= MAX_SHARED_COMPARE_MODELS
  ) {
    return `Free models are limited to ${MAX_SHARED_COMPARE_MODELS} per run. Add your own key for more.`;
  }
  return undefined;
};

/** The parts of a run column that tie it to the slot it came from. */
export type PaneColumn = Pick<ICompareRunColumn, 'id' | 'model' | 'settings' | 'sample' | 'slotId'>;

/** One pane of the compare track: a slot's sample, with the run's column while it still matches. */
export interface ComparePane<C extends PaneColumn = PaneColumn> {
  /**
   * The column id for a result, `${slot.id}:${sample}` for a setup card. A result never reuses a
   * setup card's node, so a blind run's shuffle cannot be followed through any animation.
   */
  key: string;
  slot: CompareSlot;
  /** 1-based; samples are labelled only when the slot has several. */
  sample: number;
  column?: C;
}

const setupPane = <C extends PaneColumn>(slot: CompareSlot, sample: number): ComparePane<C> => ({
  key: `${slot.id}:${sample}`,
  slot,
  sample,
});

/**
 * The panes to show. Without a run: one per slot sample, in slot order. With a run, its column
 * order leads (blind runs are shuffled):
 * - a column whose slot still has its configuration and sample is shown as the result;
 * - a column whose slot changed since keeps its place for the slot's new setup card;
 * - columns of removed slots or samples drop out;
 * - samples added since go right after that slot's last pane, new slots go last.
 * `includeNewSlots: false` keeps only the run's own panes (follow-up mode continues those alone).
 */
export const buildPanes = <C extends PaneColumn>(
  slots: readonly CompareSlot[],
  columns?: readonly C[],
  { includeNewSlots = true }: { includeNewSlots?: boolean } = {}
): ComparePane<C>[] => {
  if (!columns?.length) {
    return slots.flatMap((slot) =>
      Array.from({ length: slot.samples ?? 1 }, (_, index) => setupPane<C>(slot, index + 1))
    );
  }

  const slotsById = new Map(slots.map((slot) => [slot.id, slot]));
  // Saved runs from before columns kept their slot id; their configurations are unique.
  const slotsByConfiguration = new Map(
    slots.map((slot) => [configurationKey(slot.model, slot.settings), slot])
  );
  const placed = new Set<string>();
  const panes: ComparePane<C>[] = [];
  for (const column of columns) {
    const columnConfiguration = configurationKey(column.model, column.settings);
    const slot = column.slotId
      ? slotsById.get(column.slotId)
      : slotsByConfiguration.get(columnConfiguration);
    const sample = column.sample ?? 1;
    if (!slot || sample > (slot.samples ?? 1) || placed.has(`${slot.id}:${sample}`)) continue;
    placed.add(`${slot.id}:${sample}`);
    panes.push(
      configurationKey(slot.model, slot.settings) === columnConfiguration
        ? { key: column.id, slot, sample, column }
        : setupPane(slot, sample)
    );
  }
  if (!includeNewSlots) return panes;

  const withNewSamples = panes.flatMap((pane, index) => {
    const isSlotsLastPane = !panes.slice(index + 1).some(({ slot }) => slot.id === pane.slot.id);
    if (!isSlotsLastPane) return [pane];
    const added = Array.from({ length: pane.slot.samples ?? 1 }, (_, sample) => sample + 1)
      .filter((sample) => !placed.has(`${pane.slot.id}:${sample}`))
      .map((sample) => setupPane<C>(pane.slot, sample));
    return [pane, ...added];
  });
  const shownSlots = new Set(panes.map(({ slot }) => slot.id));
  const newSlots = slots
    .filter(({ id }) => !shownSlots.has(id))
    .flatMap((slot) =>
      Array.from({ length: slot.samples ?? 1 }, (_, index) => setupPane<C>(slot, index + 1))
    );
  return [...withNewSamples, ...newSlots];
};

/**
 * A blind follow-up has no column for a model it left out, and that model's setup card would name
 * it. Panes without a column are dropped for slots that earlier turns ran.
 */
export const withoutLeftOutPanes = <C extends PaneColumn>(
  panes: ComparePane<C>[],
  earlierSlotIds: readonly string[] = []
) => panes.filter(({ column, slot }) => column || !earlierSlotIds.includes(slot.id));
