export interface ChatResponseMetadata {
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    reasoningTokens?: number;
    cachedInputTokens?: number;
  };
  /** The input of the reply's first step. `usage` adds up every step. */
  firstInputTokens?: number;
  finishReason?: string;
  /** Exact request cost in USD when the provider reports it (OpenRouter usage accounting). */
  costUsd?: number;
  /** A picture made during the reply came back without usage, so `usage` leaves it out. */
  imageUsageUnreported?: boolean;
  /** An image model made a picture during the reply. Its price isn't known, nor in `costUsd`. */
  hasUnpricedPicture?: boolean;
  responseId?: string;
  modelId?: string;
  timestamp?: string;
}

/** `ask-picture` is the chat model asking for one, and `picture` the image model making it. */
export const requestActions = [
  'python',
  'search',
  'images',
  'read',
  'search-project',
  'read-passage',
  'ask-picture',
  'picture',
  'answer',
] as const;
export type RequestAction = (typeof requestActions)[number];

/** One of the requests a reply made to its provider. */
export interface ReplyRequest {
  /** What the model did in it, in order. */
  actions: RequestAction[];
  model?: string;
  /** The provider's own id for it, to find it in their logs. */
  id?: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  /** Part of the output, when the provider tells them apart. */
  reasoningTokens?: number;
}

/** What the time of a reply goes to. Writing includes what the model writes for a tool. */
export type ReplyPhase = 'waiting' | 'thinking' | 'tools' | 'writing';

/**
 * Reads the cost OpenRouter attaches to `finish-step` provider metadata; other providers report none.
 * On a provider key saved at OpenRouter, `cost` is only OpenRouter's fee, often 0, and the provider
 * bills the rest. Above 0 the two can't be told apart from an ordinary request, so `cost` stands.
 */
export const getReportedCostUsd = (providerMetadata: unknown): number | undefined => {
  const usage = (
    providerMetadata as
      | {
          openrouter?: {
            usage?: { cost?: unknown; costDetails?: { upstreamInferenceCost?: unknown } };
          };
        }
      | undefined
  )?.openrouter?.usage;
  const cost = usage?.cost;
  const providerCost = usage?.costDetails?.upstreamInferenceCost;
  if (cost === 0 && typeof providerCost === 'number' && providerCost > 0) return providerCost;
  return typeof cost === 'number' && Number.isFinite(cost) ? cost : undefined;
};

export interface GeneratedFileAttachment {
  base64: string;
  mediaType: string;
  name?: string;
  description?: string;
  madeFrom?: string[];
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

/** A passage of the chat's project that the reply drew on. Never a web address, or a link to one. */
export interface ProjectSource {
  /** What the reply cited it by, such as "S1". It means nothing outside that reply. */
  mark: string;
  /** The name of the file or chat, as anyone may have written it. */
  title: string;
  /** Of a message. An export has none of the ids. */
  chatId?: string;
  messageId?: string;
  date?: number;
  /** Of a file: its `fileId`, under a name that doesn't count as a use of the file. */
  fileKey?: string;
  page?: number;
  /** A few words of it, to find it by. */
  quote?: { before: string; match: string; after: string };
}

/** Where the reply cites a project source, as a position in its text. */
export interface ProjectCitation {
  mark: string;
  at: number;
}

export const projectSearchProblems = ['failed', 'partial'] as const;
export type ProjectSearchProblem = (typeof projectSearchProblems)[number];

/** What a reply is doing in its chat's project. */
export type ProjectActivity = { kind: 'search'; query: string } | { kind: 'read' };

/** What a reply looked up in its chat's project. */
export interface ReplyProjectSearch {
  /** What it searched for, in the model's words. */
  queries: string[];
  sources?: ProjectSource[];
  citations?: ProjectCitation[];
  /** A search didn't work, or couldn't read everything. */
  problem?: ProjectSearchProblem;
}

/**
 * What the provider is doing on the web for the reply, while it does it. `thinking` is a silence
 * of one that only tells of a search once it is over, so it may be searching.
 */
export type WebActivity = 'search' | 'images' | 'read' | 'thinking';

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
  'refused',
] as const;
export type WebProblem = (typeof webProblems)[number];

export const pythonChartKinds = [
  'bar',
  'barh',
  'stacked',
  'stacked100',
  'line',
  'area',
  'scatter',
  'histogram',
  'box',
  'heatmap',
  'combo',
  'waterfall',
  'treemap',
  'sankey',
  'pie',
] as const;

