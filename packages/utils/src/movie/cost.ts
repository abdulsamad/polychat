import type { MovieAiCall, MovieScene, MovieTake } from './types';

export type MovieCostEstimate =
  | {
      usd: number;
      /** Estimates take the highest price that could apply, so spend is never under-counted. */
      isUpperBound: boolean;
      /** The price lines the estimate used, for showing the user. */
      basis: string[];
    }
  | { usd?: undefined; reason: string };

const normalizeResolution = (value: string) => value.trim().toLowerCase();
/** Prices are fractions of a cent, so estimates are rounded to stay stable for display and sums. */
const roundUsd = (value: number) => Math.round(value * 1e6) / 1e6;

const toNumber = (value: unknown) => {
  const number = typeof value === 'string' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) && number >= 0 ? number : undefined;
};

type VideoSku =
  | {
      kind: 'per-second';
      usd: number;
      resolution?: string;
      audio?: 'with' | 'without';
    }
  | { kind: 'per-reference'; usd: number }
  | { kind: 'minimum'; usd: number }
  | { kind: 'other' };

const resolutionPattern = '(\\d+p|\\d+k)';
const durationSku = new RegExp(
  `^(?:(?:text_to_video|image_to_video|reference|long_reference|long)_)?duration_seconds(?:_(with_audio|without_audio))?(?:_${resolutionPattern})?$`
);
const centsPerSecondSku = new RegExp(
  `^cents_per_(?:second_output|video_output_second)(?:_${resolutionPattern})?$`
);

/**
 * Reads one OpenRouter `pricing_skus` entry. Duration prices are USD per second; `cents_*` prices
 * are cents. Token and megapixel prices cannot be estimated from clip settings, so they are
 * reported as "other".
 */
const parseVideoSku = (key: string, value: string): VideoSku => {
  const price = toNumber(value);
  if (price === undefined) return { kind: 'other' };
  const duration = durationSku.exec(key);
  if (duration)
    return {
      kind: 'per-second',
      usd: price,
      audio:
        duration[1] === 'with_audio'
          ? 'with'
          : duration[1] === 'without_audio'
            ? 'without'
            : undefined,
      resolution: duration[2],
    };
  const cents = centsPerSecondSku.exec(key);
  if (cents) return { kind: 'per-second', usd: price / 100, resolution: cents[1] };
  if (key === 'cents_per_image_input') return { kind: 'per-reference', usd: price / 100 };
  if (key === 'reference_images' || key === 'reference_input_images')
    return { kind: 'per-reference', usd: price };
  if (key === 'minimum_cents_per_generation') return { kind: 'minimum', usd: price / 100 };
  return { kind: 'other' };
};

/**
 * The per-second prices that apply at this resolution and audio setting, and the highest of them,
 * or why none does.
 */
type VideoRateMatch =
  | { reason: string }
  | {
      skus: Array<{ key: string; sku: VideoSku }>;
      perSecond: Array<{ key: string; usd: number }>;
      rate: { key: string; usd: number };
    };

const matchVideoRate = (
  pricingSkus: Readonly<Record<string, string>> | undefined,
  { resolution, generateAudio }: { resolution: string; generateAudio: boolean }
): VideoRateMatch => {
  const entries = Object.entries(pricingSkus ?? {});
  if (!entries.length) return { reason: 'This model does not publish a price.' };
  const requested = normalizeResolution(resolution);
  const skus = entries.map(([key, value]) => ({ key, sku: parseVideoSku(key, value) }));
  const perSecond = skus.flatMap(({ key, sku }) =>
    sku.kind === 'per-second' &&
    (!sku.resolution || sku.resolution === requested) &&
    (!sku.audio || (sku.audio === 'with') === generateAudio)
      ? [{ key, usd: sku.usd }]
      : []
  );
  if (!perSecond.length)
    return {
      reason: skus.some(({ key }) => key.startsWith('video_tokens'))
        ? 'This model is priced per video token, which cannot be estimated before rendering.'
        : `This model publishes no price for ${resolution}${generateAudio ? ' with audio' : ''}.`,
    };
  const rate = perSecond.reduce((best, entry) => (entry.usd > best.usd ? entry : best));
  return { skus, perSecond, rate };
};

/**
 * What one second of video costs at this resolution and audio setting, for listing models before
 * one is chosen. Undefined when no estimate is possible, so the model cannot be rendered with.
 */
