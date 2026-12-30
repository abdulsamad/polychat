import {
  APICallError,
  ToolChoiceViolationError,
  RetryError,
  generateImage,
  generateText,
  jsonSchema,
  NoObjectGeneratedError,
  Output,
  streamText,
  tool,
  wrapLanguageModel,
} from 'ai';
import { z } from 'zod';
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
  type PythonProgress,
  type ProjectSource,
  type PythonRun,
  getReportedCostUsd,
  openRouterReasoning,
  type WebActivity,
} from 'utils';
import {
  fetchVideoApi,
  OPENROUTER_APP_HEADERS,
  openRouterSession,
  parseVideoJob,
  type ReplyRequest,
  type RequestAction,
  type VideoFrameImage,
  type VideoJob,
} from 'utils';
import { finishVideoJob, submitVideoJob } from './video-jobs';
import type { ByokProvider } from './byok-vault';
import { isMockKey } from './mock-key';
import type { IBaseModelConfig } from '@/store';
import { describeFilesNotSent, isReadingFile, type ContextMessage } from './chat-context';
import {
  describeChatPictures,
  MAX_PICTURE_DESCRIPTION,
  pickPictures,
  type ChatPicture,
} from './chat-pictures';
import {
  getIgnoredSampling,
  getMaxOutputTokens,
  getThinkingUnavailable,
  hasCacheBreakpoints,
  usesLatestClaudeWebTools,
  type WebAccess,
} from './model-capabilities';
import { anySignal, createFirecrawlTools, type FirecrawlOutput } from './firecrawl';
import { PDF_MEDIA_TYPE } from '.';
import { describeLargePdfs, getLargePdfs } from './pdf';
import { createMarkReader, type CleanText } from './project-search/marks';
import {
  createProjectTools,
  isSamePlace,
  MAX_PASSAGE_READS,
  MAX_PROJECT_SEARCHES,
  type ProjectSearchOptions,
  type ProjectSearchPart,
} from './project-search/tools';
import { hasWebLink, splitWebLinks } from './web-links';
import {
  countSentFiles,
  MAX_SENT_PICTURES,
  type readDocumentPictures,
  type SeenDocument,
} from './document-pictures';
import {
  describeDataFile,
  describePdf,
  getDocumentChars,
  hasDocument,
  hasPdf,
  hasPicturesInside,
  isDocument,
  isPdf,
  isSentAsText,
  labelPicture,
  type PythonFiles,
} from './python/chat-files';
import {
  ATTACHED_DOCUMENT_NOTE,
  ATTACHED_PDF_NOTE,
  AVAILABLE_PYTHON,
  DOCUMENT_NOTE,
  NAME_MATCHING_NOTE,
  SCIPY_NOTE,
  SHOW_CHART_NOTE,
  STATSMODELS_NOTE,
} from './python/libraries';
import {
  cleanRunTitle,
  describeResult,
  MAX_MODEL_OUTPUT_CHARS,
  MAX_CODE_CHARS,
  PythonLibraryError,
  type PythonResult,
} from './python/results';

/** Whose a model is by its name, for chats saved without a provider on a model no longer offered. */
const MAKERS: readonly (readonly [RegExp, ByokProvider])[] = [
  [/^(gemini|nano-banana)/, 'google'],
  [/^(gpt|dall-e)/, 'openai'],
  [/^claude/, 'anthropic'],
  [/^mistral/, 'mistral'],
  [/^deepseek/, 'deepseek'],
];

/** Never throws: opening a chat asks it, and an old chat must still open. */
export const providerForModel = (
  model: availableModelsType,
  explicitProvider?: modelProviderType
): ByokProvider => {
  if (explicitProvider) return explicitProvider;
  const definition = supportedModels.find((entry) => entry.name === model);
  if (definition) return definition.provider;
  // OpenRouter has models of every maker.
  return MAKERS.find(([name]) => name.test(model))?.[1] ?? 'openrouter';
};

/** `credential` is the API key, or for Ollama the server URL. */
const createProvider = (provider: ByokProvider, credential: string, sessionId?: string) => {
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
        headers: { ...OPENROUTER_APP_HEADERS, ...openRouterSession(sessionId) },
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

const languageModel = (
  provider: ByokProvider,
  model: availableModelsType,
  client: any,
  responses = false
) => {
  // OpenAI and DeepSeek search only through their Responses API; other replies keep the Chat API.
  if (responses) return client.responses(model);
  if (provider === 'openrouter') return client(model);
  if (provider === 'ollama') return client.chatModel(model);
  return client.chat(model);
};

/** The provider's client, or in development the scripted one for the key `mock`. */
const getClient = async (provider: ByokProvider, credential: string, sessionId?: string) => {
  const client = createProvider(provider, credential, sessionId);
  // `DEV` stays written out here: that is what keeps the mock's code out of production builds.
  if (import.meta.env.DEV && isMockKey(provider, credential)) {
    const { createMockClient } = await import('utils/src/mock-model');
    return createMockClient(client);
  }
  return client;
};

/** How many searches or page reads one reply may make, to bound what it costs the key. */
const MAX_WEB_SEARCHES = 5;
const MAX_PAGE_READS = 3;
/** Out of the searches above, so a reply about a few subjects can show each. */
const MAX_IMAGE_SEARCHES = 3;
/** Room for each search and page read in a step of its own, a picture, and the reply. */
const MAX_STEPS = MAX_WEB_SEARCHES + MAX_PAGE_READS + 2;
const MAX_PYTHON_RUNS = 10;
/** From here on each result says how many are left, so the file is made before they run out. */
const FEW_PYTHON_RUNS = 3;

const describeRunsLeft = (left: number, canAskForMore: boolean) => {
  if (left > FEW_PYTHON_RUNS) return '';
  if (left <= 0 && canAskForMore) {
    return '\n\n[No Python runs are left. If the work is done, answer now. If it is not, run Python again: the user is then asked to allow more runs.]';
  }
  if (left <= 0) return '\n\n[That was the last Python run in this reply.]';
  return `\n\n[Python runs left in this reply: ${left}. If the user asked for a file and it is not made yet, write it now with what you have, and mark what you could not read.]`;
};

// The same in every request: naming the chat's files here would undo Claude's cache whenever one is
// added. The new prompt names them instead (see toModelMessage).
const PYTHON_TOOL_DESCRIPTION = [
  "Run Python in the user's browser and get back what it prints. Use it whenever an answer needs calculation (unit conversions, payment schedules and equations too), data analysis, or a chart or file made from data, instead of working numbers out yourself. Do not use it for code the user only wants to read, or to make something the user will operate, such as a calculator, form or game, unless they ask for Python or for a file such as Excel or Word: code here takes no input, so write that as an HTML page in your reply. You may run Python first for the numbers the page shows.",
  `Available: ${AVAILABLE_PYTHON}. ${SCIPY_NOTE} ${STATSMODELS_NOTE} ${NAME_MATCHING_NOTE} No internet and no other package, matplotlib included.`,
  `Print what you need to see, at most ${MAX_MODEL_OUTPUT_CHARS.toLocaleString('en')} characters a run: the middle of a longer output is left out.`,
  `A reply can run Python ${MAX_PYTHON_RUNS} times, failed runs included. Variables last between runs but not into the next reply, so finish a file the user asked for in this reply: look at the data in a few runs, write the file, then improve it if runs are left.`,
  `To show a chart, ${SHOW_CHART_NOTE} Charts appear in the reply on their own.`,
  `To give the user a file, save it in /output: it appears in the reply as a download. ${DOCUMENT_NOTE}`,
  'The user sees the code, its output, the charts and the files, so answer in words with what they mean, and never repeat the code or link to files or images.',
  'Data files from the chat are in the current folder under the names the messages give. Read them with code: what you see of them in the chat may be only the start.',
].join(' ');

/**
 * What to do when asked for photos on the provider's own search, which finds pages but gives the
 * model no pictures. Unprompted, models refuse and leave it there, or make an address up.
 */
const getPhotoSearchNote = (listsSources: boolean) =>
  [
    'When the user asks to find or see existing photos or images of something, and not for a new image, search the web for pages likely to have them.',
    // The name comes before the link: a citation covering the whole link becomes a numbered marker.
    'Say in one short sentence that the photos open on those pages, then list a few, and never answer with only a refusal. For each, write the page or site name as plain text, then what the page is about, then its link. You have not seen the photos, so do not describe them.',
    'Use only exact addresses that a search gave you: never guess one or write a Markdown image, and without an exact address give the page and site name alone.',
    listsSources &&
      'Pages you cite are also listed as links under your reply, so add no separate list of sources.',
  ]
    .filter(Boolean)
    .join(' ');

/** The provider's own web tools, which run on the provider and bill the user's key. */
const getWebTools = (
  provider: ByokProvider,
  model: string,
  client: any,
  { search, links }: { search: boolean; links: boolean }
) => {
  if (!search && !links) return undefined;
  if (provider === 'google') {
    return {
      ...(search && { google_search: client.tools.googleSearch({}) }),
      ...(links && { url_context: client.tools.urlContext({}) }),
    };
  }
  if (provider === 'anthropic') {
    const latest = usesLatestClaudeWebTools(model);
    return {
      ...(search && {
        web_search: (latest ? client.tools.webSearch_20260318 : client.tools.webSearch_20250305)({
          maxUses: MAX_WEB_SEARCHES,
        }),
      }),
      ...(links && {
        web_fetch: (latest ? client.tools.webFetch_20260318 : client.tools.webFetch_20250910)({
          maxUses: MAX_PAGE_READS,
        }),
      }),
    };
  }
  if (provider === 'openrouter' && search) {
    return { web_search: client.tools.webSearch({ maxResults: MAX_WEB_SEARCHES }) };
  }
  // A link the user pasted is opened by the same search tool, so it needs no tool of its own.
  if ((provider === 'openai' || provider === 'deepseek') && search) {
    return { web_search: client.tools.webSearch({}) };
  }
  return undefined;
};

/** What a Claude page read returns, as far as the source list needs it. */
interface PageReadOutput {
  type?: string;
  url?: string;
  content?: { title?: string };
}

/** Page links a search result carries, when the provider puts them there (DeepSeek, OpenAI). */
const searchResultSources = (output: unknown) => {
  const action = (output as { action?: { sources?: unknown } } | undefined)?.action;
  if (!Array.isArray(action?.sources)) return [];
  return action.sources.flatMap((source: unknown) => {
    const { url, title } = (source ?? {}) as { url?: unknown; title?: unknown };
    return typeof url === 'string'
      ? [{ url, title: typeof title === 'string' ? title : undefined }]
      : [];
  });
};

/** The query a search result reports, when its call did not carry one (OpenAI). */
const searchResultQuery = (output: unknown) => {
  const query = (output as { action?: { query?: unknown } } | undefined)?.action?.query;
  return typeof query === 'string' ? query : undefined;
};

/** The searches Gemini ran, which it reports with the reply instead of as tool calls. */
const groundingSearchQueries = (providerMetadata: unknown) => {
  const queries = (
    providerMetadata as { google?: { groundingMetadata?: { webSearchQueries?: unknown } } }
  )?.google?.groundingMetadata?.webSearchQueries;
  return Array.isArray(queries)
    ? queries.filter((query): query is string => typeof query === 'string')
    : [];
};

/** A position counted in Unicode characters, as OpenAI and OpenRouter count, as a string offset. */
const toStringOffset = (text: string, characters: number) => {
  let offset = 0;
  for (let counted = 0; counted < characters && offset < text.length; counted += 1) {
    offset += (text.codePointAt(offset) ?? 0) > 0xffff ? 2 : 1;
  }
  return offset;
};

/** Where OpenRouter says a source is cited, in Unicode characters of its step's text. */
const openRouterCitationRange = (providerMetadata: unknown) => {
  const range = (providerMetadata as { openrouter?: { startIndex?: unknown; endIndex?: unknown } })
    ?.openrouter;
  return typeof range?.startIndex === 'number' &&
    typeof range.endIndex === 'number' &&
    range.endIndex > range.startIndex
    ? { start: range.startIndex, end: range.endIndex }
    : undefined;
};

interface GroundingSupport {
  segment?: { text?: unknown };
  groundingChunkIndices?: unknown;
}

/**
 * The sentences Gemini based on its search results, each with the pages behind it. Its positions
 * count bytes, so a sentence is found by its text instead.
 */
const groundingCitations = (providerMetadata: unknown) => {
  const grounding = (
    providerMetadata as {
      google?: { groundingMetadata?: { groundingSupports?: unknown; groundingChunks?: unknown } };
    }
  )?.google?.groundingMetadata;
  const chunks: unknown[] = Array.isArray(grounding?.groundingChunks)
    ? grounding.groundingChunks
    : [];
  const supports: unknown[] = Array.isArray(grounding?.groundingSupports)
    ? grounding.groundingSupports
    : [];
  return supports.flatMap((value) => {
    const support = (value ?? {}) as GroundingSupport;
    const text = support.segment?.text;
    if (typeof text !== 'string' || !text.trim() || !Array.isArray(support.groundingChunkIndices)) {
      return [];
    }
    const pages = support.groundingChunkIndices.flatMap((index: unknown) => {
      const web =
        typeof index === 'number'
          ? (chunks[index] as { web?: { uri?: unknown; title?: unknown } } | undefined)?.web
          : undefined;
      return typeof web?.uri === 'string'
        ? [{ url: web.uri, title: typeof web.title === 'string' ? web.title : undefined }]
        : [];
    });
    return pages.length ? [{ text, pages }] : [];
  });
};

/** A provider tool call's input, which may arrive as JSON text. Gemini names several at once. */
const toolInput = (input: unknown): { queries: string[]; urls: string[] } => {
  let value = input;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return { queries: [], urls: [] };
    }
  }
  const record = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const toTexts = (one: unknown, many: unknown) =>
    [one, ...(Array.isArray(many) ? many : [])].filter(
      (text): text is string => typeof text === 'string' && text !== ''
    );
  return {
    queries: toTexts(record.query, record.queries),
    urls: toTexts(record.url, record.urls),
  };
};

