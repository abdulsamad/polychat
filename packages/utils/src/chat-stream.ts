export interface ChatResponseMetadata {
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    reasoningTokens?: number;
    cachedInputTokens?: number;
  };
  finishReason?: string;
  /** Exact request cost in USD when the provider reports it (OpenRouter usage accounting). */
  costUsd?: number;
  /** A picture made during the reply came back without usage, so `usage` leaves it out. */
  imageUsageUnreported?: boolean;
  responseId?: string;
  modelId?: string;
  timestamp?: string;
}

/** Reads the cost OpenRouter attaches to `finish-step` provider metadata; other providers report none. */
export const getReportedCostUsd = (providerMetadata: unknown): number | undefined => {
  const cost = (providerMetadata as { openrouter?: { usage?: { cost?: unknown } } } | undefined)
    ?.openrouter?.usage?.cost;
  return typeof cost === 'number' && Number.isFinite(cost) ? cost : undefined;
};

export interface GeneratedFileAttachment {
  base64: string;
  mediaType: string;
  name?: string;
}

/** A web page the reply drew on, from a web search or a link the model read. */
export interface ChatSource {
  url: string;
  title?: string;
}

/** A picture an image search found. It stays on its own site, so it can stop loading later. */
export interface FoundImage {
  url: string;
  /** The page it is on. */
  pageUrl: string;
  title?: string;
  /** What was searched for, to group a reply's pictures. */
  query: string;
}

/**
 * A stretch of the reply that a web page backs up. `start` and `end` are positions in the reply
 * text (JavaScript string offsets, end exclusive), and `url` is one of the reply's sources.
 */
export interface ChatCitation {
  url: string;
  start: number;
  end: number;
}

/** What the provider is doing on the web for the reply, while it does it. */
export type WebActivity = 'search' | 'images' | 'read';

/**
 * Why a reply went without some or all of its web search, when that is down to the search
 * service, its key or the model rather than to one page.
 */
export const webProblems = [
  'no-credits',
  'key-rejected',
  'rate-limited',
  'unreachable',
  'locked',
  'no-key',
  'no-tools',
] as const;
export type WebProblem = (typeof webProblems)[number];

/** A chart Python drew: each row is its label on the x axis, then one value for each series. */
export interface PythonChart {
  kind: 'bar' | 'line' | 'area' | 'scatter';
  title: string;
  /** What the x axis shows. */
  x: string;
  series: string[];
  rows: (number | string | null)[][];
}

/** One piece of Python the reply ran in the person's browser, and what came of it. */
export interface PythonRun {
  id: string;
  code: string;
  /**
   * `stopped`: the reply was stopped, or its page closed, before the code finished.
   * `unavailable`: Python itself could not start, and `error` says why.
   */
  status: 'running' | 'done' | 'failed' | 'stopped' | 'unavailable';
  output?: string;
  error?: string;
  charts?: PythonChart[];
}

/** What Python is doing for the reply right now. The download is counted in bytes. */
export type PythonProgress =
  | { phase: 'writing' | 'starting' | 'running' }
  | { phase: 'downloading'; loaded: number; total: number };

export type ChatStreamPart =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'reasoning-end' }
  /** A file Python wrote takes the place of one the same reply wrote by that name. */
  | { type: 'file'; file: GeneratedFileAttachment; fromPython?: true }
  /** How many pictures the reply is still generating, sent whenever that number changes. */
  | { type: 'image-progress'; pending: number }
  /** What Python is doing, sent as it changes, and with no progress once it is done. */
  | { type: 'python-progress'; progress?: PythonProgress }
  /** A run of Python, sent when it starts and again, with the same id, when it ends. */
  | { type: 'python-run'; run: PythonRun }
  | { type: 'source'; source: ChatSource }
  /** Pictures from one image search. */
  | { type: 'found-images'; images: FoundImage[] }
  /**
   * Sent when a web search or page read starts, and with no activity when it ends. The detail is
   * the search query or the page address, when the provider says.
   */
  | { type: 'web-activity'; activity?: WebActivity; detail?: string }
  /** A web search the reply ran, sent once per query, so the reply can say what it searched. */
  | { type: 'search-query'; query: string }
  /** Where the reply cites a source, sent after the source and after the cited text. */
  | { type: 'citation'; citation: ChatCitation }
  /** A linked page the provider could not open, so the reply is not based on it. */
  | { type: 'unread-link'; url: string }
  /** The web search service failed, so the reply may lack web results. */
  | { type: 'web-problem'; problem: WebProblem }
  /** Credits one search or page read used, as the search service reports them. */
  | { type: 'web-credits'; credits: number }
  | { type: 'metadata'; metadata: ChatResponseMetadata }
  | { type: 'error'; error: string };