export interface PythonChart {
  kind: (typeof pythonChartKinds)[number];
  title: string;
  x: string;
  series: string[];
  /**
   * A label, a number for each series, the low and high of a `band`, a dot's `size` and a `text`.
   * A `waterfall` has the change of each row, or the sum so far of those that are `totals`, and a
   * `sankey` goes from its label to its text. Two kinds differ:
   * - `histogram`: where a bin starts and ends, then its count for each series.
   * - `box`: a label, then the count, minimum, lower whisker, first quartile, median, third
   *   quartile, upper whisker and maximum.
   */
  rows: (number | string | null)[][];
  xTitle?: string;
  yTitle?: string;
  /** The unit of the measured numbers, such as "$" or "kg". */
  unit?: string;
  targets?: { label: string; value: number }[];
  /** The columns that hold the range around one of the series, by its place. */
  band?: { of: number; low: string; high: string };
  /** For `box`: the place of a row, and a value beyond its whiskers. */
  outliers?: [row: number, value: number][];
  /** For `combo`: the first series drawn as a line, and the unit of a second scale for the lines. */
  lines?: { from: number; unit?: string };
  /** For `waterfall`: the places of the rows that are totals. */
  totals?: number[];
  /** For `scatter`: the column that dots show as their area. */
  size?: string;
  /** The column of a dot's name, a tile's group or where a flow goes. */
  text?: string;
}

export interface PythonRun {
  id: string;
  code: string;
  /** What the code is for, in the model's words, written before it ran. */
  title?: string;
  /** How long the reply's text and thinking were when it began, which is all that keeps their order. */
  startedAt?: { content: number; reasoning: number };
  /**
   * `stopped`: the reply was stopped, or its page closed, before the code finished.
   * `unavailable`: Python, or a library the code imports, could not load. `error` says why.
   */
  status: 'running' | 'done' | 'failed' | 'stopped' | 'unavailable';
  output?: string;
  /** What is wrong with a file it made, for the person to read. */
  note?: string;
  error?: string;
  charts?: PythonChart[];
  /** Names of the files it made. */
  files?: string[];
}

export type PythonProgress =
  | { phase: 'writing' | 'waiting' | 'running' }
  /** The reply used the runs it may make, and waits for the person to allow more. */
  | { phase: 'asking'; runs: number; more: number }
  /** The library names what is starting or downloading when it isn't Python itself. */
  | { phase: 'starting'; library?: string }
  | { phase: 'downloading'; loaded: number; total: number; library?: string };

export type ChatStreamPart =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'reasoning-end' }
  /** Around tools, where text and thinking don't tell what the reply's time goes to. */
  | { type: 'phase'; phase: ReplyPhase }
  | { type: 'file'; file: GeneratedFileAttachment; fromPython?: true }
  /** How many pictures the reply is still generating, sent whenever that number changes. */
  | {
      type: 'image-progress';
      pending: number;
      /** Of each that changes pictures of the chat: their ids. */
      edited?: string[][];
    }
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
  | {
      type: 'search-query';
      query: string;
      /** Set when Firecrawl ran it in a reply whose web search, if any, is its provider's. */
      service?: 'firecrawl';
    }
  /** Where the reply cites a source, sent after the source and after the cited text. */
  | { type: 'citation'; citation: ChatCitation }
  /** A linked page the provider could not open, so the reply is not based on it. */
  | { type: 'unread-link'; url: string }
  /** The web search service failed, so the reply may lack web results. */
  | { type: 'web-problem'; problem: WebProblem }
  /** Credits one search or page read used, as the search service reports them. */
  | { type: 'web-credits'; credits: number }
  /** Sent when the reply looks something up in the project, and with no activity once it is done. */
  | { type: 'project-search'; activity?: ProjectActivity }
  | { type: 'project-query'; query: string }
  /** Sent the first time the reply cites it, or at the end if it cites nothing it found. */
  | { type: 'project-source'; source: ProjectSource }
  | { type: 'project-citation'; citation: ProjectCitation }
  | { type: 'project-problem'; problem: ProjectSearchProblem }
  /**
   * The pictures inside attached documents: being drawn, drawn, or left out of the request, since
   * they couldn't be read here or the provider refused them. `wereRefused` only when it said so.
   */
  | { type: 'document-pictures'; state: 'drawing' | 'drawn' | 'left-out'; wereRefused?: boolean }
  /** Sent as each request ends, so a reply stopped later still has it. Own keys only. */
  | { type: 'request'; request: ReplyRequest; costUsd?: number }
  | { type: 'metadata'; metadata: ChatResponseMetadata }
  | { type: 'error'; error: string };