// Gemini 3 tells of its own tools as `server:...`, and only when ours go along.
const webSearchToolNames = new Set([
  'web_search',
  'google_search',
  'server:GOOGLE_SEARCH_WEB',
  'image_search',
]);
const pageReadToolNames = new Set(['web_fetch', 'url_context', 'server:URL_CONTEXT']);

/** DeepSeek tells of a search as it starts, but its SDK passes that on only once it is over. */
const getStartedDeepSeekSearch = (event: unknown) => {
  const { type, item } = (event ?? {}) as {
    type?: unknown;
    item?: { type?: unknown; id?: unknown };
  };
  return type === 'response.output_item.added' &&
    item?.type === 'web_search_call' &&
    typeof item.id === 'string'
    ? item.id
    : undefined;
};

interface WebCall {
  activity: WebActivity;
  detail?: string;
}

/** How long a provider that doesn't tell of its searches is silent before the reply shows more. */
const SILENT_SEARCH_MS = 2000;

const getToolAction = (toolName: string): RequestAction | undefined => {
  if (toolName === 'run_python') return 'python';
  if (toolName === 'generate_image') return 'ask-picture';
  if (toolName === 'image_search') return 'images';
  if (toolName === 'search_project') return 'search-project';
  if (toolName === 'read_passage') return 'read-passage';
  if (webSearchToolNames.has(toolName)) return 'search';
  return pageReadToolNames.has(toolName) ? 'read' : undefined;
};

/**
 * The request keeps its tools and allows none. The AI SDK's own `toolChoice` would hide what comes
 * of a web search that still waits, and ask again and again for it.
 */
const withoutToolUse = (model: Parameters<typeof wrapLanguageModel>[0]['model']) =>
  wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: 'v4',
      transformParams: async ({ params }) => ({ ...params, toolChoice: { type: 'none' } }),
    },
  });

/**
 * Has Claude keep a reply's steps: each later step sends all earlier ones again, and Claude bills
 * them in full unless a request marks where a copy ends. The newest result of our own tools gets
 * the one mark that a chat leaves free, on the request only, so marks never add up over steps.
 * OpenRouter copies a message's mark to every result in it, so there the last result holds it.
 */
const withStepCache = (
  model: Parameters<typeof wrapLanguageModel>[0]['model'],
  provider: 'anthropic' | 'openrouter'
) =>
  wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: 'v4',
      transformParams: async ({ params }) => {
        const at = params.prompt.findLastIndex(({ role }) => role === 'tool');
        const message = params.prompt[at];
        if (message?.role !== 'tool') return params;
        const mark = <T extends { providerOptions?: (typeof message)['providerOptions'] }>(
          marked: T
        ): T => ({
          ...marked,
          providerOptions: {
            ...marked.providerOptions,
            [provider]: { cacheControl: { type: 'ephemeral' } },
          },
        });
        const prompt = [...params.prompt];
        prompt[at] =
          provider === 'anthropic'
            ? mark(message)
            : {
                ...message,
                content: message.content.map((part, index) =>
                  index === message.content.length - 1 ? mark(part) : part
                ),
              };
        return { ...params, prompt };
      },
    },
  });

const LATE_WEB_CALL =
  'This reply was stopped. The model went back to the web after reading this project, and what it looks up could give away what it read. Retry, or turn web search off.';

interface ProviderCall {
  toolCallId: string;
  providerExecuted?: boolean;
  providerMetadata?: { anthropic?: { caller?: unknown } };
}

/** The status of a provider's answer, also after its retries ran out, as on a 429. */
const statusOf = (thrown: unknown) => {
  const error = RetryError.isInstance(thrown) ? thrown.lastError : thrown;
  return APICallError.isInstance(error) ? error.statusCode : undefined;
};

/** Turns a provider failure into a message that says what to fix. */
const describeProviderError = (
  provider: ByokProvider,
  credential: string,
  thrown: unknown,
  pdfs: readonly ImageAttachment[] = [],
  /** Documents of an earlier message that went along. They can be left out in the composer. */
  [document, ...others]: readonly ImageAttachment[] = [],
  /** The provider took the request and began to answer, so its key and address work. */
  hasBegun = false
) => {
  const label = modelProviderLabels[provider];
  const error = RetryError.isInstance(thrown) ? thrown.lastError : thrown;
  const status = statusOf(thrown);
  const sentAgain =
    document && `${document.name}${others.length ? ` and ${others.length} more` : ''}`;

  if (status === undefined) {
    if (hasBegun) return `${label} stopped before the reply was done. Try again.`;
    // Some providers (OpenAI) leave CORS headers off error responses, so the browser reports
    // a rejected key as a network failure.
    if (provider !== 'ollama') {
      return `Couldn't reach ${label}. Check your API key and connection${sentAgain ? `, or leave out ${sentAgain}` : ''}.`;
    }
    const origin = typeof window === 'undefined' ? 'this site' : window.location.origin;
    return `Couldn't reach Ollama at ${credential}. Check that it is running and that OLLAMA_ORIGINS allows ${origin}.`;
  }
  if (status === 401 || status === 403) {
    return `${label} rejected the API key. Check it in Settings.`;
  }
  if (status === 402) {
    return `${label} says this account has no credit left. Add credit with the provider, then retry.`;
  }
  if (status === 413) {
    return (
      describeLargePdfs(pdfs, provider) ??
      `This message is too large for ${label}. Shorten it, or ${sentAgain ? `leave out ${sentAgain}` : 'attach less'}.`
    );
  }
  if (status === 429) {
    // Waiting a moment doesn't help a free key whose day is used up. Which limit it was isn't read.
    const freeKeyHint =
      provider === 'google'
        ? ' If your key is free, its daily limit may be used up, or this model may need billing turned on at Google.'
        : '';
    return `${label} is limiting requests. Wait a moment, then retry.${freeKeyHint}`;
  }
  if (status === 404) return `${label} couldn't find this model, or your key can't use it.`;
  // Bad requests carry the provider's own explanation, such as a model that cannot read images.
  const detail = status === 400 && error instanceof Error ? error.message.slice(0, 200) : '';
  const hint =
    sentAgain && [400, 422].includes(status) && !isBillingRefusal(error)
      ? ` Leaving out ${sentAgain} may help.`
      : '';
  if (detail) return `${label}: ${hint ? detail.replace(/[.\s]*$/, '.') : detail}${hint}`;
  return status >= 500
    ? `${label} is having trouble (${status}). Try again in a minute.`
    : `${label} couldn't complete the request (${status}).${hint}`;
};