export const videoPricePerSecond = (
  pricingSkus: Readonly<Record<string, string>> | undefined,
  settings: { resolution: string; generateAudio: boolean }
): { usd: number } | { usd?: undefined; reason: string } => {
  const matched = matchVideoRate(pricingSkus, settings);
  return 'reason' in matched ? { reason: matched.reason } : { usd: matched.rate.usd };
};

/**
 * A conservative estimate for one clip: the highest per-second price that matches the requested
 * resolution and audio setting, times the duration, plus any per-reference charge, raised to the
 * provider minimum. Prices tied to another resolution or audio setting never apply.
 */
export const estimateVideoCost = (
  pricingSkus: Readonly<Record<string, string>> | undefined,
  {
    durationSec,
    resolution,
    generateAudio,
    referenceCount,
  }: { durationSec: number; resolution: string; generateAudio: boolean; referenceCount: number }
): MovieCostEstimate => {
  if (!(durationSec > 0) && Object.keys(pricingSkus ?? {}).length)
    return { reason: 'Choose a duration to see the price.' };
  const matched = matchVideoRate(pricingSkus, { resolution, generateAudio });
  if ('reason' in matched) return { reason: matched.reason };
  const { skus, perSecond, rate } = matched;
  const references =
    referenceCount > 0
      ? skus.flatMap(({ key, sku }) =>
          sku.kind === 'per-reference' ? [{ key, usd: sku.usd }] : []
        )
      : [];
  const referenceRate = references.reduce<{ key: string; usd: number } | undefined>(
    (best, entry) => (!best || entry.usd > best.usd ? entry : best),
    undefined
  );
  const minimum = skus.find(({ sku }) => sku.kind === 'minimum');
  const subtotal =
    rate.usd * durationSec + (referenceRate ? referenceRate.usd * referenceCount : 0);
  const minimumUsd = minimum?.sku.kind === 'minimum' ? minimum.sku.usd : 0;
  return {
    usd: roundUsd(Math.max(subtotal, minimumUsd)),
    isUpperBound: perSecond.length > 1 || references.length > 1,
    basis: [
      `${rate.key} x ${durationSec}s`,
      ...(referenceRate ? [`${referenceRate.key} x ${referenceCount}`] : []),
      ...(minimumUsd > subtotal && minimum ? [minimum.key] : []),
    ],
  };
};

/** One price line of an OpenRouter image model endpoint. */
export interface MovieImagePrice {
  billable: string;
  unit: string;
  cost_usd: number;
  variant?: string;
}

/** What an OpenRouter image model publishes about its provider endpoints. */
export interface MovieImageEndpoints {
  /** Price lines per provider endpoint. */
  prices: MovieImagePrice[][];
  /** Lowest reference-image maximum across endpoints, when reported. */
  maxReferences?: number;
}

/** Reads the body of OpenRouter's /images/models/{id}/endpoints, skipping malformed lines. */
export const parseImageEndpoints = (body: unknown): MovieImageEndpoints => {
  const endpoints = (body as { endpoints?: unknown })?.endpoints;
  if (!Array.isArray(endpoints)) return { prices: [] };
  const prices: MovieImagePrice[][] = [];
  const limits: number[] = [];
  for (const endpoint of endpoints) {
    const pricing = (endpoint as { pricing?: unknown })?.pricing;
    if (Array.isArray(pricing))
      prices.push(
        pricing.flatMap((line) => {
          const { billable, unit, cost_usd, variant } = (line ?? {}) as Record<string, unknown>;
          return typeof billable === 'string' &&
            typeof unit === 'string' &&
            typeof cost_usd === 'number' &&
            Number.isFinite(cost_usd)
            ? [{ billable, unit, cost_usd, ...(typeof variant === 'string' ? { variant } : {}) }]
            : [];
        })
      );
    const references = (endpoint as { supported_parameters?: Record<string, unknown> })
      ?.supported_parameters?.input_references as { max?: unknown } | undefined;
    if (typeof references?.max === 'number' && references.max >= 0) limits.push(references.max);
  }
  return { prices, ...(limits.length ? { maxReferences: Math.min(...limits) } : {}) };
};

/**
 * A conservative estimate for one generated image across every provider endpoint: the highest
 * per-image output price plus the highest per-image reference price. Token and megapixel prices
 * cannot be estimated before generating.
 */
