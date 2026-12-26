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
}

export type PriceTable = Record<string, ModelPrice>;

const PRICING_ENDPOINT = 'https://openrouter.ai/api/v1/models';
/** Prices are the same for every account. */
const NO_ACCOUNT = '';
const PRICING_TTL_MS = 24 * 60 * 60 * 1000;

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

const parsePriceTable = (body: unknown): PriceTable => {
  const entries = (body as { data?: unknown })?.data;
  if (!Array.isArray(entries)) return {};

  const table: PriceTable = {};
  for (const entry of entries) {
    const id = (entry as { id?: unknown })?.id;
    const pricing = (entry as { pricing?: Record<string, unknown> })?.pricing;
    const input = toPrice(pricing?.prompt);
    const output = toPrice(pricing?.completion);
    if (typeof id !== 'string' || input === undefined || output === undefined) continue;
    const image = toPrice(pricing?.image);
    table[normalizeModelId(id)] = {
      input,
      output,
      cacheRead: toPrice(pricing?.input_cache_read),
      ...(image ? { image } : {}),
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

export const resolveModelPrice = (
  table: PriceTable,
  model: string,
  provider: modelProviderType
): ModelPrice | undefined =>
  // Ollama runs on the user's own hardware, so its answers cost nothing here.
  provider === 'ollama'
    ? { input: 0, output: 0 }
    : table[
        normalizeModelId(
          provider === 'openrouter' ? model : `${openRouterPrefixes[provider]}/${model}`
        )
      ];