/** An image model from the chat model's own provider, offered to it as a generate_image tool. */
export interface ImageToolOptions {
  model: availableModelsType;
  /** The provider's image model that also takes pictures, if it has one. */
  editModel?: availableModelsType;
  /** The user's attached images, which a call that names no picture goes by. */
  referenceImages?: ImageAttachment[];
  /** Those of the chat that a call can change. */
  pictures?: readonly ChatPicture[];
  /** The picture with its content, or null when this browser no longer has it. */
  readPicture?: (file: ImageAttachment) => Promise<ImageAttachment | null>;
  /** Asks the person which pictures to change. Nothing means none. */
  askAboutPictures?: (question: {
    prompt: string;
    suggested: readonly ChatPicture[];
  }) => Promise<readonly ChatPicture[] | undefined>;
}

type MadePicture =
  | {
      base64: string;
      mediaType: string;
      usage?: ChatResponseMetadata['usage'];
      model: availableModelsType;
      description: string;
      madeFrom: string[];
      /** What the model is told of it. */
      text: string;
    }
  /** Nothing was made or paid for. One that named no picture there is may be tried once more. */
  | { problem: string; isMisnamed?: true };

export interface PythonToolOptions extends PythonFiles {
  /** Runs one piece of code. It rejects only when Python itself could not run, or on Stop. */
  run: (code: string, onProgress: (progress: PythonProgress) => void) => Promise<PythonResult>;
  /** Names of the files that `projectText` tells of. */
  projectNames?: ReadonlySet<string>;
  /** Asks the person to allow more runs. Without it, a reply ends at the limit. */
  askForMore?: () => Promise<boolean>;
}

type PythonPart = Extract<ChatStreamPart, { type: 'python-progress' | 'python-run' | 'file' }>;

// Models that cannot call tools answer a request that includes them with a 400, 404 or 422.
const isToolRejection = (error: unknown) =>
  APICallError.isInstance(error) && [400, 404, 422].includes(error.statusCode ?? 0);

/**
 * Searches refused in a row, by key and model. After two, replies stop asking for a while instead
 * of each waiting for a refusal; one alone may be a passing limit.
 */
const searchRefusals = new Map<string, { count: number; at: number }>();
const SEARCH_REFUSED_MS = 10 * 60 * 1000;

/** Asks again from the next reply on. The person turned search on, perhaps with billing added. */
export const forgetSearchRefusals = () => searchRefusals.clear();

/** Gemini answers a wrong key with a 400. */
const isKeyRefusal = (status: number, error: unknown) =>
  status === 400 && /api[ _]key/i.test(String((error as Error).message));

/**
 * Whether a request the provider never began to answer may have failed for its web search alone:
 * a model or setting that can't be used with it, a Google key without billing (429), or
 * OpenRouter without credit (402).
 */
const isSearchRefusal = (provider: ByokProvider, error: unknown) => {
  const status = statusOf(error);
  // OpenAI's refusals reach the browser as network failures (see describeProviderError).
  if (status === undefined) return provider === 'openai';
  if (status === 429) return provider === 'google';
  if (status === 402) return provider === 'openrouter';
  if (isKeyRefusal(status, error)) return false;
  return [400, 403, 404, 422].includes(status);
};

/** Claude answers an empty balance with a 400. */
const isBillingRefusal = (error: unknown) =>
  /credit balance|billing/i.test(String((error as Error).message));

/**
 * Whether it may have failed for the pictures in documents, or for a PDF that is locked, too long or
 * too large. Other statuses say nothing about what was sent. Some servers answer 500 to a second
 * picture.
 */
