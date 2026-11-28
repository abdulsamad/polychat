import type { MovieAiCall, MovieAssistRequest, MovieTextPrice } from 'utils';
import { ByokJsonError, generateByokJson } from './byok-providers';
import { getMovieBlob } from './lforage';
import { toReferenceAttachment } from './movie-openrouter';

export interface MovieAssistRun {
  /** The model's JSON, still unchecked. Set only when the call answered. */
  output?: unknown;
  /** Always returned, so every call that may have cost money is kept for the story's spend. */
  call: MovieAiCall;
  error?: string;
}

/** Cost from the token counts when OpenRouter did not report one. */
const costFromUsage = (
  usage: { inputTokens?: number; outputTokens?: number },
  price: MovieTextPrice | undefined,
  images: number
) =>
  price && usage.inputTokens !== undefined && usage.outputTokens !== undefined
    ? usage.inputTokens * price.input +
      usage.outputTokens * price.output +
      images * (price.image ?? 0)
    : undefined;

/**
 * Sends one assist request with the user's OpenRouter key, straight from the browser. Images are
 * read from this device and downscaled first. The key is only used for the request.
 */
export const runMovieAssist = async ({
  request,
  model,
  apiKey,
  price,
  estimatedCost,
  takeId,
  signal,
}: {
  request: MovieAssistRequest;
  model: string;
  apiKey: string;
  price: MovieTextPrice | undefined;
  estimatedCost: number;
  takeId?: string;
  signal?: AbortSignal;
}): Promise<MovieAssistRun> => {
  const call: MovieAiCall = {
    id: crypto.randomUUID(),
    feature: request.feature,
    step: request.step,
    model,
    estimatedCost,
    status: 'failed',
    ...(takeId ? { takeId } : {}),
    createdAt: Date.now(),
  };
  let sent = false;
  try {
    const imageAttachments = await Promise.all(
      request.images.map(async (image, index) => {
        const blob = await getMovieBlob(image.blobKey);
        if (!blob) throw new Error(`${image.name} is missing from this device.`);
        return toReferenceAttachment(blob, image.name, `assist-image-${index + 1}`);
      })
    );
    if (signal?.aborted) return { call: { ...call, status: 'failed' }, error: 'Cancelled.' };
    sent = true;
    const result = await generateByokJson({
      model,
      provider: 'openrouter',
      apiKey,
      system: request.system,
      prompt: request.prompt,
      imageAttachments,
      schema: request.schema,
      maxOutputTokens: request.maxOutputTokens,
      temperature: request.temperature,
      signal,
    });
    const actualCost = result.costUsd ?? costFromUsage(result.usage, price, request.images.length);
    return {
      output: result.output,
      call: { ...call, status: 'done', ...(actualCost !== undefined ? { actualCost } : {}) },
    };
  } catch (error) {
    if (error instanceof ByokJsonError) {
      const actualCost = costFromUsage(error.usage, price, request.images.length);
      return {
        call: { ...call, status: 'invalid', ...(actualCost !== undefined ? { actualCost } : {}) },
        error: error.message,
      };
    }
    if (signal?.aborted)
      return { call: { ...call, status: sent ? 'cancelled' : 'failed' }, error: 'Cancelled.' };
    return {
      call,
      error: error instanceof Error && error.message ? error.message : 'The AI assist failed.',
    };
  }
};
