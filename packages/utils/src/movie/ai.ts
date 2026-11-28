import {
  movieAiFeatures,
  type MovieAiAssistMode,
  type MovieAiFeature,
  type MovieAiLevel,
  type MovieAiSettings,
  type MovieAiSettingsOverride,
  type MovieClarifyPolicy,
  type MovieCreativity,
  type MovieRequestOverride,
  type MovieStory,
  type MovieUniverse,
} from './types';

type MovieAiPreset = Pick<MovieAiSettings, 'aiAssist' | 'clarify' | 'readiness' | 'spend'>;

const everyFeature = <T>(value: T) =>
  Object.fromEntries(movieAiFeatures.map((feature) => [feature, value])) as Record<
    MovieAiFeature,
    T
  >;

export const movieAiLevels = [
  'manual',
  'assisted',
  'autopilot',
] as const satisfies readonly MovieAiLevel[];

/** The detailed values each AI level sets. Users can fine-tune them afterwards. */
export const MOVIE_AI_LEVEL_PRESETS: Record<MovieAiLevel, MovieAiPreset> = {
  manual: {
    aiAssist: everyFeature<MovieAiAssistMode>('manual'),
    clarify: 'ask',
    readiness: 'block',
    spend: 'confirm-all',
  },
  assisted: {
    aiAssist: everyFeature<MovieAiAssistMode>('manual'),
    clarify: 'blocking-only',
    readiness: 'warn',
    spend: 'auto-assists-under-limit',
  },
  autopilot: {
    aiAssist: everyFeature<MovieAiAssistMode>('auto'),
    clarify: 'fill',
    readiness: 'warn',
    spend: 'auto-all-under-limit',
  },
};

export const MOVIE_CREATIVITY_TEMPERATURE: Record<MovieCreativity, number> = {
  precise: 0.2,
  balanced: 0.7,
  creative: 1.0,
};

export const creativityTemperature = (creativity: MovieCreativity) =>
  MOVIE_CREATIVITY_TEMPERATURE[creativity];

const presetValues = (level: MovieAiLevel): MovieAiPreset => {
  const preset = MOVIE_AI_LEVEL_PRESETS[level];
  return { ...preset, aiAssist: { ...preset.aiAssist } };
};

export const defaultMovieAiSettings = (): MovieAiSettings => ({
  aiLevel: 'manual',
  ...presetValues('manual'),
  creativity: everyFeature<MovieCreativity>('precise'),
  seedMode: 'locked',
  autoConfirmLimit: 0,
});

/** Applies a preset's detailed values. Creativity, seed mode and the auto-confirm limit are kept. */
export const applyAiLevel = (settings: MovieAiSettings, level: MovieAiLevel): MovieAiSettings => ({
  ...settings,
  ...presetValues(level),
  aiLevel: level,
});

/** The preset the detailed values match, or 'custom' after fine-tuning. */
export const matchAiLevel = (settings: MovieAiPreset): MovieAiLevel | 'custom' =>
  movieAiLevels.find((level) => {
    const preset = MOVIE_AI_LEVEL_PRESETS[level];
    return (
      preset.clarify === settings.clarify &&
      preset.readiness === settings.readiness &&
      preset.spend === settings.spend &&
      movieAiFeatures.every((feature) => preset.aiAssist[feature] === settings.aiAssist[feature])
    );
  }) ?? 'custom';

const sanitizeLimit = (value: number) => (Number.isFinite(value) && value > 0 ? value : 0);

const hasOverride = (override?: MovieAiSettingsOverride) =>
  Boolean(
    override &&
    Object.entries(override).some(
      ([, value]) =>
        value !== undefined &&
        (typeof value !== 'object' ||
          value === null ||
          Object.values(value).some((entry) => entry !== undefined))
    )
  );