const isPictureRefusal = (provider: ByokProvider, error: unknown) => {
  const status = statusOf(error);
  // As in isSearchRefusal.
  if (status === undefined) return provider === 'openai';
  if (isKeyRefusal(status, error) || isBillingRefusal(error)) return false;
  return [400, 404, 413, 415, 422].includes(status) || (status >= 500 && provider === 'ollama');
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
  imageTool,
  python,
  projectSearch,
  readPictures,
  readsPdfs,
  idsWithoutPictures,
  customInstructions,
  projectInstructions,
  memories,
  getProjectText,
  modelConfig,
  maxOutputTokens,
  webAccess,
  firecrawlKey,
  imageSearchKey,
  maxRetries,
  today,
  sessionId,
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
  /** Lets a text-only model make pictures through an image model from the same provider. */
  imageTool?: ImageToolOptions;
  python?: PythonToolOptions;
  /** Set when the model may search the chat's project, and there is something to find in it. */
  projectSearch?: ProjectSearchOptions;
  /** Set for a model that reads images: it also gets the pictures inside Word and PowerPoint files. */
  readPictures?: typeof readDocumentPictures;
  /** Off for a model that can't read PDFs, whose Python opens them instead. */
  readsPdfs: boolean;
  /** Documents and PDFs of older turns, here for Python. Their pictures and pages went with those. */
  idsWithoutPictures?: ReadonlySet<string>;
  customInstructions?: string;
  projectInstructions?: string;
  memories?: string[];
  /** The text of the project's files, which goes before everything else in the chat. */
  getProjectText?: (runsPython: boolean) => Promise<string>;
  modelConfig?: IBaseModelConfig;
  /** The model's reply limit from the provider's model list, when it gives one. */
  maxOutputTokens?: number;
  /**
   * What the model can do on the web. Linked pages are read whenever the model can; web search
   * also needs the chat's Web search setting. Unset sends no web tools.
   */
  webAccess?: WebAccess;
  /**
   * Set when the chat searches with Firecrawl: its tools take the place of the provider's own, for
   * search and for links.
   */
  firecrawlKey?: string;
  /** Set when replies can show pictures from the web: Firecrawl finds them, whoever searches. */
  imageSearchKey?: string;
  /** Provider retries on transient errors; omitted keeps the AI SDK default. */
  maxRetries?: number;
  /** The person's date, as YYYY-MM-DD. */
  today: string;
  /** The chat's id. Only OpenRouter gets it, to group the chat's requests. */
  sessionId?: string;
  signal?: AbortSignal;
}): Promise<ReadableStream<ChatStreamPart>> => {
  const config = getAssistantConfig(
    profile,
    language,
    customInstructions,
    modelConfig,
    today,
    projectInstructions,
    memories
  );
  const providerName = providerForModel(model, provider);
  // Leave out what the model ignores (some providers reject it) and stay within its reply limit.
  const ignoredSampling = getIgnoredSampling(providerName, model, config.reasoning);
  const modelMaxTokens = getMaxOutputTokens(providerName, model, maxOutputTokens);
  const replyLimit =
    config.maxTokens !== undefined && modelMaxTokens !== undefined
      ? Math.min(config.maxTokens, modelMaxTokens)
      : config.maxTokens;
  const client = (await getClient(providerName, apiKey, sessionId)) as any;
  // Only a link in the new message is read, so one old link does not add reads to every reply.
  const latestUserText = messages
    ? (messages.filter(({ role }) => role === 'user').at(-1)?.content ?? '')
    : prompt || '';
  const usesBuiltInSearch = Boolean(!firecrawlKey && webAccess?.search && modelConfig?.webSearch);
  const toWebTools = (search: boolean) =>
    firecrawlKey
      ? undefined
      : getWebTools(providerName, model, client, {
          search,
          links: Boolean(webAccess?.links && hasWebLink(latestUserText)),
        });
  const webTools = toWebTools(usesBuiltInSearch);
  // Once the model has read something of the project, text in it could have the model send more of
  // the project out in a search or an address. So the web stays off until the reply ends.
  let isWebClosed = false;
  /** The first step that can have read it. Those before had written their calls by then. */
  let firstClosedStep = Infinity;
  // Claude refuses a request whose tools differ from those its thinking or a waiting search had.
  let closesAllTools = false;
  let hasSearch = false;
  let hasLinkTool = false;
  const lateWebCall = new AbortController();
  const begunCalls = new Set<string>();
  /** Whether Claude began it after it read the project, which it was told it can't. */
  const isLateWebCall = (call: ProviderCall, step: number) => {
    // Code that Claude wrote can call its web tools, and names the call that runs the code.
    const caller = call.providerMetadata?.anthropic?.caller as { toolId?: string } | undefined;
    if (step < firstClosedStep || begunCalls.has(caller?.toolId ?? '')) {
      begunCalls.add(call.toolCallId);
    }
    return Boolean(closesAllTools && call.providerExecuted && !begunCalls.has(call.toolCallId));
  };
  // As with Python, not beside the web tools of Gemini before 3.
  const picturesKey = webTools && webAccess?.replacesImageTool ? undefined : imageSearchKey;
  const createWebTools = (firecrawl: string) => {
    const { image_search, ...pageTools } = createFirecrawlTools({
      apiKey: firecrawl,
      linkedUrls: (messages ?? [{ role: 'user', content: prompt || '' }])
        .filter(({ role }) => role === 'user')
        .flatMap(({ content }) => splitWebLinks(content).flatMap(({ href }) => href ?? [])),
      maxSearches: MAX_WEB_SEARCHES,
      maxImageSearches: MAX_IMAGE_SEARCHES,
      maxPageReads: MAX_PAGE_READS,
      isClosed: () => isWebClosed,
      signal,
    });
    return { ...(firecrawlKey && pageTools), ...(picturesKey && { image_search }) };
  };
  const anyFirecrawlKey = firecrawlKey ?? picturesKey;
  const firecrawlTools = anyFirecrawlKey ? createWebTools(anyFirecrawlKey) : undefined;
  /** Else it is the provider's own web tool. */
  const isFirecrawlTool = (toolName: string) =>
    Boolean(firecrawlTools && toolName in firecrawlTools);
  let sendPictureProgress: (() => void) | undefined;
  /** By tool call. */
  const editedPictures = new Map<string, string[]>();
  /** Calls that wait for the person are not making anything yet. */
  let heldPictures = 0;
  let wasEditRefused = false;
  let lastPictureQuestion: Promise<unknown> = Promise.resolve();
  /** One at a time, since calls of a step run side by side. A no counts for the rest of the reply. */
  const askAboutPictures = async (prompt: string, suggested: readonly ChatPicture[]) => {
    heldPictures += 1;
    sendPictureProgress?.();
    const asking = lastPictureQuestion.then(async () => {
      if (wasEditRefused || signal?.aborted) return undefined;
      const answer = await imageTool?.askAboutPictures?.({ prompt, suggested });
      if (!answer?.length) wasEditRefused = true;
      return answer;
    });
    lastPictureQuestion = asking.catch(() => undefined);
    try {
      return await asking;
    } finally {
      heldPictures -= 1;
      sendPictureProgress?.();
    }
  };
  const makePicture = async (
    prompt: string,
    labels: readonly string[],
    toolCallId: string
  ): Promise<MadePicture> => {
    if (!imageTool) throw new Error('No image model.');
    const { model, editModel, referenceImages = [], pictures = [], readPicture } = imageTool;
    const picked = pickPictures(pictures, labels);
    if ('problem' in picked) return { ...picked, isMisnamed: true };
    const isEdit = picked.pictures.length > 0;
    if (isEdit && !editModel) {
      return {
        problem:
          "Nothing was made: none of this provider's image models can change a picture. Tell the user, and don't make a new one in its place.",
      };
    }
    let chosen: readonly ChatPicture[] = picked.pictures;
    if (picked.mustAsk) {
      const answer = await askAboutPictures(prompt, chosen);
      signal?.throwIfAborted();
      if (!answer?.length) {
        return {
          problem:
            "Nothing was changed: the user didn't confirm which picture to change. Don't try again. Ask them which one they mean.",
        };
      }
      chosen = answer;
    }
    const files: ImageAttachment[] = [];
    for (const { label, file } of chosen) {
      const read = await readPicture?.(file);
      if (!read) {
        return {
          problem: `Nothing was made: ${label} is no longer in this browser. Ask the user to attach it again.`,
        };
      }
      files.push(read);
    }
    signal?.throwIfAborted();
    const sent = isEdit ? files : editModel ? referenceImages : [];
    const usedModel = sent.length && editModel ? editModel : model;
    const madeFrom = isEdit
      ? [...new Set(chosen.map(({ id, file }) => file.editOf ?? id))]
      : sent.map(({ id }) => id);
    if (isEdit) {
      editedPictures.set(toolCallId, madeFrom);
      sendPictureProgress?.();
    }
    const image = await generateByokImage({
      model: usedModel,
      provider: providerName,
      apiKey,
      prompt,
      referenceImages: sent,
      quality: 'standard',
      style: 'vivid',
      sessionId,
      signal,
    });
    const names = chosen.map(({ label }) => label).join(' and ');
    return {
      base64: image.b64_json,
      mediaType: image.mediaType,
      usage: image.usage,
      model: usedModel,
      description: prompt.slice(0, MAX_PICTURE_DESCRIPTION),
      madeFrom,
      text: isEdit
        ? `${picked.mustAsk ? `The user chose ${names}. ` : ''}A new picture was made from ${names} and is already shown to the user. The original is unchanged.`
        : 'The image was generated and is already shown to the user.',
    };
  };
  const imageTools = imageTool && {
    generate_image: tool({
      description: `Generate an image from a description, or change pictures already in this chat. Use it only when the user asks for an image, drawing or picture, or for a change to one. To change or combine pictures, name them in "pictures" by their labels in the app's note, never for a picture that should be new. If the request could mean more than one picture, ask the user which before you call this. The image is shown to the user automatically, so never repeat it as a link, SVG or base64.${picturesKey ? ' To show existing photos of real things, use image_search instead.' : usesBuiltInSearch || firecrawlKey ? ' When the user wants existing photos of real things, search the web instead.' : ''}`,
      inputSchema: z.object({
        prompt: z
          .string()
          .describe(
            'A detailed description of the image to generate, or of what to change and what to keep.'
          ),
        pictures: z
          .array(z.string())
          .optional()
          .describe(
            'Up to 4 labels of pictures to change or combine, such as "Picture 2". Leave it out for a new image.'
          ),
      }),
      execute: ({ prompt: imagePrompt, pictures = [] }, { toolCallId }) =>
        makePicture(imagePrompt, pictures, toolCallId),
      // The picture goes to the user, not back into the model's context.
      toModelOutput: ({ output }) => ({
        type: 'text',
        value: 'problem' in output ? output.problem : output.text,
      }),
    }),
  };
  let sendPythonPart: ((part: PythonPart) => void) | undefined;
  let pythonRuns = 0;
  let pythonLimit = MAX_PYTHON_RUNS;
  let wereMoreRefused = false;
  /** Shown until it is answered, whatever another call of the same step reports meanwhile. */
  let question: PythonProgress | undefined;
  let asking: Promise<boolean> | undefined;
  const canAskForMore = () => Boolean(python?.askForMore) && !wereMoreRefused;
  /** Once for all calls of a step, which can run side by side. */
  const askForMore = () => {
    asking ??= (async () => {
      question = { phase: 'asking', runs: pythonLimit, more: MAX_PYTHON_RUNS };
      sendPythonPart?.({ type: 'python-progress', progress: question });
      const areAllowed = Boolean(await python?.askForMore?.());
      question = undefined;
      asking = undefined;
      sendPythonPart?.({ type: 'python-progress' });
      if (areAllowed) pythonLimit += MAX_PYTHON_RUNS;
      else wereMoreRefused = true;
      return areAllowed;
    })();
    return asking;
  };
  // Gemini before 3 drops our tools while its web tools are on, so files go in as text there.
  const pythonTools = python &&
    !(webTools && webAccess?.replacesImageTool) && {
      run_python: tool({
        description: PYTHON_TOOL_DESCRIPTION,
        inputSchema: z.object({
          title: z
            .string()
            .optional()
            .catch(undefined)
            .describe(
              'What this code is for, in 3 to 8 plain words in the language of the chat, such as "Read the first 3 pages". The user sees it as the name of this step.'
            ),
          code: z.string().describe('The Python code to run.'),
        }),
        execute: async ({ title, code }): Promise<string> => {
          pythonRuns += 1;
          const runNumber = pythonRuns;
          while (runNumber > pythonLimit) {
            if (!python.askForMore) {
              return `Not run: a reply can run Python ${MAX_PYTHON_RUNS} times. Answer with what you have.`;
            }
            if (!canAskForMore() || !(await askForMore())) {
              signal?.throwIfAborted();
              return 'Not run: the user did not allow more Python runs. Answer with what you have, and say what is not finished.';
            }
          }
          if (code.length > MAX_CODE_CHARS) return 'Not run: the code is too long.';
          // Not the call's own id: some providers start those again at each step.
          const id = crypto.randomUUID();
          const name = cleanRunTitle(title);
          const sendRun = (run: Omit<PythonRun, 'id' | 'code' | 'title'>) =>
            sendPythonPart?.({
              type: 'python-run',
              run: { id, code, ...(name && { title: name }), ...run },
            });
          sendRun({ status: 'running' });
          try {
            const result = await python.run(code, (progress) =>
              sendPythonPart?.({ type: 'python-progress', progress })
            );
            const { files = [], ...shown } = result;
            sendRun({
              status: result.error ? 'failed' : 'done',
              ...shown,
              ...(files.length && { files: files.map(({ name: fileName }) => fileName) }),
            });
            for (const file of files) sendPythonPart?.({ type: 'file', file, fromPython: true });
            return `${describeResult(result)}${describeRunsLeft(pythonLimit - pythonRuns, canAskForMore())}`;
          } catch (error) {
            if (signal?.aborted) throw error;
            const message = error instanceof Error ? error.message : 'Python could not run.';
            sendRun({ status: 'unavailable', error: message });
            if (error instanceof PythonLibraryError) {
              return `Not run: ${message} Python still works for code that does not import it.`;
            }
            return `Python is not available: ${message} Do not run it again in this reply. Tell the user, and answer without it if you can.`;
          } finally {
            sendPythonPart?.({ type: 'python-progress' });
          }
        },
      }),
    };
  let sendProjectPart: ((part: ProjectSearchPart) => void) | undefined;
  // As with Python, not beside the web tools of Gemini before 3.
  const project =
    projectSearch && !(webTools && webAccess?.replacesImageTool)
      ? createProjectTools(projectSearch, {
          signal,
          onRead: () => {
            isWebClosed = true;
          },
          getEnds: () =>
            hasSearch || hasLinkTool || picturesKey
              ? {
                  allTools: closesAllTools,
                  search: hasSearch,
                  link: hasLinkTool,
                  pictures: Boolean(picturesKey),
                }
              : undefined,
          send: (part) => sendProjectPart?.(part),
        })
      : undefined;
  // OpenAI's Chat API drops these models' thinking once a request has a tool. Chats accept that for
  // the image tool, but in Compare it would change the answers being judged.
  const keepsThinkingWithTools = Boolean(
    (pythonTools || project || (picturesKey && !firecrawlKey)) &&
    !imageTools &&
    getThinkingUnavailable(providerName, model)
  );
  // Tools this app runs itself, unlike the provider's web tools.
  const ownTools =
    imageTools || firecrawlTools || pythonTools || project
      ? { ...imageTools, ...firecrawlTools, ...pythonTools, ...project?.tools }
      : undefined;
  const getMaxSteps = () =>
    MAX_STEPS +
    (pythonTools ? pythonLimit : 0) +
    (project ? MAX_PROJECT_SEARCHES + MAX_PASSAGE_READS : 0);
  type Steps = {
    toolCalls: ({ toolName: string } & ProviderCall)[];
    toolResults?: { toolName: string; output: unknown }[];
    rawFinishReason?: string;
  }[];
  const madeImage = (steps: Steps) => {
    const rounds = steps
      .map(({ toolCalls, toolResults = [] }) => ({
        calls: toolCalls.filter(({ toolName }) => toolName === 'generate_image').length,
        misnamed: toolResults.filter(
          ({ toolName, output }) =>
            toolName === 'generate_image' && (output as { isMisnamed?: true })?.isMisnamed
        ).length,
      }))
      .filter(({ calls }) => calls > 0);
    return rounds.length > 1 || rounds.some(({ calls, misnamed }) => calls > misnamed);
  };
  // First, so the person's own instructions and the reply language still have the last word. The
  // translator returns only the revised text, so a request for photos is text to translate there.
  const toInstructions = (withSearch: boolean, findsPictures: boolean) =>
    withSearch && !findsPictures && profile !== 'grammar-corrector'
      ? `${getPhotoSearchNote(!webAccess?.mayLackSources)}\n\n${config.prompt}`
      : config.prompt;
  const sentMessages: Parameters<typeof toModelMessage>[0][] = messages ?? [
    { role: 'user', content: prompt || '', imageAttachments },
  ];
  requireContent(sentMessages.flatMap(({ imageAttachments: files = [] }) => files));
  const picturesNote = describeChatPictures(imageTool?.pictures ?? []);
  const isNew = ({ id }: ImageAttachment) => !idsWithoutPictures?.has(id);
  const newFiles = sentMessages.flatMap(({ imageAttachments: files = [] }) => files).filter(isNew);
  const readPdfs = readsPdfs ? newFiles.filter(isPdf) : [];
  const largePdfs = getLargePdfs(newFiles, providerName);
  /** Of the chat's document, sent again. Without it, there is still a question to answer. */
  const sentAgain = sentMessages
    .slice(0, -1)
    .flatMap(({ isCacheable, imageAttachments: files = [] }) => (isCacheable ? files : []))
    .filter(isReadingFile);
  const documents = readPictures
    ? sentMessages.map(({ imageAttachments: files = [] }) =>
        files.filter((file) => isDocument(file) && isNew(file))
      )
    : [];
  /** By the document's id. The new prompt's come first, and the files that it had share the room. */
  const seeDocuments = async (canRunCode: boolean) => {
    const seen = new Map<string, SeenDocument>();
    let room = MAX_SENT_PICTURES - countSentFiles(newFiles);
    for (const files of [...documents].reverse()) {
      if (!files.length || room <= 0) continue;
      const read = await readPictures?.(
        files.map((file) => ({
          file,
          maxChars: getDocumentChars(canRunCode && Boolean(python?.names.has(file.id))),
        })),
        { room }
      );
      if (!read) return undefined;
      for (const [at, { id }] of files.entries()) {
        const document = read[at];
        if (!document) continue;
        seen.set(id, document);
        room -= document.sent;
      }
    }
    return seen;
  };
  const startStream = async (
    withOwnTools: boolean,
    withSearch: boolean,
    withPages: boolean,
    seen?: ReadonlyMap<string, SeenDocument>
  ) => {
    const webTools = toWebTools(withSearch);
    closesAllTools = Boolean(webTools) && providerName === 'anthropic';
    hasSearch = Boolean(firecrawlKey || (webTools && withSearch));
    hasLinkTool = Boolean(webTools && ('web_fetch' in webTools || 'url_context' in webTools));
    const useResponsesApi =
      keepsThinkingWithTools || Boolean(webTools && webAccess?.searchUsesResponsesApi);
    // The page reader is there only while the prompt has a link, and a cache belongs to its tools.
    const canCache = !(webTools && 'web_fetch' in webTools);
    const canRunCode = Boolean(withOwnTools && pythonTools);
    // Not for the translator, nor where Gemini before 3 drops our tools for its own.
    const canChangePictures =
      withOwnTools &&
      profile !== 'grammar-corrector' &&
      !(webTools && webAccess?.replacesImageTool);
    const cacheMark = getFileCacheMark(providerName, model);
    const modelMessages = await Promise.all(
      sentMessages.map((message, index) =>
        toModelMessage(message, python, canRunCode, providerName, {
          canCache,
          cacheMark,
          // The translator would take the names for text to translate.
          namesFiles: index === sentMessages.length - 1 && profile !== 'grammar-corrector',
          seen,
          readsPictures: Boolean(readPictures),
          readsPdfs,
          sentPdfs: withPages ? readPdfs.filter((file) => !largePdfs.includes(file)) : [],
          picturesNote: canChangePictures && index === sentMessages.length - 1 ? picturesNote : '',
        })
      )
    );
    const projectText = await getProjectText?.(canRunCode);
    const tools = { ...config.tools, ...(withOwnTools && ownTools), ...webTools };
    const offlineTools = Object.keys(tools).filter((name) => !(webTools && name in webTools));
    /** Refused Python runs would only buy more steps, unless another tool may still help. */
    const isPythonUsedUp = () =>
      pythonRuns >= pythonLimit &&
      !canAskForMore() &&
      !imageTools &&
      !firecrawlTools &&
      !project &&
      !webTools;
    const plainModel = languageModel(providerName, model, client, useResponsesApi);
    const textModel =
      // Not for the image tools alone: their replies end after one round, so nothing would be read.
      withOwnTools && (pythonTools || project || firecrawlTools) && isClaude(providerName, model)
        ? withStepCache(plainModel, providerName)
        : plainModel;
    return streamText({
      model: textModel,
      instructions: toInstructions(withSearch, withOwnTools && Boolean(picturesKey)),
      messages: projectText
        ? startWithText(modelMessages, projectText, canCache ? cacheMark : undefined)
        : modelMessages,
      temperature: ignoredSampling.temperature ? undefined : config.temperature,
      seed: config.seed,
      tools,
      // One round of image generation, or as many as the web tools and Python need, then the model
      // writes its reply. Its last step asks for no more tools, so it ends with an answer; a reply
      // whose model calls one anyway ends with what it has.
      stopWhen: withOwnTools
        ? ({ steps }: { steps: Steps }) =>
            steps.length >= getMaxSteps() ||
            madeImage(steps.slice(0, -1)) ||
            // With no tools left Claude has answered, unless it only paused.
            (closesAllTools &&
              steps.length > firstClosedStep &&
              steps.at(-1)?.rawFinishReason !== 'pause_turn') ||
            steps.some(({ toolCalls }, at) => toolCalls.some((call) => isLateWebCall(call, at)))
        : undefined,
      prepareStep:
        withOwnTools && (firecrawlTools || pythonTools || project)
          ? ({ steps, stepNumber }: { steps: Steps; stepNumber: number }) => {
              if (isWebClosed) firstClosedStep = Math.min(firstClosedStep, stepNumber);
              const isLast =
                stepNumber === getMaxSteps() - 1 || madeImage(steps) || isPythonUsedUp();
              if (isWebClosed && closesAllTools) return { model: withoutToolUse(textModel) };
              return {
                ...(isLast && { toolChoice: 'none' }),
                ...(isWebClosed && webTools && { activeTools: offlineTools }),
              };
            }
          : undefined,
      toolChoice: config.toolChoice,
      maxOutputTokens: replyLimit,
      topP: ignoredSampling.topP ? undefined : config.topP,
      frequencyPenalty: config.frequencyPenalty,
      presencePenalty: config.presencePenalty,
      abortSignal:
        project && closesAllTools
          ? anySignal([lateWebCall.signal, ...(signal ? [signal] : [])])
          : signal,
      stopSequences: config.stopSequences,
      includeRawChunks: withSearch && providerName === 'deepseek',
      // A key without search answers 429 every time, so waiting through each retry is for nothing.
      maxRetries:
        withSearch && providerName === 'google' ? Math.min(maxRetries ?? 2, 1) : maxRetries,
      reasoning:
        providerName === 'openrouter'
          ? undefined
          : // In chat these answer without thinking (see getThinkingUnavailable), searching or not.
            withSearch && getThinkingUnavailable(providerName, model)
            ? 'none'
            : config.reasoning,
      providerOptions:
        providerName === 'google'
          ? {
              google: {
                safetySettings: [
                  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_ONLY_HIGH' },
                ],
              },
            }
          : providerName === 'openrouter'
            ? openRouterReasoning(config.reasoning)
            : providerName === 'openai' && useResponsesApi
              ? // Keep the conversation off OpenAI's servers, as the Chat API does, and cap searches.
                // Sources come from the reply's citations, which carry page titles, not from every
                // page the search looked at.
                {
                  openai: {
                    store: false,
                    maxToolCalls: MAX_WEB_SEARCHES,
                    includeWebSearchSources: false,
                  },
                }
              : undefined,
    } as any);
  };

  let isOpen = true;
  let silenceTimer: ReturnType<typeof setTimeout> | undefined;
  return new ReadableStream<ChatStreamPart>({
    cancel() {
      isOpen = false;
      clearTimeout(silenceTimer);
    },
    async start(controller) {
      let responseId: string | undefined;
      let responseModelId: string | undefined;
      let responseTimestamp: string | undefined;
      let finishReason: string | undefined;
      let costUsd: number | undefined;
      let firstInputTokens: number | undefined;
      let hasOutput = false;
      // The provider took the request, so what fails after this is not a refusal.
      let hasBegun = false;
      const send = (part: ChatStreamPart) => {
        hasOutput = true;
        controller.enqueue(part);
      };
      sendPythonPart = (part) => {
        // Code stopped with the reply can still report once its stream has closed.
        if (!isOpen || signal?.aborted) return;
        if (part.type === 'python-progress') {
          controller.enqueue(question ? { ...part, progress: question } : part);
        } else send(part);
      };
      sendProjectPart = (part) => {
        if (isOpen && !signal?.aborted) controller.enqueue(part);
      };
      // The address each page read asked for, by tool call, to name a page that failed.
      const pageReads = new Map<string, string>();
      // The same page can come back from several searches; list it once.
      const sentSources = new Set<string>();
      const sendSource = (url: string, title?: string) => {
        if (sentSources.has(url)) return;
        sentSources.add(url);
        send({ type: 'source', source: { url, ...(title && { title }) } });
      };
      // Like progress, a query is not output: a reply that only searched can still be retried.
      const sentQueries = new Set<string>();
      const sendSearchQuery = (query?: string, service?: 'firecrawl') => {
        const trimmed = query?.trim();
        const key = `${service ?? ''}:${trimmed}`;
        if (!trimmed || sentQueries.has(key)) return;
        sentQueries.add(key);
        controller.enqueue({ type: 'search-query', query: trimmed, ...(service && { service }) });
      };
      // By call, and sent once it has run: until then the status names it.
      const runningQueries = new Map<string, string[]>();
      // The newest is the one shown, and an older one again when that ends first.
      const runningWebCalls = new Map<string, WebCall>();
      const sendWebActivity = () =>
        controller.enqueue({ type: 'web-activity', ...[...runningWebCalls.values()].at(-1) });
      let isSilenceTold = false;
      const stopWatchingSilence = () => {
        clearTimeout(silenceTimer);
        if (!isSilenceTold) return;
        isSilenceTold = false;
        controller.enqueue({ type: 'web-activity' });
      };
      // Held until the reply ends, since the model can try a page again and get it.
      const unreadPages = new Set<string>();
      const readPages = new Set<string>();
      const sendFirecrawlOutput = ({
        query,
        results,
        images,
        page,
        credits,
        problem,
        failedUrl,
      }: FirecrawlOutput) => {
        if (credits) controller.enqueue({ type: 'web-credits', credits });
        sendSearchQuery(query, firecrawlKey ? undefined : 'firecrawl');
        for (const { url, title } of results ?? []) sendSource(url, title);
        if (images?.length) send({ type: 'found-images', images });
        if (page) {
          readPages.add(page.url);
          sendSource(page.url, page.title);
        }
        // The service failing says more than the page it failed on.
        if (problem) controller.enqueue({ type: 'web-problem', problem });
        else if (failedUrl) unreadPages.add(failedUrl);
      };
      const sendUnreadPages = () => {
        for (const url of unreadPages) if (!readPages.has(url)) send({ type: 'unread-link', url });
      };
      // The reply so far, to place citations: providers give them as positions in a text block, in
      // a step's text, or as the cited sentence itself.
      let replyText = '';
      let stepStart = 0;
      const textBlockStarts = new Map<string, number>();
      // OpenRouter names its cited ranges before its step's text is complete.
      let stepCitations: { url: string; start: number; end: number }[] = [];
      const sentCitations = new Set<string>();
      const sendCitation = (url: string, start: number, end: number) => {
        if (!(start >= 0 && end > start && end <= replyText.length)) return;
        const key = `${start}:${end}:${url}`;
        if (sentCitations.has(key)) return;
        sentCitations.add(key);
        const toClean = (at: number) => markReader?.toClean(at) ?? at;
        // It may have covered only a mark.
        if (toClean(end) <= toClean(start)) return;
        controller.enqueue({
          type: 'citation',
          citation: { url, start: toClean(start), end: toClean(end) },
        });
      };
      const markReader = project && createMarkReader((mark) => Boolean(project.getSource(mark)));
      const citedSources: ProjectSource[] = [];
      /** The text without its marks, which become citations if this reply was given them. */
      const sendClean = ({ text, marks }: CleanText) => {
        if (text) send({ type: 'text', text });
        for (const { mark, at } of marks) {
          const source = project?.getSource(mark);
          if (!source) continue;
          // Two passages of one page open at the same place.
          let cited = citedSources.find(
            (other) => other.mark === mark || (source.page && isSamePlace(other, source))
          );
          if (!cited) {
            cited = source;
            citedSources.push(source);
            sendProjectPart?.({ type: 'project-source', source });
          }
          sendProjectPart?.({ type: 'project-citation', citation: { mark: cited.mark, at } });
        }
      };
      const sendText = (text: string) => {
        replyText += text;
        if (markReader) sendClean(markReader.push(text));
        else send({ type: 'text', text });
      };
      const sendHeldText = () => markReader && sendClean(markReader.end());
      /** What it found, when it doesn't say what it used. */
      const sendUncitedSources = () => {
        if (citedSources.length) return;
        for (const source of project?.getSources() ?? []) {
          if (citedSources.some((other) => isSamePlace(other, source))) continue;
          citedSources.push(source);
          sendProjectPart?.({ type: 'project-source', source });
        }
      };
      // Progress is not output: a request whose only parts were progress can still be retried.
      let pendingImages = 0;
      const setPendingImages = (count: number) => {
        pendingImages = count;
        const edited = [...editedPictures.values()];
        controller.enqueue({
          type: 'image-progress',
          // A call can start to wait before the stream tells of it.
          pending: Math.max(0, count - heldPictures),
          ...(edited.length && { edited }),
        });
      };
      sendPictureProgress = () => {
        if (isOpen && !signal?.aborted) setPendingImages(pendingImages);
      };
      // Tokens the image model reported, added to the chat model's own totals at the end.
      const imageUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
      let imageUsageUnreported = false;
      let hasUnpricedPicture = false;
      const stepActions = new Set<RequestAction>();
      /** Made while the step that asked for them still runs, and listed after it. */
      let stepPictures: ReplyRequest[] = [];
      const withImageTokens = (chatTokens: number | undefined, imageTokens: number) =>
        chatTokens === undefined ? undefined : chatTokens + imageTokens;

      let withPages = true;
      let werePagesSuspected = false;
      let hasPictures = documents.some(({ length }) => length > 0);
      let withPictures = hasPictures;
      let werePicturesSuspected = false;
      let wasStatusGiven = false;
      let areMissedTold = false;
      const drawn = new Map<boolean, ReturnType<typeof seeDocuments>>();
      const getSeen = async (withOwnTools: boolean) => {
        if (!withPictures) return undefined;
        const canRunCode = Boolean(withOwnTools && pythonTools);
        const seeing = drawn.get(canRunCode) ?? seeDocuments(canRunCode).catch(() => undefined);
        drawn.set(canRunCode, seeing);
        controller.enqueue({ type: 'document-pictures', state: 'drawing' });
        const seen = await seeing;
        controller.enqueue({ type: 'document-pictures', state: 'drawn' });
        const read = [...(seen?.values() ?? [])];
        hasPictures = seen
          ? read.some(({ chosen }) => chosen > 0)
          : (await Promise.all(documents.flat().map(hasPicturesInside))).some(Boolean);
        withPictures = read.some(({ sent }) => sent > 0);
        return seen;
      };

      const pump = async (withOwnTools: boolean, withSearch: boolean) => {
        const seen = await getSeen(withOwnTools);
        let step = -1;
        // Tools can run side by side, and while the model still writes the next call.
        const writtenCalls = new Set<string>();
        const runningCalls = new Set<string>();
        const sendPhase = () =>
          controller.enqueue({
            type: 'phase',
            phase: writtenCalls.size ? 'writing' : runningCalls.size ? 'tools' : 'waiting',
          });
        // Only until it says something: after that the dots or its thinking show that it goes on.
        let isSearchSilent =
          withSearch &&
          (providerName === 'openrouter' ||
            (providerName === 'google' && (!withOwnTools || webAccess?.replacesImageTool)));
        const watchSilence = () => {
          stopWatchingSilence();
          if (!isSearchSilent || writtenCalls.size || runningCalls.size) return;
          silenceTimer = setTimeout(() => {
            if (!isOpen || signal?.aborted) return;
            isSilenceTold = true;
            controller.enqueue({ type: 'web-activity', activity: 'thinking' });
          }, SILENT_SEARCH_MS);
        };
        watchSilence();
        for await (const part of (await startStream(withOwnTools, withSearch, withPages, seen))
          .fullStream) {
          if (part.type === 'raw') {
            const id = getStartedDeepSeekSearch(part.rawValue);
            if (id) {
              runningWebCalls.set(id, { activity: 'search' });
              sendWebActivity();
            }
            continue;
          }
          const action = part.type === 'tool-call' && getToolAction(part.toolName);
          if (action) stepActions.add(action);
          if (part.type === 'tool-input-start') {
            writtenCalls.add(part.id);
            sendPhase();
          } else if (part.type === 'tool-call') {
            writtenCalls.delete(part.toolCallId);
            runningCalls.add(part.toolCallId);
            sendPhase();
          } else if (part.type === 'tool-result' || part.type === 'tool-error') {
            runningCalls.delete(part.toolCallId);
            sendPhase();
          }
          if (part.type === 'text-delta' || part.type === 'reasoning-delta') isSearchSilent = false;
          watchSilence();
          if (part.type === 'tool-call' && isLateWebCall(part as ProviderCall, step)) {
            const error = new Error(LATE_WEB_CALL);
            lateWebCall.abort(error);
            throw error;
          }
          if (part.type === 'text-delta') {
            sendText(part.text);
          } else if (part.type === 'start-step') {
            hasBegun = true;
            step += 1;
            const arePagesMissed = withPages
              ? readPdfs.some((file) => largePdfs.includes(file))
              : readPdfs.length > 0;
            if ((arePagesMissed || (hasPictures && !withPictures)) && !areMissedTold) {
              areMissedTold = true;
              const areDropped =
                (werePagesSuspected && !withPages) || (werePicturesSuspected && !withPictures);
              controller.enqueue({
                type: 'document-pictures',
                state: 'left-out',
                ...(areDropped && wasStatusGiven && { wereRefused: true }),
              });
            }
            stepStart = replyText.length;
            stepCitations = [];
            stepActions.clear();
            stepPictures = [];
          } else if (part.type === 'text-start') {
            // What a model says before using a tool and its answer after are separate paragraphs.
            if (withOwnTools && stepStart > 0 && replyText.length === stepStart) {
              sendText('\n\n');
              stepStart = replyText.length;
            }
            textBlockStarts.set(part.id, replyText.length);
          } else if (part.type === 'text-end') {
            sendHeldText();
            // Claude cites whole text blocks; OpenAI gives a range within the block.
            const blockStart = textBlockStarts.get(part.id) ?? stepStart;
            const block = replyText.slice(blockStart);
            for (const citation of part.citations ?? []) {
              if (citation.source.sourceType !== 'url') continue;
              const { url, title } = citation.source;
              sendSource(url, title);
              if (citation.startIndex !== undefined && citation.endIndex !== undefined) {
                sendCitation(
                  url,
                  blockStart + toStringOffset(block, citation.startIndex),
                  blockStart + toStringOffset(block, citation.endIndex)
                );
              } else {
                sendCitation(url, blockStart, replyText.length);
              }
            }
          } else if (part.type === 'reasoning-delta') send({ type: 'reasoning', text: part.text });
          else if (part.type === 'reasoning-end') send({ type: 'reasoning-end' });
          else if (part.type === 'file')
            send({
              type: 'file',
              file: {
                base64: part.file.base64,
                mediaType: part.file.mediaType,
                name: `generated-file.${part.file.mediaType.split('/')[1] || 'bin'}`,
              },
            });
          else if (part.type === 'tool-input-start' && part.toolName === 'run_python') {
            sendPythonPart?.({ type: 'python-progress', progress: { phase: 'writing' } });
          } else if (part.type === 'tool-error' && part.toolName === 'run_python') {
            sendPythonPart?.({ type: 'python-progress' });
          } else if (part.type === 'tool-call' && part.toolName === 'generate_image') {
            setPendingImages(pendingImages + 1);
          } else if (part.type === 'tool-error' && part.toolName === 'generate_image') {
            editedPictures.delete(part.toolCallId);
            setPendingImages(pendingImages - 1);
          } else if (part.type === 'tool-result' && part.toolName === 'generate_image') {
            const image = part.output as MadePicture;
            editedPictures.delete(part.toolCallId);
            setPendingImages(pendingImages - 1);
            if ('problem' in image) continue;
            hasUnpricedPicture = true;
            const { inputTokens, outputTokens, totalTokens } = image.usage ?? {};
            stepPictures.push({
              actions: ['picture'],
              model: image.model,
              inputTokens,
              outputTokens,
            });
            const imageTotal =
              totalTokens ??
              (inputTokens !== undefined || outputTokens !== undefined
                ? (inputTokens ?? 0) + (outputTokens ?? 0)
                : undefined);
            if (imageTotal === undefined) imageUsageUnreported = true;
            else {
              imageUsage.inputTokens += inputTokens ?? 0;
              imageUsage.outputTokens += outputTokens ?? 0;
              imageUsage.totalTokens += imageTotal;
            }
            // Named after the image model so the user can see what made (and billed) it.
            const fileName = String(image.model).replace(/[^\w.-]+/g, '-');
            send({
              type: 'file',
              file: {
                base64: image.base64,
                mediaType: image.mediaType,
                name: `${fileName}.${image.mediaType.split('/')[1] || 'png'}`,
                description: image.description,
                ...(image.madeFrom.length && { madeFrom: image.madeFrom }),
              },
            });
          } else if (part.type === 'source' && part.sourceType === 'url') {
            sendSource(part.url, part.title);
            const range = openRouterCitationRange(part.providerMetadata);
            if (range) stepCitations.push({ url: part.url, ...range });
          } else if (
            part.type === 'tool-call' &&
            (webSearchToolNames.has(part.toolName) || pageReadToolNames.has(part.toolName))
          ) {
            const { queries, urls } = toolInput(part.input);
            const isSearch = webSearchToolNames.has(part.toolName);
            const detail = isSearch ? queries[0] : urls[0];
            if (!isSearch && detail) pageReads.set(part.toolCallId, detail);
            // Firecrawl's comes with its result: a call past the reply's limit never runs.
            if (isSearch && !isFirecrawlTool(part.toolName)) {
              runningQueries.set(part.toolCallId, queries);
            }
            runningWebCalls.set(part.toolCallId, {
              activity: part.toolName === 'image_search' ? 'images' : isSearch ? 'search' : 'read',
              ...(detail && { detail }),
            });
            sendWebActivity();
          } else if (
            (part.type === 'tool-result' || part.type === 'tool-error') &&
            (webSearchToolNames.has(part.toolName) || pageReadToolNames.has(part.toolName))
          ) {
            runningWebCalls.delete(part.toolCallId);
            sendWebActivity();
            if (isFirecrawlTool(part.toolName)) {
              if (part.type === 'tool-result') sendFirecrawlOutput(part.output as FirecrawlOutput);
              continue;
            }
            for (const query of runningQueries.get(part.toolCallId) ?? []) sendSearchQuery(query);
            runningQueries.delete(part.toolCallId);
            // A page Claude read comes back as a tool result, not a source.
            const page = part.type === 'tool-result' ? (part.output as PageReadOutput) : undefined;
            if (page?.type === 'web_fetch_result' && page.url) {
              sendSource(page.url, page.content?.title);
            } else if (part.type === 'tool-result' && webSearchToolNames.has(part.toolName)) {
              sendSearchQuery(searchResultQuery(part.output));
              for (const { url, title } of searchResultSources(part.output)) sendSource(url, title);
            } else {
              // A page that could not be opened: say so, or the reply may read as if it had been.
              const url = pageReads.get(part.toolCallId);
              const failed =
                part.type === 'tool-error' || page?.type === 'web_fetch_tool_result_error';
              if (url && failed) send({ type: 'unread-link', url });
            }
          } else if (part.type === 'finish-step') {
            // A step's tool results arrive before its end, so anything still pending never ran
            // (the SDK skips tools when a step stops for another reason, such as the length limit).
            editedPictures.clear();
            if (pendingImages) setPendingImages(0);
            if (pythonTools) sendPythonPart?.({ type: 'python-progress' });
            sendHeldText();
            for (const query of [...runningQueries.values()].flat()) sendSearchQuery(query);
            runningQueries.clear();
            if (runningWebCalls.size) {
              runningWebCalls.clear();
              sendWebActivity();
            }
            responseId = part.response.id;
            responseModelId = part.response.modelId;
            responseTimestamp = part.response.timestamp.toISOString();
            finishReason = part.finishReason;
            firstInputTokens ??= part.usage.inputTokens;
            const groundingQueries = groundingSearchQueries(part.providerMetadata);
            for (const query of groundingQueries) sendSearchQuery(query);
            // Gemini and OpenRouter search without a tool call to tell of it.
            if (groundingQueries.length || stepCitations.length) stepActions.add('search');
            if (part.finishReason !== 'tool-calls') stepActions.add('answer');
            const stepText = replyText.slice(stepStart);
            for (const { url, start, end } of stepCitations) {
              sendCitation(
                url,
                stepStart + toStringOffset(stepText, start),
                stepStart + toStringOffset(stepText, end)
              );
            }
            stepCitations = [];
            // Gemini's sentences come in reply order, so each is looked for after the last.
            let searchFrom = stepStart;
            for (const { text, pages } of groundingCitations(part.providerMetadata)) {
              let at = replyText.indexOf(text, searchFrom);
              if (at < 0) at = replyText.indexOf(text, stepStart);
              if (at < 0) continue;
              searchFrom = at + text.length;
              for (const page of pages) {
                sendSource(page.url, page.title);
                sendCitation(page.url, at, at + text.length);
              }
            }
            const stepCost = getReportedCostUsd(part.providerMetadata);
            if (stepCost !== undefined) costUsd = (costUsd ?? 0) + stepCost;
            controller.enqueue({
              type: 'request',
              request: {
                actions: [...stepActions],
                model: part.response.modelId || model,
                id: part.response.id,
                inputTokens: part.usage.inputTokens,
                outputTokens: part.usage.outputTokens,
                cachedInputTokens: part.usage.inputTokenDetails.cacheReadTokens,
                reasoningTokens: part.usage.outputTokenDetails.reasoningTokens,
              },
              costUsd: stepCost,
            });
            writtenCalls.clear();
            runningCalls.clear();
            if (part.finishReason === 'tool-calls') sendPhase();
            for (const request of stepPictures) controller.enqueue({ type: 'request', request });
          } else if (part.type === 'finish') {
            const metadata: ChatResponseMetadata = {
              usage: {
                inputTokens: withImageTokens(part.totalUsage.inputTokens, imageUsage.inputTokens),
                outputTokens: withImageTokens(
                  part.totalUsage.outputTokens,
                  imageUsage.outputTokens
                ),
                totalTokens: withImageTokens(part.totalUsage.totalTokens, imageUsage.totalTokens),
                reasoningTokens: part.totalUsage.outputTokenDetails.reasoningTokens,
                cachedInputTokens: part.totalUsage.inputTokenDetails.cacheReadTokens,
              },
              firstInputTokens,
              ...(imageUsageUnreported ? { imageUsageUnreported } : {}),
              ...(hasUnpricedPicture ? { hasUnpricedPicture } : {}),
              finishReason: finishReason || part.finishReason,
              costUsd,
              responseId,
              modelId: responseModelId,
              timestamp: responseTimestamp,
            };
            controller.enqueue({ type: 'metadata', metadata });
          } else if (part.type === 'error' && !ToolChoiceViolationError.isInstance(part.error)) {
            throw part.error;
          }
          // Text or thinking after a call doesn't mean that its tool is done.
          const hasEnded = part.type === 'text-end' || part.type === 'reasoning-end';
          if (hasEnded && runningCalls.size) sendPhase();
        }
      };

      let withOwnTools = Boolean(ownTools);
      const searchKey = `${providerName} ${model} ${apiKey}`;
      const refused = searchRefusals.get(searchKey);
      let withSearch =
        usesBuiltInSearch &&
        !(refused && refused.count > 1 && Date.now() - refused.at < SEARCH_REFUSED_MS);
      let wasRefused = false;
      for (;;) {
        try {
          await pump(withOwnTools, withSearch).finally(stopWatchingSilence);
          sendHeldText();
          sendUncitedSources();
          if (withSearch) searchRefusals.delete(searchKey);
          else if (usesBuiltInSearch) {
            controller.enqueue({ type: 'web-problem', problem: 'refused' });
            if (wasRefused) {
              searchRefusals.set(searchKey, { count: (refused?.count ?? 0) + 1, at: Date.now() });
            }
          }
          sendUnreadPages();
          break;
        } catch (error) {
          // What it read counts as output: asked again without it, it would answer as if there were none.
          const canAskAgain = !hasOutput && !isWebClosed && !signal?.aborted;
          const refusedPdfs = withPages ? readPdfs : [];
          if (canAskAgain && !hasBegun && isPictureRefusal(providerName, error)) {
            const canDropMore = withSearch || withOwnTools;
            // Only once, and for the new prompt only where Python can open the PDFs instead.
            const dropsPages =
              !werePagesSuspected &&
              readPdfs.length > largePdfs.length &&
              (sentAgain.some(isPdf) || (withOwnTools && Boolean(pythonTools)));
            const dropsPictures = withPictures && (!werePicturesSuspected || !canDropMore);
            // These first and together, as few refusals say what they are about.
            if (dropsPages || dropsPictures) {
              if (dropsPages) {
                withPages = false;
                werePagesSuspected = true;
              }
              withPictures = false;
              werePicturesSuspected = true;
              // Without one, it may have been a lost connection or a limit, and is not remembered.
              wasStatusGiven = (statusOf(error) ?? 500) < 500;
              continue;
            }
            // Refused without them too, so they go again while something else is left out.
            if (canDropMore) {
              withPages = true;
              withPictures = hasPictures;
            }
          }
          // Search is on by default, so a key or model it doesn't work for must still answer.
          if (withSearch && canAskAgain && !hasBegun && isSearchRefusal(providerName, error)) {
            if (pendingImages) setPendingImages(0);
            withSearch = false;
            wasRefused = true;
            continue;
          }
          // A model that cannot call tools still gets to answer, just without our tools.
          if (withOwnTools && canAskAgain && isToolRejection(error)) {
            if (pendingImages) setPendingImages(0);
            withOwnTools = false;
            // Python can't open the PDFs any more.
            withPages = true;
            // They were what it refused, so search may work after all.
            withSearch ||= wasRefused;
            wasRefused = false;
            if (firecrawlKey) controller.enqueue({ type: 'web-problem', problem: 'no-tools' });
            continue;
          }
          sendHeldText();
          sendUncitedSources();
          sendUnreadPages();
          controller.enqueue({
            type: 'error',
            error: lateWebCall.signal.aborted
              ? LATE_WEB_CALL
              : describeProviderError(
                  providerName,
                  apiKey,
                  error,
                  refusedPdfs,
                  sentAgain,
                  hasBegun
                ),
          });
          break;
        }
      }
      isOpen = false;
      controller.close();
    },
  });
};

