import { Context } from 'hono';
import { streamText, APICallError, type ModelMessage } from 'ai';

import {
  DEFAULT_MAX_TOKENS,
  chatRequestSchema,
  getAssistantConfig,
  getHostedReasoning,
  getReportedCostUsd,
  getToday,
  isHostedModel,
  openRouterReasoning,
  supportedTextModels,
} from 'utils';

import { modelFactory } from '@models/factory';
import { AppContext } from '@/index';
import { readJsonBody } from '../utils/request';

const MAX_CHAT_REQUEST_BYTES = 8 * 1024 * 1024;
// Keep attachments well below the serverless request-body limit. Files are sent
// as base64 inside JSON, which adds roughly 33% overhead before Lambda receives
// the request and leaves room for the conversation history and request metadata.
const MAX_HOSTED_FILE_BYTES = 2 * 1024 * 1024;
// Provider messages stay in the logs: they name internals and quota terms users can't act on.
const FREE_MODELS_BUSY =
  'Free models are busy right now. Try again in a few minutes, or use your own key to keep going.';
const FREE_MODELS_FAILED =
  "Free models couldn't answer right now. Try again, or use your own key to keep going.";

type ImageAttachment = {
  dataUrl: string;
  mediaType: string;
  name: string;
  size: number;
};

const dataUrlToBase64 = (dataUrl: string) => dataUrl.slice(dataUrl.indexOf(',') + 1);

const dataUrlByteLength = (dataUrl: string) => {
  const encoded = dataUrlToBase64(dataUrl);
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((encoded.length * 3) / 4) - padding);
};

const getGeneratedFileName = (mediaType: string) => {
  const extensionByMediaType: Record<string, string> = {
    'application/pdf': 'pdf',
    'application/json': 'json',
    'text/plain': 'txt',
    'text/markdown': 'md',
    'text/csv': 'csv',
  };
  return `generated-file.${extensionByMediaType[mediaType] || mediaType.split('/')[1] || 'bin'}`;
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
}): ModelMessage => {
  if (message.role === 'user') {
    return {
      role: 'user',
      content: toModelContent(message.content, message.imageAttachments),
    };
  }

  return { role: message.role, content: message.content };
};

