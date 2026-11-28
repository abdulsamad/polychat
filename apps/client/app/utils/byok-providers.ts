import {
  APICallError,
  generateImage,
  generateText,
  jsonSchema,
  NoObjectGeneratedError,
  Output,
  streamText,
} from 'ai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createDeepSeek } from '@ai-sdk/deepseek';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createMistral } from '@ai-sdk/mistral';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';

import {
  getAssistantConfig,
  supportedModels,
  modelProviderLabels,
  type availableModelsType,
  type modelProviderType,
  type ImageAttachment,
  type ChatResponseMetadata,
  type ChatStreamPart,
  getReportedCostUsd,
} from 'utils';
import {
  fetchVideoApi,
  OPENROUTER_APP_HEADERS,
  parseVideoJob,
  type VideoFrameImage,
  type VideoJob,
} from 'utils';
import { finishVideoJob } from './video-jobs';
import type { ByokProvider } from './byok-vault';
import type { IBaseModelConfig } from '@/store';

export const providerForModel = (
  model: availableModelsType,
  explicitProvider?: modelProviderType
): ByokProvider => {
  if (explicitProvider) return explicitProvider;
  const definition = supportedModels.find((entry) => entry.name === model);
  if (!definition) throw new Error(`Unsupported model: ${model}`);
  return definition.provider;
};

/** `credential` is the API key, or for Ollama the server URL. */
const createProvider = (provider: ByokProvider, credential: string) => {
  switch (provider) {
    case 'google':
      return createGoogleGenerativeAI({ apiKey: credential });
    case 'openai':
      return createOpenAI({ apiKey: credential });
    case 'anthropic':
      return createAnthropic({
        apiKey: credential,
        // Anthropic only answers browser (CORS) requests that opt in with this header.
        headers: { 'anthropic-dangerous-direct-browser-access': 'true' },
      });
    case 'mistral':
      return createMistral({ apiKey: credential });
    case 'deepseek':
      return createDeepSeek({ apiKey: credential });
    case 'openrouter':
      return createOpenRouter({
        apiKey: credential,
        headers: OPENROUTER_APP_HEADERS,
      });
    case 'ollama':
      // Ollama serves an OpenAI-style API under /v1; this client also streams reasoning.
      return createOpenAICompatible({
        name: 'ollama',
        baseURL: `${credential}/v1`,
        includeUsage: true,
      });
  }
};

const languageModel = (provider: ByokProvider, model: availableModelsType, credential: string) => {
  const client = createProvider(provider, credential) as any;
  if (provider === 'openrouter') return client(model);
  if (provider === 'ollama') return client.chatModel(model);
  return client.chat(model);
};

/** Turns a provider failure into a message that says what to fix. */
const describeProviderError = (provider: ByokProvider, credential: string, error: unknown) => {
  const label = modelProviderLabels[provider];
  const status = APICallError.isInstance(error) ? error.statusCode : undefined;

  if (status === undefined) {
    // Some providers (OpenAI) leave CORS headers off error responses, so the browser reports
    // a rejected key as a network failure.
    if (provider !== 'ollama') {
      return `Could not reach ${label}. Check your API key and connection.`;
    }
    const origin = typeof window === 'undefined' ? 'this site' : window.location.origin;
    return `Could not reach Ollama at ${credential}. Check that it is running and that OLLAMA_ORIGINS allows ${origin}.`;
  }
  if (status === 401 || status === 403) {
    return `${label} rejected the API key. Check it in Settings.`;
  }
  if (status === 402 || status === 429) {
    return `${label} refused the request: rate limit reached or no credit left.`;
  }
  if (status === 404) return `${label} could not find this model, or your key cannot use it.`;
  // Bad requests carry the provider's own explanation, such as a model that cannot read images.
  const detail = status === 400 && error instanceof Error ? error.message.slice(0, 200) : '';
  return detail ? `${label}: ${detail}` : `${label} request failed (${status}).`;
};