export const estimateImageCost = (
  endpoints: ReadonlyArray<ReadonlyArray<MovieImagePrice>>,
  { referenceCount }: { referenceCount: number }
): MovieCostEstimate => {
  const lines = endpoints.flat().filter((line) => toNumber(line.cost_usd) !== undefined);
  const outputs = lines.filter(({ billable }) => billable === 'output_image');
  if (!outputs.length) return { reason: 'This model does not publish an image price.' };
  if (outputs.some(({ unit }) => unit !== 'image'))
    return { reason: 'This model is priced per token or megapixel, which cannot be estimated.' };
  const inputs = lines.filter(
    ({ billable }) => billable === 'input_image' || billable === 'input_reference'
  );
  if (referenceCount > 0 && inputs.some(({ unit }) => unit !== 'image'))
    return { reason: 'This model prices reference images per token, which cannot be estimated.' };
  const output = Math.max(...outputs.map(({ cost_usd }) => cost_usd));
  const input =
    referenceCount > 0 && inputs.length ? Math.max(...inputs.map(({ cost_usd }) => cost_usd)) : 0;
  return {
    usd: roundUsd(output + input * referenceCount),
    isUpperBound: outputs.length > 1 || inputs.length > 1,
    basis: [
      `output_image ${output}`,
      ...(input ? [`input_image ${input} x ${referenceCount}`] : []),
    ],
  };
};

/**
 * What a take counts against the budget: its reported cost, otherwise its estimate. Failed takes
 * without a reported cost count as free, since failed generations are not billed.
 */
export const takeSpend = (
  take: Pick<MovieTake, 'actualCost' | 'estimatedCost' | 'status' | 'jobId' | 'sentAt'>
) => {
  if (take.actualCost !== undefined) return take.actualCost;
  if (take.status === 'failed') return 0;
  if (take.status === 'cancelled' && !take.jobId && !take.sentAt) return 0;
  return take.estimatedCost ?? 0;
};

/**
 * What an AI assist call counts against the budget: its reported cost, otherwise its estimate.
 * A call that was rejected or never sent is not billed.
 */
export const aiCallSpend = (call: Pick<MovieAiCall, 'actualCost' | 'estimatedCost' | 'status'>) => {
  if (call.actualCost !== undefined) return call.actualCost;
  if (call.status === 'failed') return 0;
  return call.estimatedCost ?? 0;
};

export interface MovieStorySpend {
  /** Everything spent or committed on the story, deleted takes and AI assists included. */
  spent: number;
  /** Spend on AI assists, included in spent. */
  assists: number;
  /** Spend on deleted takes and on takes that lost to an approved take of the same tier. */
  wasted: number;
  /** Estimates of takes still rendering, included in spent. */
  pending: number;
  byScene: Record<string, { spent: number; wasted: number; takes: number; retakes: number }>;
}

/** Totals for the spend panel and the budget check. */
export const summarizeStorySpend = (
  takes: readonly MovieTake[],
  scenes: readonly Pick<MovieScene, 'id' | 'approvedTakeId'>[],
  aiCalls: readonly MovieAiCall[] = []
): MovieStorySpend => {
  const approved = new Map(
    scenes.flatMap(({ id, approvedTakeId }) => {
      const take = takes.find((entry) => entry.id === approvedTakeId);
      return take ? [[id, take] as const] : [];
    })
  );
  const summary: MovieStorySpend = { spent: 0, assists: 0, wasted: 0, pending: 0, byScene: {} };
  for (const take of takes) {
    const cost = takeSpend(take);
    const scene = (summary.byScene[take.sceneId] ??= { spent: 0, wasted: 0, takes: 0, retakes: 0 });
    const approvedTake = approved.get(take.sceneId);
    const isWaste =
      Boolean(take.deletedAt) ||
      Boolean(approvedTake && approvedTake.id !== take.id && approvedTake.tier === take.tier);
    summary.spent += cost;
    scene.spent += cost;
    if (isWaste) {
      summary.wasted += cost;
      scene.wasted += cost;
    }
    if (take.status === 'submitting' || take.status === 'generating') summary.pending += cost;
    if (take.tier !== 'preview') scene.takes += 1;
  }
  for (const scene of Object.values(summary.byScene)) scene.retakes = Math.max(0, scene.takes - 1);
  for (const call of aiCalls) summary.assists += aiCallSpend(call);
  summary.spent += summary.assists;
  return summary;
};