/** Files gone from this browser are named or refused before (`nameMissingFiles`, `readReferences`). */
const requireContent = (files: readonly { dataUrl: string; name?: string }[]) => {
  const empty = files.find(({ dataUrl }) => !dataUrl);
  if (empty) throw new Error(`${empty.name ?? 'A picture'} has no content to send.`);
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
  requireContent(imageAttachments ?? []);
  const providerName = providerForModel(model as availableModelsType, provider);
  try {
    const result = await generateText({
      model: languageModel(providerName, model as availableModelsType, apiKey),
      instructions: system,
      messages: [
        {
          role: 'user',
          content: imageAttachments?.length ? toFileParts(prompt, imageAttachments, []) : prompt,
        },
      ],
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

const toFileParts = (
  text: string,
  attachments: readonly ImageAttachment[],
  pictures: readonly { label: string; data: string }[]
) => [
  ...(text ? [{ type: 'text' as const, text }] : []),
  ...attachments.map((attachment) => ({
    type: 'file' as const,
    data: dataUrlToBase64(attachment.dataUrl),
    mediaType: attachment.mediaType,
    filename: attachment.name,
  })),
  ...pictures.flatMap(({ label, data }) => [
    { type: 'text' as const, text: label },
    { type: 'file' as const, data, mediaType: 'image/jpeg' },
  ]),
];

const isClaude = (
  provider: modelProviderType,
  model: string
): provider is 'anthropic' | 'openrouter' =>
  provider === 'anthropic' || (provider === 'openrouter' && /^~?anthropic\//.test(model));

/**
 * How a service is told to cache a request up to a part of it. Claude caches only when asked, and
 * GPT-5.6 and later look for a copy only where one was asked for or at the end of a message.
 */
const getFileCacheMark = (provider: modelProviderType, model: string) => {
  const cacheControl = { type: 'ephemeral' as const };
  if (provider === 'anthropic') return { anthropic: { cacheControl } };
  if (provider === 'openrouter' && /^~?(?:anthropic|openai)\//.test(model)) {
    return { openrouter: { cacheControl } };
  }
  return provider === 'openai' && hasCacheBreakpoints(model)
    ? { openai: { promptCacheBreakpoint: { mode: 'explicit' as const } } }
    : undefined;
};

const toModelMessage = async (
  {
    role,
    content,
    imageAttachments = [],
    earlierDataFiles = [],
    isCacheable,
  }: {
    role: 'system' | 'user' | 'assistant';
    content: string;
    imageAttachments?: ImageAttachment[];
    earlierDataFiles?: ContextMessage['earlierDataFiles'];
    isCacheable?: boolean;
  },
  python: PythonToolOptions | undefined,
  canRunCode: boolean,
  provider: modelProviderType,
  {
    canCache,
    cacheMark,
    namesFiles,
    seen,
    readsPictures,
    readsPdfs,
    sentPdfs,
    picturesNote,
  }: {
    canCache: boolean;
    cacheMark: ReturnType<typeof getFileCacheMark>;
    namesFiles: boolean;
    readsPictures: boolean;
    readsPdfs: boolean;
    sentPdfs: readonly ImageAttachment[];
    /** Says which pictures of the chat can be changed. */
    picturesNote: string;
    seen?: ReadonlyMap<string, SeenDocument>;
  }
) => {
  const dataFiles = imageAttachments.filter((file) =>
    isSentAsText(file, { provider, hasPython: Boolean(python) })
  );
  const pdfs = imageAttachments.filter(isPdf);
  const isSent = (file: ImageAttachment) =>
    !dataFiles.includes(file) && (!isPdf(file) || sentPdfs.includes(file));
  const described = new Set([...dataFiles, ...pdfs].map(({ id }) => python?.names.get(id)));
  const otherFiles =
    canRunCode && namesFiles
      ? (python?.files ?? []).filter(
          ({ name }) => !described.has(name) && !python?.projectNames?.has(name)
        )
      : [];
  const getPythonName = ({ id }: ImageAttachment) =>
    canRunCode ? python?.names.get(id) : undefined;
  const notes = [
    hasDocument(python?.files ?? []) && ATTACHED_DOCUMENT_NOTE,
    hasPdf(python?.files ?? []) && ATTACHED_PDF_NOTE,
  ].filter(Boolean);
  const hasEarlier = (extension: RegExp, test = (_name: string) => true) =>
    earlierDataFiles.some(({ pythonName }) => extension.test(pythonName) && test(pythonName));
  const canSeePages = (pythonName: string) => {
    const size = python?.files.find(({ name }) => name === pythonName)?.size ?? 0;
    return !getLargePdfs([{ mediaType: PDF_MEDIA_TYPE, size }], provider).length;
  };
  const notSentAgain = [
    readsPictures && hasEarlier(/\.(?:docx|pptx)$/i) && 'Pictures inside Word and PowerPoint files',
    readsPdfs && hasEarlier(/\.pdf$/i, canSeePages) && 'Pages of PDFs',
  ].filter(Boolean);
  const fileTexts = [
    ...(await Promise.all(
      dataFiles.map((file) =>
        describeDataFile(file, getPythonName(file), undefined, seen?.get(file.id))
      )
    )),
    ...pdfs
      .filter((file) => getPythonName(file) || !isSent(file))
      .map((file) => describePdf(file, getPythonName(file), isSent(file))),
  ];
  // Follow-ups send a document again, and providers reuse their copy only up to where the request
  // changes. So it goes before the notes and the question, whose words differ on the next turn.
  const areFilesFirst = isCacheable && imageAttachments.some(isReadingFile);
  const text = [
    ...(areFilesFirst ? [] : fileTexts),
    otherFiles.length > 0 &&
      `[From earlier in the chat, there for Python to open: ${otherFiles.map(({ name }) => JSON.stringify(name)).join(', ')}]`,
    canRunCode && namesFiles && notes.length > 0 && `[Note from the app: ${notes.join(' ')}]`,
    picturesNote,
    content,
    // Only here is it known whether the request has Python after all.
    earlierDataFiles.length > 0 &&
      (canRunCode
        ? `[Attached earlier, still there for Python to open: ${earlierDataFiles.map(({ pythonName }) => pythonName).join(', ')}${notSentAgain.length ? `. ${notSentAgain.join(' and ')} are not sent again. If the user asks what one shows and the chat so far doesn't say, tell them to attach the file again` : ''}]`
        : describeFilesNotSent(earlierDataFiles.map(({ name }) => name))),
  ]
    .filter(Boolean)
    .join('\n\n');
  const attachments = imageAttachments.filter(isSent);
  const pictures = dataFiles.flatMap((file) =>
    (seen?.get(file.id)?.images ?? []).map((picture) => ({
      label: labelPicture(picture, getPythonName(file) ?? file.name),
      data: picture.data,
    }))
  );
  if (areFilesFirst) {
    // DeepSeek's SDK joins the parts as they are, so each ends with its own line breaks.
    const files = fileTexts.map((fileText) => `${fileText}\n\n`).join('');
    return {
      role,
      content: [
        ...toFileParts(files, attachments, pictures),
        // The mark sits on text, since that is the one kind every service documents it for.
        {
          type: 'text' as const,
          text: '[End of the attached files]\n\n',
          ...(canCache && cacheMark && { providerOptions: cacheMark }),
        },
        ...(text ? [{ type: 'text' as const, text }] : []),
      ],
    };
  }
  return {
    role,
    content:
      attachments.length || pictures.length ? toFileParts(text, attachments, pictures) : text,
    // Claude caches only what a request marks; OpenAI and Gemini do it by themselves.
    ...(isCacheable &&
      canCache &&
      provider === 'anthropic' && {
        providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' as const } } },
      }),
  };
};

/**
 * Puts text that is the same on every turn before the first of the user's messages, as a part of it:
 * some services refuse two of the user's in a row. `mark` has the service cache up to its end.
 */
const startWithText = (
  messages: readonly Awaited<ReturnType<typeof toModelMessage>>[],
  text: string,
  mark: ReturnType<typeof getFileCacheMark>
) => {
  const first = messages.findIndex(({ role }) => role === 'user');
  return messages.map((message, index) => {
    if (index !== first) return message;
    const { content } = message;
    return {
      ...message,
      content: [
        // DeepSeek's SDK joins the parts as they are.
        { type: 'text' as const, text: `${text}\n\n`, ...(mark && { providerOptions: mark }) },
        ...(typeof content === 'string'
          ? content
            ? [{ type: 'text' as const, text: content }]
            : []
          : content),
      ],
    };
  });
};

export const generateByokImage = async ({
  model,
  provider,
  apiKey,
  prompt,
  quality,
  style,
  size,
  referenceImages = [],
  sessionId,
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
  /** As in `streamByokText`. */
  sessionId?: string;
  signal?: AbortSignal;
}) => {
  requireContent(referenceImages);
  const providerName = providerForModel(model, provider);
  const providerClient = (await getClient(providerName, apiKey, sessionId)) as any;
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
    // GPT Image models take no style, and have other names for the quality.
    providerOptions:
      providerName !== 'openai'
        ? undefined
        : /dall-e/i.test(model)
          ? { openai: { style, quality } }
          : quality === 'hd'
            ? { openai: { quality: 'high' } }
            : undefined,
  });
  const providerMetadata = result.providerMetadata as
    { openai?: { images?: Array<{ revisedPrompt?: unknown }> } } | undefined;
  const revisedPrompt = providerMetadata?.openai?.images?.[0]?.revisedPrompt;

  return {
    b64_json: result.image.base64,
    mediaType: result.image.mediaType,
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
  submitSignal = signal,
  requestKey,
  sessionId,
  onJob,
}: {
  model: string;
  apiKey: string;
  prompt: string;
  modelConfig?: IBaseModelConfig;
  inputReferences?: ImageAttachment[];
  frameImages?: VideoFrameImage[];
  signal?: AbortSignal;
  /** Ends the request itself. `signal` only ends waiting for the video, once this differs. */
  submitSignal?: AbortSignal;
  /** Asked again with the same one, the provider returns the video it has already taken. */
  requestKey?: string;
  /** As in `streamByokText`. */
  sessionId?: string;
  onJob?: (job: VideoJob, downloading: boolean) => void;
}) => {
  requireContent([...inputReferences, ...frameImages]);
  const job = await submitVideoJob(
    {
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
    },
    apiKey,
    submitSignal,
    requestKey,
    sessionId
  );
  // Reported even once stopped: the provider has it, so it can be fetched later for free.
  onJob?.(job, false);
  return finishVideoJob(job, apiKey, signal, onJob);
};
