import {
  describeOpenRouterRefusal,
  OPENROUTER_APP_HEADERS,
  readOpenRouterError,
  VideoApiError,
  type ImageAttachment,
  type MovieImagePrice,
} from 'utils';

const OPENROUTER_API = 'https://openrouter.ai/api/v1';
/** OpenRouter model ids are "vendor/model". Anything else never reaches a URL. */
const MODEL_ID_PATTERN = /^[a-z0-9][\w.-]*\/[\w.:-]+$/i;

const errorFor = async (response: Response) => {
  const { status } = response;
  if (status === 401 || status === 403)
    return describeOpenRouterRefusal(status, await readOpenRouterError(response), 'request');
  return status === 402
    ? 'Your OpenRouter account has insufficient credits.'
    : status === 429
      ? 'OpenRouter is rate limiting requests. Wait a moment and try again.'
      : `OpenRouter returned an error (${status}).`;
};

const request = async (path: string, apiKey: string, init: RequestInit = {}) => {
  if (!apiKey.trim())
    throw new VideoApiError('Unlock or add your OpenRouter BYOK key in Settings.');
  const response = await fetch(`${OPENROUTER_API}${path}`, {
    ...init,
    redirect: 'error',
    signal: init.signal
      ? AbortSignal.any([init.signal, AbortSignal.timeout(180000)])
      : AbortSignal.timeout(180000),
    headers: {
      ...OPENROUTER_APP_HEADERS,
      ...Object.fromEntries(new Headers(init.headers)),
      Authorization: `Bearer ${apiKey}`,
    },
  });
  if (!response.ok) throw new VideoApiError(await errorFor(response), response.status);
  return response;
};

export interface MovieImageEndpoints {
  /** Price lines per provider endpoint. */
  prices: MovieImagePrice[][];
  /** Lowest reference-image maximum across endpoints, when reported. */
  maxReferences?: number;
}

const endpointCache = new Map<string, Promise<MovieImageEndpoints>>();

const parseEndpoints = (body: unknown): MovieImageEndpoints => {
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

/** Published prices of an OpenRouter image model, loaded once per session. */
export const loadImageEndpoints = (model: string, apiKey: string) => {
  if (!MODEL_ID_PATTERN.test(model))
    return Promise.reject(new Error('Unsupported image model id.'));
  let pending = endpointCache.get(model);
  if (!pending) {
    const [vendor, ...rest] = model.split('/');
    pending = request(
      `/images/models/${encodeURIComponent(vendor)}/${rest.map(encodeURIComponent).join('/')}/endpoints`,
      apiKey
    )
      .then(async (response) => parseEndpoints(await response.json()))
      .catch((error) => {
        endpointCache.delete(model);
        throw error;
      });
    endpointCache.set(model, pending);
  }
  return pending;
};

/**
 * One image from OpenRouter's image API. It is called directly rather than through the AI SDK
 * so the provider-reported cost comes back with the image.
 */
export const generateMovieImage = async ({
  apiKey,
  model,
  prompt,
  aspectRatio,
  references,
  seed,
  signal,
}: {
  apiKey: string;
  model: string;
  prompt: string;
  aspectRatio?: string;
  references: readonly ImageAttachment[];
  seed?: number;
  signal?: AbortSignal;
}): Promise<{ blob: Blob; cost?: number }> => {
  if (!MODEL_ID_PATTERN.test(model)) throw new VideoApiError('Unsupported image model id.');
  const response = await request('/images', apiKey, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      model,
      prompt,
      n: 1,
      response_format: 'b64_json',
      ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
      ...(seed !== undefined ? { seed } : {}),
      ...(references.length
        ? {
            input_references: references.map(({ dataUrl }) => ({
              type: 'image_url',
              image_url: { url: dataUrl },
            })),
          }
        : {}),
    }),
  });
  const body = (await response.json()) as {
    data?: Array<{ b64_json?: unknown; media_type?: unknown }>;
    usage?: { cost?: unknown };
  };
  const first = body.data?.[0];
  if (typeof first?.b64_json !== 'string' || !first.b64_json)
    throw new VideoApiError('The image service returned no image.');
  const mediaType =
    typeof first.media_type === 'string' && /^image\/(png|jpeg|webp)$/.test(first.media_type)
      ? first.media_type
      : 'image/png';
  const bytes = Uint8Array.from(atob(first.b64_json), (character) => character.charCodeAt(0));
  const cost = body.usage?.cost;
  return {
    blob: new Blob([bytes], { type: mediaType }),
    ...(typeof cost === 'number' && Number.isFinite(cost) ? { cost } : {}),
  };
};

/** A JPEG no larger than `maxEdge` on its long side, so references keep requests small. */
export const downscaleImage = async (blob: Blob, maxEdge = 1024, quality = 0.85) => {
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is not available.');
    context.fillStyle = '#000';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    bitmap.close();
  }
};

/** A stored reference image as a request attachment. */
export const toReferenceAttachment = async (
  blob: Blob,
  name: string,
  id: string
): Promise<ImageAttachment> => {
  const dataUrl = await downscaleImage(blob);
  return {
    id,
    name: name.slice(0, 255) || 'reference',
    mediaType: 'image/jpeg',
    size: Math.ceil(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4),
    dataUrl,
  };
};