export const streamByokText = async ({
  model,
  provider,
  apiKey,
  profile,
  language,
  prompt,
  messages,
  imageAttachments,
  customInstructions,
  modelConfig,
  maxRetries,
  signal,
}: {
  model: availableModelsType;
  provider?: modelProviderType;
  apiKey: string;
  profile: Parameters<typeof getAssistantConfig>[0];
  language: Parameters<typeof getAssistantConfig>[1];
  prompt?: string;
  messages?: Array<{
    role: 'system' | 'user' | 'assistant';
    content: string;
    imageAttachments?: ImageAttachment[];
  }>;
  imageAttachments?: ImageAttachment[];
  customInstructions?: string;
  modelConfig?: IBaseModelConfig;
  /** Provider retries on transient errors; omitted keeps the AI SDK default. */
  maxRetries?: number;
  signal?: AbortSignal;
}): Promise<ReadableStream<ChatStreamPart>> => {
  const config = { ...getAssistantConfig(profile, language, customInstructions), ...modelConfig };
  const providerName = providerForModel(model, provider);
  const result = streamText({
    model: languageModel(providerName, model, apiKey),
    instructions: config.prompt,
    messages: messages?.map(toModelMessage) || [
      { role: 'user', content: toModelContent(prompt || '', imageAttachments) },
    ],
    temperature: config.temperature,
    seed: config.seed,
    tools: config.tools,
    toolChoice: config.toolChoice,
    maxOutputTokens: config.maxTokens,
    topP: config.topP,
    frequencyPenalty: config.frequencyPenalty,
    presencePenalty: config.presencePenalty,
    abortSignal: signal,
    stopSequences: config.stopSequences,
    maxRetries,
    providerOptions:
      providerName === 'google'
        ? {
            google: {
              safetySettings: [
                { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_ONLY_HIGH' },
              ],
            },
          }
        : undefined,
  } as any);

  return new ReadableStream<ChatStreamPart>({
    async start(controller) {
      let responseId: string | undefined;
      let responseModelId: string | undefined;
      let responseTimestamp: string | undefined;
      let finishReason: string | undefined;
      let costUsd: number | undefined;
      try {
        for await (const part of result.fullStream) {
          if (part.type === 'text-delta') controller.enqueue({ type: 'text', text: part.text });
          else if (part.type === 'reasoning-delta')
            controller.enqueue({ type: 'reasoning', text: part.text });
          else if (part.type === 'reasoning-end') controller.enqueue({ type: 'reasoning-end' });
          else if (part.type === 'file')
            controller.enqueue({
              type: 'file',
              file: {
                base64: part.file.base64,
                mediaType: part.file.mediaType,
                name: `generated-file.${part.file.mediaType.split('/')[1] || 'bin'}`,
              },
            });
          else if (part.type === 'finish-step') {
            responseId = part.response.id;
            responseModelId = part.response.modelId;
            responseTimestamp = part.response.timestamp.toISOString();
            finishReason = part.finishReason;
            const stepCost = getReportedCostUsd(part.providerMetadata);
            if (stepCost !== undefined) costUsd = (costUsd ?? 0) + stepCost;
          } else if (part.type === 'finish') {
            const metadata: ChatResponseMetadata = {
              usage: {
                inputTokens: part.totalUsage.inputTokens,
                outputTokens: part.totalUsage.outputTokens,
                totalTokens: part.totalUsage.totalTokens,
                reasoningTokens: part.totalUsage.outputTokenDetails.reasoningTokens,
                cachedInputTokens: part.totalUsage.inputTokenDetails.cacheReadTokens,
              },
              finishReason: finishReason || part.finishReason,
              costUsd,
              responseId,
              modelId: responseModelId,
              timestamp: responseTimestamp,
            };
            controller.enqueue({ type: 'metadata', metadata });
          } else if (part.type === 'error') {
            controller.enqueue({
              type: 'error',
              error: describeProviderError(providerName, apiKey, part.error),
            });
            controller.close();
            return;
          }
        }
        controller.close();
      } catch (error) {
        controller.enqueue({
          type: 'error',
          error: describeProviderError(providerName, apiKey, error),
        });
        controller.close();
      }
    },
  });
};

const dataUrlToBase64 = (dataUrl: string) => dataUrl.slice(dataUrl.indexOf(',') + 1);

/** Thrown when a model answered without usable JSON. The answer was still billed. */
export class ByokJsonError extends Error {
  constructor(
    message: string,
    readonly usage: { inputTokens?: number; outputTokens?: number }
  ) {
    super(message);
    this.name = 'ByokJsonError';
  }
}

/** The JSON object in a reply that wrapped it in prose or a code fence. */
const extractJsonObject = (text: string | undefined) => {
  if (!text) return undefined;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1)) as unknown;
  } catch {
    return undefined;
  }
};

/**
 * One structured call with a fixed system prompt, outside the chat profiles: the model is asked
 * for JSON matching `schema`, and the caller checks every field. Only OpenRouter reports a cost.
 */
export const generateByokJson = async ({
  model,
  provider,
  apiKey,
  system,
  prompt,
  imageAttachments,
  schema,
  maxOutputTokens,
  temperature,
  signal,
}: {
  model: string;
  provider: modelProviderType;
  apiKey: string;
  system: string;
  prompt: string;
  imageAttachments?: ImageAttachment[];
  schema: Record<string, unknown>;
  maxOutputTokens: number;
  temperature: number;
  signal?: AbortSignal;
}): Promise<{
  output: unknown;
  costUsd?: number;
  usage: { inputTokens?: number; outputTokens?: number };
}> => {
  const providerName = providerForModel(model as availableModelsType, provider);
  try {
    const result = await generateText({
      model: languageModel(providerName, model as availableModelsType, apiKey),
      instructions: system,
      messages: [{ role: 'user', content: toModelContent(prompt, imageAttachments) }],
      output: Output.object({ schema: jsonSchema(schema) }),
      maxOutputTokens,
      temperature,
      abortSignal: signal,
      // A retry would bill a second answer the estimate did not count.
      maxRetries: 0,
    } as any);
    return {
      output: result.output,
      costUsd: getReportedCostUsd(result.providerMetadata),
      usage: { inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens },
    };
  } catch (error) {
    if (NoObjectGeneratedError.isInstance(error)) {
      const usage = {
        inputTokens: error.usage?.inputTokens,
        outputTokens: error.usage?.outputTokens,
      };
      const recovered = extractJsonObject(error.text);
      if (recovered !== undefined) return { output: recovered, usage };
      throw new ByokJsonError(
        'The model did not answer with usable JSON. Try again, or choose another model.',
        usage
      );
    }
    if (signal?.aborted) throw error;
    throw new Error(describeProviderError(providerName, apiKey, error));
  }
};

