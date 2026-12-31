import axios from 'axios';
import { useAuth } from '@clerk/react-router';

import {
  chatRequestSchema,
  getToday,
  enabledModelsType,
  imageRequestSchema,
  videoRequestSchema,
  profilesType,
  type modelProviderType,
  type ImageAttachment,
  type ChatResponseMetadata,
  type ChatStreamPart,
} from 'utils';

import { type VideoFrameImage, type VideoJob } from 'utils';
import { IConfig, type IBaseModelConfig } from '@/store/index';
import type { WebAccess } from './model-capabilities';
import type { ImageToolOptions, PythonToolOptions, streamByokText } from './byok-providers';
import { generateByokVideo } from './byok-video';
import { startWithProjectText, untilAborted } from './project-files';
import type { ProjectSearchOptions } from './project-search/tools';
import { getProviderCode } from './provider-code';
import { isOfficeFile, sendOfficeFilesAsText } from './python/chat-files';

const configuredBaseURL = import.meta.env.VITE_API_ENDPOINT?.trim();
const baseURL = configuredBaseURL ? configuredBaseURL.replace(/\/+$/, '') : '/api';
const axiosInstance = axios.create({ baseURL });

type GetTokenOptions = Parameters<ReturnType<typeof useAuth>['getToken']>[0];
type ErrorType = { success: false; err: string; status?: number };

const getErrorMessage = (data: unknown, fallback: string) => {
  if (typeof data === 'object' && data !== null) {
    const errorData = data as { err?: unknown; message?: unknown };

    if (typeof errorData.err === 'string') return errorData.err;
    if (typeof errorData.message === 'string') return errorData.message;
  }

  return fallback;
};

const getResponseErrorMessage = async (res: Response, fallback: string) => {
  try {
    return getErrorMessage(await res.json(), fallback);
  } catch {
    return fallback;
  }
};

interface IMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  imageAttachments?: ImageAttachment[];
}

export type { ChatResponseMetadata, ChatStreamPart } from 'utils';

interface IGetGeneratedTextBase {
  model: enabledModelsType;
  provider?: modelProviderType;
  profile: profilesType;
  customInstructions?: string;
  projectInstructions?: string;
  memories?: string[];
  /** Of an own-key request. A hosted one has it in `projectText`, made to fit its message. */
  getProjectText?: Parameters<typeof streamByokText>[0]['getProjectText'];
  projectText?: string;
  modelConfig?: IBaseModelConfig;
  imageAttachments?: ImageAttachment[];
  /** Only used with the user's own key; the hosted server has no image models. */
  imageTool?: ImageToolOptions;
  python?: PythonToolOptions;
  projectSearch?: ProjectSearchOptions;
  readPictures?: Parameters<typeof streamByokText>[0]['readPictures'];
  readsPdfs: Parameters<typeof streamByokText>[0]['readsPdfs'];
  idsWithoutPictures?: Parameters<typeof streamByokText>[0]['idsWithoutPictures'];
  /** The model's reply limit from the provider's model list, for own-key requests. */
  maxOutputTokens?: number;
  /** What the model can do on the web, for own-key requests. */
  webAccess?: WebAccess;
  /** Searches and reads links with Firecrawl instead of the provider's own web tools. */
  firecrawlKey?: string;
  /** Finds pictures with Firecrawl, whoever searches the web. */
  imageSearchKey?: string;
  language?: string;
  getToken: (options?: GetTokenOptions) => Promise<string | null>;
  apiKey?: string;
  /** Provider retries on transient errors; omitted keeps the AI SDK default. */
  maxRetries?: number;
  /** The chat's id, for own-key requests. Only OpenRouter gets it. */
  sessionId?: string;
  signal?: AbortSignal;
}

interface IGetGeneratedTextWithMessages extends IGetGeneratedTextBase {
  messages: IMessage[];
  prompt?: never;
}

interface IGetGeneratedTextWithPrompt extends IGetGeneratedTextBase {
  prompt: string;
  messages?: never;
}

type IGetGeneratedText = IGetGeneratedTextWithMessages | IGetGeneratedTextWithPrompt;

/**
 * Streams the generated text from the API
 * @param {prompt, language}
 * @returns {Stream}
 */