const chat = async (c: Context<AppContext>) => {
  const startTime = Date.now();
  const user = c.get('user');
  const controller = new AbortController();
  const { signal } = controller;
  if (c.req.raw.signal.aborted) controller.abort();
  c.req.raw.signal.addEventListener(
    'abort',
    () => {
      console.warn(`[CHAT] Client disconnected - User: ${user.id}`);
      controller.abort();
    },
    { once: true }
  );

  try {
    const requestBody = await readJsonBody(c.req.raw, MAX_CHAT_REQUEST_BYTES);
    if (!requestBody.success) {
      return c.json(
        {
          success: false,
          err: requestBody.status === 413 ? 'Chat request is too large.' : 'Invalid chat request.',
        },
        requestBody.status
      );
    }

    const parsed = chatRequestSchema.safeParse(requestBody.body);
    if (!parsed.success) return c.json({ success: false, err: 'Invalid chat request.' }, 400);
    const {
      prompt,
      messages,
      language = 'en-US',
      profile = 'normal',
      customInstructions,
      projectInstructions,
      model,
      modelConfig,
      imageAttachments = [],
      maxRetries,
      // An app from before this field sends none. The server's own date can be a day off.
      today = getToday(),
    } = parsed.data;

    if (!isHostedModel(model, 'text')) {
      console.warn(`[CHAT] Blocked non-hosted model - User: ${user.id}, Model: ${model}`);
      return c.json({ success: false, err: 'This model requires your own API key (BYOK).' }, 400);
    }

    const totalFileBytes = [
      ...imageAttachments,
      ...(messages || []).flatMap((message) => message.imageAttachments || []),
    ].reduce((total, attachment) => total + dataUrlByteLength(attachment.dataUrl), 0);
    if (totalFileBytes > MAX_HOSTED_FILE_BYTES) {
      return c.json(
        {
          success: false,
          err: 'Free models take up to 2 MB of files per message. Remove some, or use your own key.',
        },
        413
      );
    }

    console.info(
      `[CHAT] New request - User: ${user.id}, Model: ${model}, Language: ${language}, Profile: ${profile}, ${messages ? `Messages length: ${messages?.length}` : `Prompt length: ${prompt?.length ?? 0}`}`
    );

    const modelInstance = modelFactory.createModel(model);
    const config = getAssistantConfig(
      profile as Parameters<typeof getAssistantConfig>[0],
      language,
      customInstructions,
      modelConfig,
      today,
      projectInstructions
    );

    // Hosted thinking models think at Low at most; the others get no thinking setting.
    const reasoning = supportedTextModels.find(({ name }) => name === model)?.supportsReasoning
      ? getHostedReasoning(config.reasoning)
      : undefined;

    const result = streamText({
      model: modelInstance,
      instructions: config.prompt,
      messages: messages?.map(toModelMessage) || [
        { role: 'user', content: toModelContent(prompt || '', imageAttachments) },
      ],
      temperature: config.temperature,
      seed: config.seed,
      tools: config.tools as any,
      toolChoice: config.toolChoice,
      // Hosted models run on the server's keys: a chat can lower the reply limit, not raise it.
      maxOutputTokens: Math.min(config.maxTokens ?? DEFAULT_MAX_TOKENS, DEFAULT_MAX_TOKENS),
      topP: config.topP,
      frequencyPenalty: config.frequencyPenalty,
      presencePenalty: config.presencePenalty,
      stopSequences: config.stopSequences,
      maxRetries,
      // OpenRouter slugs (they contain a '/') take the thinking level in their own options.
      reasoning: model.includes('/') ? undefined : reasoning,
      providerOptions: model?.startsWith('gemini')
        ? {
            google: {
              safetySettings: [
                {
                  category: 'HARM_CATEGORY_DANGEROUS_CONTENT',
                  threshold: 'BLOCK_ONLY_HIGH',
                },
              ],
            },
          }
        : model.includes('/')
          ? openRouterReasoning(reasoning)
          : undefined,
      abortSignal: signal,
      onError: (event) => {
        console.error(`[CHAT] Stream error for user ${user.id}: ${event.error}`);
        controller.abort();
      },
      onFinish: ({ usage, finishReason }) => {
        const duration = Date.now() - startTime;

        console.info(
          `[CHAT] Request completed - Duration: ${duration}ms, User: ${user.id} Total tokens: ${usage?.totalTokens} Finish Reason: ${finishReason}`
        );
      },
    });

    // Stream newline-delimited JSON so the client receives text deltas and
    // final usage metadata without mixing metadata into the visible response.
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(streamController) {
        let responseId: string | undefined;
        let responseModelId: string | undefined;
        let responseTimestamp: string | undefined;
        let finishReason: string | undefined;
        let costUsd: number | undefined;
        let isClosed = false;

        const getStreamErrorMessage = (error: unknown) => {
          if (APICallError.isInstance(error)) {
            console.error('[CHAT] Provider stream error: ', error.message);
            return error.statusCode === 429 ? FREE_MODELS_BUSY : FREE_MODELS_FAILED;
          }

          return FREE_MODELS_FAILED;
        };

        const closeWithError = (error: unknown) => {
          if (isClosed) return;

          streamController.enqueue(
            encoder.encode(
              `${JSON.stringify({ type: 'error', error: getStreamErrorMessage(error) })}\n`
            )
          );
          streamController.close();
          isClosed = true;
        };

        try {
          for await (const part of result.fullStream) {
            if (part.type === 'text-delta') {
              streamController.enqueue(
                encoder.encode(`${JSON.stringify({ type: 'text', text: part.text })}\n`)
              );
            } else if (part.type === 'reasoning-delta') {
              streamController.enqueue(
                encoder.encode(`${JSON.stringify({ type: 'reasoning', text: part.text })}\n`)
              );
            } else if (part.type === 'reasoning-end') {
              streamController.enqueue(
                encoder.encode(`${JSON.stringify({ type: 'reasoning-end' })}\n`)
              );
            } else if (part.type === 'file') {
              streamController.enqueue(
                encoder.encode(
                  `${JSON.stringify({
                    type: 'file',
                    file: {
                      base64: part.file.base64,
                      mediaType: part.file.mediaType,
                      name: getGeneratedFileName(part.file.mediaType),
                    },
                  })}\n`
                )
              );
            } else if (part.type === 'finish-step') {
              responseId = part.response.id;
              responseModelId = part.response.modelId;
              responseTimestamp = part.response.timestamp.toISOString();
              finishReason = part.finishReason;
              const stepCost = getReportedCostUsd(part.providerMetadata);
              if (stepCost !== undefined) costUsd = (costUsd ?? 0) + stepCost;
            } else if (part.type === 'finish') {
              streamController.enqueue(
                encoder.encode(
                  `${JSON.stringify({
                    type: 'metadata',
                    metadata: {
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
                    },
                  })}\n`
                )
              );
            } else if (part.type === 'error') {
              closeWithError(part.error);
              return;
            }
          }
          if (!isClosed) {
            streamController.close();
            isClosed = true;
          }
        } catch (error) {
          closeWithError(error);
        }
      },
      cancel() {
        controller.abort();
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        // no-transform stops Cloudflare from compressing/buffering the stream at the edge.
        'Cache-Control': 'no-cache, no-transform',
      },
    });
  } catch (err) {
    if (APICallError.isInstance(err)) {
      console.error(`[CHAT] API Call Error for user ${user.id}: `, err.message);
      return c.json(
        {
          success: false,
          err: err.statusCode === 429 ? FREE_MODELS_BUSY : FREE_MODELS_FAILED,
        },
        err.statusCode === 429 ? 429 : 500
      );
    }

    console.error(`[CHAT] Unexpected error for user ${user.id}: `, err);
    return c.json({ err: 'Something went wrong. Try again.' }, 500);
  }
};

export default chat;