const toModelContent = (text: string, imageAttachments: ImageAttachment[] = []) => {
  if (!imageAttachments.length) return text;

  return [
    ...(text ? [{ type: 'text' as const, text }] : []),
    ...imageAttachments.map((attachment) => ({
      type: 'file' as const,
      data: dataUrlToBase64(attachment.dataUrl),
      mediaType: attachment.mediaType,
      filename: attachment.name,
    })),
  ];
};

const toModelMessage = (message: {
  role: 'system' | 'user' | 'assistant';
  content: string;
  imageAttachments?: ImageAttachment[];
}) => ({
  role: message.role,
  content: toModelContent(message.content, message.imageAttachments),
});

export const generateByokImage = async ({
  model,
  provider,
  apiKey,
  prompt,
  quality,
  style,
  size,
  referenceImages = [],
  signal,
}: {
  model: availableModelsType;
  provider?: modelProviderType;
  apiKey: string;
  prompt: string;
  quality: 'standard' | 'hd';
  style: 'vivid' | 'natural';
  size?: string;
  referenceImages?: ImageAttachment[];
  signal?: AbortSignal;
}) => {
  const providerName = providerForModel(model, provider);
  const providerClient = createProvider(providerName, apiKey) as any;
  const isAspectRatio = Boolean(size?.includes(':'));
  const result = await generateImage({
    model: providerClient.imageModel(model),
    prompt: referenceImages.length
      ? {
          text: prompt,
          images: referenceImages.map((reference) => reference.dataUrl),
        }
      : prompt,
    n: 1,
    size: isAspectRatio ? undefined : (size as `${number}x${number}` | undefined),
    aspectRatio: isAspectRatio ? (size as `${number}:${number}`) : undefined,
    abortSignal: signal,
    providerOptions: providerName === 'openai' ? { openai: { style, quality } } : undefined,
  });
  const providerMetadata = result.providerMetadata as
    { openai?: { images?: Array<{ revisedPrompt?: unknown }> } } | undefined;
  const revisedPrompt = providerMetadata?.openai?.images?.[0]?.revisedPrompt;

  return {
    b64_json: result.image.base64,
    ...(typeof revisedPrompt === 'string' ? { revisedPrompt } : {}),
    usage: {
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      totalTokens: result.usage.totalTokens,
    },
  };
};

export const generateByokVideo = async ({
  model,
  apiKey,
  prompt,
  modelConfig,
  inputReferences = [],
  frameImages = [],
  signal,
  onJob,
}: {
  model: string;
  apiKey: string;
  prompt: string;
  modelConfig?: IBaseModelConfig;
  inputReferences?: ImageAttachment[];
  frameImages?: VideoFrameImage[];
  signal?: AbortSignal;
  onJob?: (job: VideoJob, downloading: boolean) => void;
}) => {
  const response = await fetchVideoApi('/api/v1/videos', apiKey, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      prompt,
      ...(inputReferences.length
        ? {
            input_references: inputReferences.map((reference) =>
              reference.mediaType.startsWith('video/')
                ? { type: 'video_url', video_url: { url: reference.dataUrl } }
                : { type: 'image_url', image_url: { url: reference.dataUrl } }
            ),
          }
        : {}),
      ...(frameImages.length
        ? {
            frame_images: frameImages.map(({ frameType, dataUrl }) => ({
              type: 'image_url',
              image_url: { url: dataUrl },
              frame_type: frameType,
            })),
          }
        : {}),
      ...(modelConfig?.duration ? { duration: modelConfig.duration } : {}),
      ...(modelConfig?.resolution ? { resolution: modelConfig.resolution } : {}),
      ...(modelConfig?.aspectRatio ? { aspect_ratio: modelConfig.aspectRatio } : {}),
      ...(modelConfig?.generateAudio !== undefined
        ? { generate_audio: modelConfig.generateAudio }
        : {}),
      ...(modelConfig?.seed !== undefined ? { seed: modelConfig.seed } : {}),
    }),
    signal,
  });
  const job = parseVideoJob(await response.json());
  return finishVideoJob(job, apiKey, signal, onJob);
};