export const getGeneratedText = async ({
  prompt,
  messages,
  model,
  provider,
  profile,
  language,
  getToken,
  apiKey,
  customInstructions,
  projectInstructions,
  memories,
  getProjectText,
  projectText,
  modelConfig,
  imageAttachments,
  imageTool,
  python,
  projectSearch,
  readPictures,
  readsPdfs,
  idsWithoutPictures,
  maxOutputTokens,
  webAccess,
  firecrawlKey,
  imageSearchKey,
  maxRetries,
  sessionId,
  signal,
}: IGetGeneratedText): Promise<ReadableStream<ChatStreamPart> | ErrorType> => {
  const requestPayload = {
    prompt,
    messages,
    language,
    profile,
    model,
    customInstructions,
    projectInstructions,
    memories,
    modelConfig,
    imageAttachments,
    maxRetries,
    today: getToday(),
  };
  const hasOfficeFile = [{ imageAttachments }, ...(messages ?? [])].some((message) =>
    message.imageAttachments?.some(isOfficeFile)
  );
  if (!apiKey && hasOfficeFile) {
    const sent = await sendOfficeFilesAsText(
      messages ?? [{ role: 'user', content: prompt ?? '', imageAttachments }],
      projectText ? projectText.length + 2 : 0
    );
    if (!sent) {
      return {
        success: false,
        err: 'This message is too long to send with its files on a free model. Shorten it, or use your own key.',
      };
    }
    Object.assign(requestPayload, {
      messages: sent,
      prompt: undefined,
      imageAttachments: undefined,
    });
  }
  if (!apiKey && projectText) {
    const { messages: sent, imageAttachments: files } = requestPayload;
    Object.assign(requestPayload, {
      messages: startWithProjectText<IMessage>(
        sent ?? [{ role: 'user', content: prompt ?? '', imageAttachments: files }],
        projectText
      ),
      prompt: undefined,
      imageAttachments: undefined,
    });
  }
  const requestBody = apiKey
    ? { success: true as const, data: requestPayload }
    : chatRequestSchema.safeParse(requestPayload);
  if (!requestBody.success) {
    return { success: false, err: 'Invalid chat request.' };
  }
  if (apiKey) {
    const code = await getProviderCode(signal);
    try {
      return await code.streamByokText({
        model,
        provider,
        profile,
        customInstructions,
        projectInstructions,
        memories,
        getProjectText,
        modelConfig,
        language: (language || 'en') as Parameters<typeof streamByokText>[0]['language'],
        prompt,
        messages,
        imageAttachments,
        imageTool,
        python,
        projectSearch,
        readPictures,
        readsPdfs,
        idsWithoutPictures,
        apiKey,
        maxOutputTokens,
        webAccess,
        firecrawlKey,
        imageSearchKey,
        maxRetries,
        today: requestPayload.today,
        sessionId,
        signal,
      });
    } catch {
      return {
        success: false,
        err: 'Provider request failed. Check your API key and browser access.',
      };
    }
  }
  // Clerk may still be loading, and Stop must not wait for it.
  const token = await untilAborted(getToken(), signal);
  signal?.throwIfAborted();

  const res = await fetch(`${baseURL}/chat`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(requestBody.data),
    signal,
  });

  if (!res.ok || !res.body) {
    const fallback =
      res.status === 429
        ? 'Free models are busy right now. Try again in a few minutes.'
        : res.status === 401
          ? 'Your session ended. Sign in again to keep chatting.'
          : res.status === 400
            ? "This request couldn't be sent. Try rephrasing or removing attachments."
            : 'Something went wrong. Try again.';
    const serverError = await getResponseErrorMessage(res, fallback);

    switch (res.status) {
      case 429:
        return { success: false, err: serverError, status: res.status };
      case 401:
        return { success: false, err: serverError, status: res.status };
      case 400:
        return { success: false, err: serverError, status: res.status };
      default:
        return { success: false, err: serverError, status: res.status };
    }
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';

  return new ReadableStream<ChatStreamPart>({
    async pull(controller) {
      const { value, done } = await reader.read();

      if (done) {
        if (buffer.trim()) controller.enqueue(JSON.parse(buffer) as ChatStreamPart);
        controller.close();
        return;
      }

      buffer += value;
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (line.trim()) controller.enqueue(JSON.parse(line) as ChatStreamPart);
      }
    },
    cancel() {
      void reader.cancel();
    },
  });
};

interface IGetGeneratedImage {
  prompt: string;
  model: enabledModelsType;
  provider?: modelProviderType;
  quality: IConfig['quality'];
  style: IConfig['style'];
  size?: string;
  referenceImages?: ImageAttachment[];
  getToken: (options?: GetTokenOptions) => Promise<string | null>;
  apiKey?: string;
  sessionId?: string;
  signal?: AbortSignal;
}