/** Applies a story override on top of universe settings. A story aiLevel applies its preset first. */
export const mergeAiSettings = (
  base: MovieAiSettings,
  override?: MovieAiSettingsOverride
): MovieAiSettings => {
  if (!override)
    return { ...base, aiAssist: { ...base.aiAssist }, creativity: { ...base.creativity } };
  const start = override.aiLevel ? applyAiLevel(base, override.aiLevel) : base;
  const defined = <T extends object>(value: T | undefined) =>
    Object.fromEntries(
      Object.entries(value ?? {}).filter(([, entry]) => entry !== undefined)
    ) as Partial<T>;
  const { aiAssist, creativity, ...rest } = override;
  return {
    ...start,
    ...defined(rest),
    aiAssist: { ...start.aiAssist, ...defined(aiAssist) },
    creativity: { ...start.creativity, ...defined(creativity) },
  };
};

export interface MovieAiBehaviour {
  /** The preset the resolved values match, or 'custom'. */
  level: MovieAiLevel | 'custom';
  /** The most specific layer that changed the universe settings. */
  source: 'universe' | 'story' | 'request';
  aiAssist: Record<MovieAiFeature, MovieAiAssistMode>;
  /** 'always' only comes from the /ask command: questions are asked even for complete input. */
  clarify: MovieClarifyPolicy | 'always';
  readiness: MovieAiSettings['readiness'];
  spend: MovieAiSettings['spend'];
  creativity: Record<MovieAiFeature, MovieCreativity>;
  seedMode: MovieAiSettings['seedMode'];
  autoConfirmLimit: number;
}

/**
 * The one place that decides how much the AI does for a request: universe settings, then the
 * story override, then a one-request override from "Decide for me" or a slash command.
 * Budgets, hard technical limits and key rules are enforced elsewhere and cannot be changed here.
 */
export const resolveAiBehaviour = (
  universe: Pick<MovieUniverse, 'ai'>,
  story?: Pick<MovieStory, 'aiOverride'> | null,
  requestOverride?: MovieRequestOverride | null
): MovieAiBehaviour => {
  const merged = mergeAiSettings(universe.ai, story?.aiOverride);
  const source = requestOverride
    ? 'request'
    : hasOverride(story?.aiOverride)
      ? 'story'
      : 'universe';
  const base = {
    aiAssist: merged.aiAssist,
    clarify: merged.clarify as MovieAiBehaviour['clarify'],
    readiness: merged.readiness,
    spend: merged.spend,
    creativity: merged.creativity,
    seedMode: merged.seedMode,
    autoConfirmLimit: sanitizeLimit(merged.autoConfirmLimit),
  };

  if (requestOverride === 'auto' || requestOverride === 'manual') {
    const level = requestOverride === 'auto' ? 'autopilot' : 'manual';
    return { ...base, ...presetValues(level), level, source };
  }
  if (requestOverride === 'ask') {
    return { ...base, clarify: 'always', level: matchAiLevel(merged), source };
  }
  return { ...base, level: matchAiLevel(merged), source };
};

/**
 * Whether a call may run without a confirm click. The estimate is still shown either way.
 * Calls without a known estimate, and any call while the limit is 0, always need a click.
 */
export const shouldAutoConfirm = (
  behaviour: Pick<MovieAiBehaviour, 'spend' | 'autoConfirmLimit'>,
  kind: 'render' | 'assist',
  estimateUsd: number | undefined
) => {
  if (estimateUsd === undefined || !Number.isFinite(estimateUsd) || estimateUsd < 0) return false;
  const limit = sanitizeLimit(behaviour.autoConfirmLimit);
  if (limit <= 0 || estimateUsd > limit) return false;
  if (behaviour.spend === 'auto-all-under-limit') return true;
  return behaviour.spend === 'auto-assists-under-limit' && kind === 'assist';
};

/** Whether an AI assist may start without a click. Spend confirmation still applies. */
export const canRunAutomatically = (
  behaviour: Pick<MovieAiBehaviour, 'aiAssist'>,
  feature: MovieAiFeature
) => behaviour.aiAssist[feature] === 'auto';

const commandPattern = /^\s*\/(auto|ask|manual)(?:\s+|$)/;

/**
 * Reads a leading /auto, /ask or /manual command from a Movie Maker text input. Only an explicit
 * command counts: phrases such as "just do it" never change behaviour.
 */
export const parseMovieCommand = (
  text: string
): { override?: MovieRequestOverride; text: string } => {
  const match = commandPattern.exec(text);
  if (!match) return { text };
  return { override: match[1] as MovieRequestOverride, text: text.slice(match[0].length) };
};
