import { OPENROUTER_APP_HEADERS, type modelProviderType } from 'utils';
import { readValue, writeValue } from './db';
import { modelPricingKey } from './storage';

/** USD per token, as published by OpenRouter. */
export interface ModelPrice {
  input: number;
  output: number;
  cacheRead?: number;
  /** USD per input image, for the few models that charge one. */
  image?: number;
  /** USD per request, for the few models that charge one. */
  request?: number;
}

/** Null for a paid model whose price depends on the model it picks. */
export type PriceTable = Record<string, ModelPrice | null>;

const PRICING_ENDPOINT = 'https://openrouter.ai/api/v1/models';
/** Prices are the same for every account. */
const NO_ACCOUNT = '';
const PRICING_TTL_MS = 24 * 60 * 60 * 1000;
/** How long a request or its reply may wait for the price list. */
const PRICE_WAIT_MS = 10_000;

/** OpenRouter namespaces models by vendor; direct providers map onto those slugs. */
const openRouterPrefixes: Record<Exclude<modelProviderType, 'openrouter' | 'ollama'>, string> = {
  google: 'google',
  openai: 'openai',
  anthropic: 'anthropic',
  mistral: 'mistralai',
  deepseek: 'deepseek',
};

/** Matches ids that differ only in separators or a moving alias suffix (gpt-5.6 vs gpt-5-6). */
const normalizeModelId = (id: string) =>
  id
    .toLowerCase()
    .replace(/[._]/g, '-')
    .replace(/-(latest|preview)$/, '');

const toPrice = (value: unknown) => {
  const price = typeof value === 'string' ? Number(value) : value;
  return typeof price === 'number' && Number.isFinite(price) && price >= 0 ? price : undefined;
};

export const parsePriceTable = (body: unknown): PriceTable => {
  const entries = (body as { data?: unknown })?.data;
  if (!Array.isArray(entries)) return {};

  const table: PriceTable = {};
  for (const entry of entries) {
    const id = (entry as { id?: unknown })?.id;
    const pricing = (entry as { pricing?: Record<string, unknown> })?.pricing;
    const input = toPrice(pricing?.prompt);
    const output = toPrice(pricing?.completion);
    if (typeof id !== 'string') continue;
    if (Number(pricing?.prompt) < 0 || Number(pricing?.completion) < 0) {
      table[normalizeModelId(id)] = null;
      continue;
    }
    if (input === undefined || output === undefined) continue;
    const image = toPrice(pricing?.image);
    const request = toPrice(pricing?.request);
    table[normalizeModelId(id)] = {
      input,
      output,
      cacheRead: toPrice(pricing?.input_cache_read),
      ...(image ? { image } : {}),
      ...(request ? { request } : {}),
    };
  }
  return table;
};

let pendingTable: Promise<PriceTable> | null = null;

/**
 * Loads public model prices, cached on the device for a day. A failed request is not cached,
 * so the next caller retries.
 */
export const loadPriceTable = () => {
  pendingTable ??= (async () => {
    try {
      const cached = await readValue<{ fetchedAt: number; prices: PriceTable }>(
        NO_ACCOUNT,
        'settings',
        modelPricingKey
      );
      if (cached && Date.now() - cached.fetchedAt < PRICING_TTL_MS) return cached.prices;
    } catch {
      // A broken cache entry only costs a refetch.
    }

    const response = await fetch(PRICING_ENDPOINT, { headers: OPENROUTER_APP_HEADERS });
    if (!response.ok) throw new Error(`Model prices request failed: ${response.status}`);
    const prices = parsePriceTable(await response.json());
    const cached = { fetchedAt: Date.now(), prices };
    await writeValue(NO_ACCOUNT, 'settings', modelPricingKey, cached).catch(() => undefined);
    return prices;
  })().catch((error) => {
    pendingTable = null;
    throw error;
  });
  return pendingTable;
};

/** The prices, or nothing when they can't be had soon. */
export const loadPricesInTime = () => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), PRICE_WAIT_MS);
  });
  const prices = loadPriceTable().catch(() => undefined);
  return Promise.race([prices, tooLate]).finally(() => clearTimeout(timer));
};

export const resolveModelPrice = (
  table: PriceTable,
  model: string,
  provider: modelProviderType
): ModelPrice | undefined =>
  // Ollama runs on the user's own hardware, so its answers cost nothing here.
  provider === 'ollama'
    ? { input: 0, output: 0 }
    : (table[
        normalizeModelId(
          provider === 'openrouter' ? model : `${openRouterPrefixes[provider]}/${model}`
        )
      ] ?? undefined);

/**
 * Free on OpenRouter whoever's key it is: its free router, the `:free` version of a model, and any
 * that charges nothing. One without a known price counts as free, as this decides what is shared.
 */
export const isFreeOpenRouterModel = (
  { model, modelProvider }: { model: string; modelProvider?: modelProviderType },
  prices?: PriceTable | null
) => {
  if (model === 'openrouter/free') return true;
  if (modelProvider !== 'openrouter') return false;
  if (/:free$/i.test(model)) return true;
  const price = prices?.[normalizeModelId(model)];
  if (price === null) return false;
  return !price || !(price.input || price.output || price.request);
};