interface GeneratedImageResponse {
  b64_json: string;
  revisedPrompt?: string;
  usage?: ChatResponseMetadata['usage'];
}

export const getGeneratedImage = async ({
  prompt,
  model,
  provider,
  quality,
  style,
  size,
  referenceImages,
  getToken,
  apiKey,
  sessionId,
  signal,
}: IGetGeneratedImage): Promise<GeneratedImageResponse | ErrorType> => {
  const requestBody = imageRequestSchema.safeParse({
    prompt,
    model,
    quality,
    style,
    size,
    referenceImages,
  });
  if (!requestBody.success) {
    return { success: false, err: 'Invalid image request.' };
  }
  if (apiKey) {
    const code = await getProviderCode(signal);
    try {
      return await code.generateByokImage({
        prompt,
        model,
        provider,
        quality,
        style,
        size,
        referenceImages,
        apiKey,
        sessionId,
        signal,
      });
    } catch {
      return {
        success: false,
        err: 'Provider request failed. Check your API key and browser access.',
      };
    }
  }
  const token = await untilAborted(getToken(), signal);
  signal?.throwIfAborted();

  const res = await axiosInstance.post('/image', requestBody.data, {
    headers: { Authorization: `Bearer ${token}` },
    validateStatus: () => true,
    signal,
  });

  if (res.status < 200 || res.status >= 300 || !res.data) {
    const fallback =
      res.status === 429
        ? 'Free models are busy right now. Try again in a few minutes.'
        : res.status === 401
          ? 'Your session ended. Sign in again to keep chatting.'
          : res.status === 400
            ? "This request couldn't be sent. Try rephrasing or removing attachments."
            : 'Something went wrong. Try again.';
    const serverError = getErrorMessage(res.data, fallback);

    switch (res.status) {
      case 429:
        return { success: false, err: serverError, status: res.status };
      case 401:
        return { success: false, err: serverError, status: res.status };
      default:
        return { success: false, err: serverError, status: res.status };
    }
  }

  const response = res.data as GeneratedImageResponse;
  return {
    ...response,
    usage: response.usage && {
      inputTokens: response.usage.inputTokens,
      outputTokens: response.usage.outputTokens,
      totalTokens: response.usage.totalTokens,
    },
  };
};

export const getGeneratedVideo = async ({
  prompt,
  model,
  provider,
  apiKey,
  modelConfig,
  inputReferences,
  frameImages,
  signal,
  submitSignal,
  requestKey,
  sessionId,
  onJob,
}: {
  prompt: string;
  model: enabledModelsType;
  provider?: modelProviderType;
  apiKey?: string;
  modelConfig?: IBaseModelConfig;
  inputReferences?: ImageAttachment[];
  frameImages?: VideoFrameImage[];
  signal?: AbortSignal;
  submitSignal?: AbortSignal;
  requestKey?: string;
  sessionId?: string;
  onJob?: (job: VideoJob, downloading: boolean) => void;
}): Promise<
  | {
      url: string;
      mediaType: string;
      size: number;
      sourceUrl?: string;
      thumbnail?: string;
      width?: number;
      height?: number;
      jobId?: string;
      cost?: number;
      status?: 'generating' | 'ready' | 'expired' | 'failed';
    }
  | ErrorType
> => {
  const requestBody = videoRequestSchema.safeParse({
    prompt,
    model,
    inputReferences,
    frameImages,
    seed: modelConfig?.seed,
    ...(modelConfig?.duration ? { duration: modelConfig.duration } : {}),
    ...(modelConfig?.resolution ? { resolution: modelConfig.resolution } : {}),
    ...(modelConfig?.aspectRatio ? { aspectRatio: modelConfig.aspectRatio } : {}),
    ...(modelConfig?.generateAudio !== undefined
      ? { generateAudio: modelConfig.generateAudio }
      : {}),
  });
  if (!requestBody.success) return { success: false, err: 'Invalid video request.' };

  if (provider !== 'openrouter') {
    return { success: false, err: 'Video generation needs your own OpenRouter key.' };
  }
  if (!apiKey?.trim()) {
    return { success: false, err: 'Unlock or add your OpenRouter key in Settings.' };
  }
  return generateByokVideo({
    model,
    apiKey,
    prompt,
    modelConfig,
    inputReferences,
    frameImages,
    signal,
    submitSignal,
    requestKey,
    sessionId,
    onJob,
  });
};
