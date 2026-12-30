import {
  reasoningLevels,
  usesProjectInstructions,
  type modelProviderType,
  type profilesType,
  type ReasoningLevel,
} from 'utils';

// Provider model lists rarely state what a model can do, so some capabilities are read from its
// id. These patterns name each family's first matching generation and every later one, so new
// releases (gpt-6.2-sol, gemini-4-argon, deepseek-v4.1-flash) match without an update.
const gpt5OrLater = /^gpt-(?:[5-9]|[1-9]\d)/i;

export const hasReasoningModelId = (provider: modelProviderType, modelId: string) => {
  if (provider === 'openai') {
    return (gpt5OrLater.test(modelId) || /^o\d/i.test(modelId)) && !/chat/i.test(modelId);
  }
  if (provider === 'google') return /gemini-(?:2\.5|[3-9]|[1-9]\d)/i.test(modelId);
  // Claude 3.7 and every model named after it (claude-sonnet-4-5, claude-opus-5-5, ...).
  if (provider === 'anthropic') {
    return /claude-(?:3-7|[4-9]|opus|sonnet|haiku|fable)/i.test(modelId);
  }
  if (provider === 'deepseek') {
    return /reasoner|reasoning|deepseek-v(?:[4-9]|[1-9]\d)/i.test(modelId);
  }
  if (provider === 'mistral') return mistralThinkingLevels(modelId).length > 0;
  return /reasoner|reasoning/i.test(modelId);
};

/*
 * The rules below mirror the model tables in the installed @ai-sdk provider packages, which map
 * the SDK's reasoning setting and drop sampling settings per model. A control the UI shows must
 * change the request, so these decide what is shown, what is greyed out with a reason, and what
 * the own-key path leaves out. Check them against the packages when upgrading the AI SDK.
 */

const allLevels: ReasoningLevel[] = ['none', 'low', 'medium', 'high'];
const thinkingOnlyLevels: ReasoningLevel[] = ['low', 'medium', 'high'];

const gptVersion = (modelId: string) => {
  const match = /^gpt-(\d+)(?:\.(\d+))?(?:-(.+))?$/i.exec(modelId);
  if (!match) return undefined;
  return { major: Number(match[1]), minor: Number(match[2] ?? 0), variant: match[3] };
};

/** GPT-5.6 to 5.9 cannot reason alongside function tools on Chat Completions. */
const isGptWithoutToolReasoning = (modelId: string) => {
  const version = gptVersion(modelId);
  return version?.major === 5 && version.minor >= 6;
};

/** Models that can be told to cache a request up to a point in it. Earlier ones only do it alone. */
export const hasCacheBreakpoints = (modelId: string) => {
  const version = gptVersion(modelId);
  return Boolean(version && (version.major > 5 || (version.major === 5 && version.minor >= 6)));
};

// Claude models that take temperature and top P only with thinking off, and those of them that
// cannot switch thinking off at all.
const claudeSamplingWithoutThinking = /claude-(?:sonnet-5|opus-5|haiku-5|fable-5|opus-4-[78])/i;
const claudeAlwaysThinks = /claude-(?:sonnet-5-5|opus-5-5|fable-5)/i;

// Mistral takes a thinking level only on these models: Large 4 has three levels, the rest switch
// thinking on or off.
const mistralLevelModels = /^mistral-large-4(?:-0)?$/i;
const mistralSwitchModels =
  /^(?:magistral-(?:medium|small)-latest|mistral-medium(?:-2604|-3|-3-5|-3\.5|-latest)?|mistral-small-(?:2603|latest)|labs-leanstral-1-5(?:-1)?|mistral-vibe-cli-(?:fast|latest|with-tools))$/i;
const mistralThinkingLevels = (modelId: string): ReasoningLevel[] =>
  mistralLevelModels.test(modelId)
    ? thinkingOnlyLevels
    : mistralSwitchModels.test(modelId)
      ? ['none', 'high']
      : [];

/**
 * The thinking levels a model tells apart, in order; empty when it has no thinking setting. A
 * level the provider would quietly turn into another one is left out, so Off appears only where
 * thinking really switches off.
 */
export const getThinkingLevels = (
  provider: modelProviderType,
  modelId: string,
  supportsReasoning: boolean | undefined
): ReasoningLevel[] => {
  if (!supportsReasoning) return [];
  const id = modelId.toLowerCase();
  switch (provider) {
    case 'openai': {
      // o-series, GPT-5.0 (its lowest is "minimal") and GPT-6 on cannot switch reasoning off.
      const version = gptVersion(id);
      if (/^o\d/.test(id) || !version) return thinkingOnlyLevels;
      return version.major >= 6 || (version.major === 5 && version.minor === 0)
        ? thinkingOnlyLevels
        : allLevels;
    }
    case 'anthropic':
      return claudeAlwaysThinks.test(id) ? thinkingOnlyLevels : allLevels;
    case 'google':
      // Gemini 3 on thinks by level with no "off"; 2.5 Pro has a minimum budget.
      return /gemini-2\.5-(?!pro)/.test(id) ? allLevels : thinkingOnlyLevels;
    case 'deepseek':
      // DeepSeek has two effort levels, so Medium would send the same as one of them.
      return ['none', 'low', 'high'];
    case 'mistral':
      return mistralThinkingLevels(id);
    case 'ollama':
      // gpt-oss always reasons, at a level; other thinking models switch it on or off.
      return /gpt-oss/.test(id) ? thinkingOnlyLevels : ['none', 'high'];
    default:
      return allLevels;
  }
};

/**
 * Why a model cannot take a thinking setting in chat, when it has thinking but cannot use it
 * here. GPT-5.6 to 5.9 drop reasoning whenever the request carries a function tool, and an
 * OpenAI key always brings the generate_image tool.
 */
export const getThinkingUnavailable = (provider: modelProviderType, modelId: string) =>
  provider === 'openai' && isGptWithoutToolReasoning(modelId)
    ? 'In chat this model answers without thinking, so it can also make images.'
    : undefined;

/**
 * The level a request to this model carries for the one chosen in the chat, which stays saved as
 * it is when the model changes: that level, or the closest one the model has. Only Off may turn
 * thinking off, and of two equally close levels the lower one costs less. Unset is Auto, or a
 * model that takes no level.
 */
export const getSentThinking = (
  provider: modelProviderType,
  modelId: string,
  /** Undefined for a model that isn't listed, which is then known by its id. */
  supportsReasoning: boolean | undefined,
  chosen: ReasoningLevel | undefined
): ReasoningLevel | undefined => {
  if (!chosen || getThinkingUnavailable(provider, modelId)) return undefined;
  // OpenRouter ids don't tell, and it ignores a level its model doesn't take.
  const thinks =
    supportsReasoning ?? (provider === 'openrouter' || hasReasoningModelId(provider, modelId));
  const levels = getThinkingLevels(provider, modelId, thinks);
  if (!levels.length) return undefined;
  if (levels.includes(chosen)) return chosen;
  const distance = (level: ReasoningLevel) =>
    Math.abs(reasoningLevels.indexOf(level) - reasoningLevels.indexOf(chosen));
  return levels
    .filter((level) => level !== 'none')
    .reduce((best, level) => (distance(level) < distance(best) ? level : best));
};

/** What the provider's model list says about a model, where it says anything. */
export interface ListedModelLimits {
  /** OpenRouter's supported_parameters: what the model actually accepts. */
  supportedParameters?: readonly string[];
}

type SamplingIgnored =
  | 'thinking-off-only'
  | 'model-sets'
  | 'always-thinks'
  | 'claude-thinking-off-only'
  | 'claude-thinking-off-only-top-p'
  | 'claude-thinks'
  | 'claude-thinks-top-p'
  | 'claude-top-p'
  | 'deepseek-thinks'
  | 'no-temperature'
  | 'no-top-p';

const claudeOffOnly = 'This model uses temperature only with Thinking set to Off.';
const claudeThinks = 'Claude sets its own temperature and top P while it thinks.';

export const ignoredSamplingText: Record<SamplingIgnored, string> = {
  'thinking-off-only': 'This model uses temperature and top P only with Thinking set to Off.',
  'model-sets': 'This model sets its own temperature and top P.',
  'always-thinks': 'This model always thinks, so it sets its own temperature and top P.',
  'claude-thinking-off-only': claudeOffOnly,
  'claude-thinking-off-only-top-p': claudeOffOnly,
  'claude-thinks': claudeThinks,
  'claude-thinks-top-p': claudeThinks,
  'claude-top-p': 'Claude uses temperature, so top P has no effect.',
  'deepseek-thinks': 'DeepSeek ignores temperature and top P while it thinks. Set Thinking to Off.',
  'no-temperature': 'This model does not take a temperature.',
  'no-top-p': 'This model does not take top P.',
};

// Claude never gets top P, whatever it thinks, so its row doesn't suggest that Off would help.
const claudeTopPShort = 'Not used with Temperature.';

/** The same beside each control, in the chat's own panel. */
export const ignoredSamplingShort: Record<SamplingIgnored, string> = {
  'thinking-off-only': 'Only with Thinking off.',
  'model-sets': 'Set by the model.',
  'always-thinks': 'Set by the model.',
  'claude-thinking-off-only': 'Only with Thinking off.',
  'claude-thinking-off-only-top-p': claudeTopPShort,
  'claude-thinks': 'Set by the model while it thinks.',
  'claude-thinks-top-p': claudeTopPShort,
  'claude-top-p': claudeTopPShort,
  'deepseek-thinks': 'Only with Thinking off.',
  'no-temperature': 'Not on this model.',
  'no-top-p': 'Not on this model.',
};

/**
 * Sampling settings this model ignores, each with the reason to show by its control. The
 * own-key path leaves them out of the request, since some providers reject them.
 */
export const getIgnoredSampling = (
  provider: modelProviderType,
  modelId: string,
  reasoning?: ReasoningLevel,
  listed?: ListedModelLimits
): { temperature?: SamplingIgnored; topP?: SamplingIgnored } => {
  const id = modelId.toLowerCase();
  const thinkingOff = reasoning === 'none';

  if (provider === 'openai' && hasReasoningModelId('openai', id)) {
    const version = gptVersion(id);
    // GPT-5.1 to 5.x take sampling only with reasoning off; GPT-5.6 on are off in chat already.
    const samplingWhenOff =
      version !== undefined && version.major === 5 && version.minor >= 1 && !/^o\d/.test(id);
    if (samplingWhenOff && (thinkingOff || isGptWithoutToolReasoning(id))) return {};
    const reason = samplingWhenOff ? 'thinking-off-only' : 'model-sets';
    return { temperature: reason, topP: reason };
  }

  if (provider === 'anthropic') {
    if (claudeAlwaysThinks.test(id)) {
      return { temperature: 'always-thinks', topP: 'always-thinks' };
    }
    if (claudeSamplingWithoutThinking.test(id) && !thinkingOff) {
      return {
        temperature: 'claude-thinking-off-only',
        topP: 'claude-thinking-off-only-top-p',
      };
    }
    if (reasoning && !thinkingOff) {
      return { temperature: 'claude-thinks', topP: 'claude-thinks-top-p' };
    }
    return { topP: 'claude-top-p' };
  }

  if (provider === 'deepseek' && hasReasoningModelId('deepseek', id) && !thinkingOff) {
    return { temperature: 'deepseek-thinks', topP: 'deepseek-thinks' };
  }

  const accepted = listed?.supportedParameters;
  if (accepted) {
    return {
      ...(!accepted.includes('temperature') && { temperature: 'no-temperature' }),
      ...(!accepted.includes('top_p') && { topP: 'no-top-p' }),
    };
  }
  return {};
};

/**
 * The most tokens a reply can have, when known: from the provider's model list, or for older
 * models whose limit sits below the reply-limit options. Unknown means the provider decides.
 */
export const getMaxOutputTokens = (
  provider: modelProviderType,
  modelId: string,
  listed?: number
): number | undefined => {
  if (listed) return listed;
  const id = modelId.toLowerCase();
  if (provider === 'anthropic') {
    if (/claude-3-5/.test(id)) return 8192;
    if (/claude-3-(?:haiku|opus|sonnet)/.test(id)) return 4096;
  }
  if (provider === 'openai') {
    if (/^gpt-4o/.test(id)) return 16_384;
    if (/^gpt-4-turbo|^gpt-3\.5/.test(id)) return 4096;
    if (/^gpt-4(?:-\d{4})?$/.test(id)) return 8192;
  }
  if (provider === 'deepseek' && id === 'deepseek-chat') return 8192;
  return undefined;
};

/** A Claude model's version, from ids like claude-sonnet-4-6 or claude-3-7-sonnet-latest. */
const claudeVersion = (modelId: string) => {
  const named = /claude-(?:opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2}))?(?=-|$)/i.exec(
    modelId
  );
  const legacy = /claude-(\d+)(?:-(\d{1,2}))?-(?:opus|sonnet|haiku)/i.exec(modelId);
  const match = named ?? legacy;
  return match ? { major: Number(match[1]), minor: Number(match[2] ?? 0) } : undefined;
};

/** Gemini 2 and later take Google's built-in tools; Gemini 3 also mixes them with our own. */
const geminiVersion = (modelId: string) => {
  const match = /gemini-(\d+)/i.exec(modelId);
  return match ? Number(match[1]) : undefined;
};

export interface WebAccess {
  /** The provider can search the web for a reply. */
  search: boolean;
  /** The provider can read a web page the user linked. */
  links: boolean;
  /**
   * The provider drops our own tools while its web tools are on (Gemini before 3), so the chat
   * cannot make pictures or run Python in a reply that uses the web.
   */
  replacesImageTool?: boolean;
  /** Search can open a page the user linked, so links are read only with search on (OpenAI). */
  searchOpensLinks?: boolean;
  /** Search results come back without page links, so replies may not list sources (DeepSeek). */
  mayLackSources?: boolean;
  /** The provider searches only through its Responses API, used just for replies that search. */
  searchUsesResponsesApi?: boolean;
  /** The model searches for every reply by itself, so search can't be turned on or off here. */
  alwaysSearches?: boolean;
  /** The model may search without being given a search tool, and nothing here can stop it. */
  maySearchUnasked?: boolean;
}

const noWebAccess: WebAccess = { search: false, links: false };

/**
 * OpenAI's web search tool takes GPT-4o, GPT-4.1 (not nano), o3, o4-mini and GPT-5 onward, but not
 * the audio, realtime, search-preview, image or chat-latest variants.
 */
const supportsOpenAiWebSearch = (modelId: string) => {
  const id = modelId.toLowerCase();
  if (/audio|realtime|transcribe|tts|image|search|chat-latest|^chatgpt|^gpt-4\.1-nano/.test(id)) {
    return false;
  }
  return gpt5OrLater.test(id) || /^gpt-4o|^gpt-4\.1/.test(id) || /^o3(?!-mini)|^o4/.test(id);
};

/** DeepSeek's Responses API takes the web search tool on its Pro models and ignores it on Flash. */
const supportsDeepSeekWebSearch = (modelId: string) =>
  /^deepseek-v\d+(?:\.\d+)?-pro$/i.test(modelId);

/**
 * Made to search, or with a search of their own whose default Sakana doesn't make clear. OpenRouter's
 * routers pick the model themselves, and Fusion gives each of its models the web.
 */
const maySearchUnasked = (provider: modelProviderType, modelId: string) =>
  (provider === 'openai' || provider === 'openrouter') &&
  /deep-research|search-preview|search-api|:online\b|^(?:sakana|openrouter)\//i.test(modelId);

/**
 * What a model can do on the web with the user's own key, through the provider's own tools: the
 * provider searches or reads the page and bills the key. Free models have none, since they run
 * on the server's key. Mistral offers web search only through its agents API.
 */
export const getWebAccess = (
  provider: modelProviderType,
  modelId: string,
  supportsTools?: boolean
): WebAccess => ({
  ...getProviderWebAccess(provider, modelId, supportsTools),
  ...(maySearchUnasked(provider, modelId) && { maySearchUnasked: true }),
});

const getProviderWebAccess = (
  provider: modelProviderType,
  modelId: string,
  supportsTools?: boolean
): WebAccess => {
  if (provider === 'google') {
    const version = geminiVersion(modelId);
    if (version === undefined || version < 2) return noWebAccess;
    return { search: true, links: true, ...(version < 3 && { replacesImageTool: true }) };
  }
  if (provider === 'anthropic') {
    const version = claudeVersion(modelId);
    // Web search and page reading start with Claude 3.5.
    const supported = version && (version.major > 3 || (version.major === 3 && version.minor >= 5));
    return supported ? { search: true, links: true } : noWebAccess;
  }
  // Perplexity's Sonar models search unless a request forbids it, and take no tools.
  if (provider === 'openrouter' && /^perplexity\/sonar/i.test(modelId)) {
    return { search: false, links: false, alwaysSearches: true };
  }
  // OpenRouter's web search is a tool the model calls, so the model must take tools.
  if (provider === 'openrouter') return { search: supportsTools !== false, links: false };
  // OpenAI has no page-reading tool, and each search is billed, so a link waits for search on.
  if (provider === 'openai' && supportsOpenAiWebSearch(modelId)) {
    return { search: true, links: false, searchOpensLinks: true, searchUsesResponsesApi: true };
  }
  if (provider === 'deepseek' && supportsDeepSeekWebSearch(modelId)) {
    return { search: true, links: false, mayLackSources: true, searchUsesResponsesApi: true };
  }
  return noWebAccess;
};

/**
 * Who searches the web for a chat. The provider's own search is the default; Firecrawl searches
 * for models without one, or when the chat picks it. Nothing falls back from one to the other,
 * since that would change who sees the query and who bills for it.
 */
export const getWebSearchService = (
  webAccess: WebAccess,
  searchWith: 'firecrawl' | undefined,
  supportsTools?: boolean
): 'built-in' | 'firecrawl' | undefined => {
  if (webAccess.search && searchWith !== 'firecrawl') return 'built-in';
  return supportsTools === false ? undefined : 'firecrawl';
};

interface WebSearchSettings {
  webSearch?: boolean;
  searchWith?: 'firecrawl';
  searchAllowedIn?: string;
}

/** Whether the chat sends its project's files (`projectWithFiles` is from `getProjectWithFiles`). */
export const sendsProjectFiles = (profile: profilesType, projectWithFiles: string | undefined) =>
  projectWithFiles !== undefined && usesProjectInstructions(profile);

/** Whether the person allowed it beside each of these files. One added since is news to them. */
const isAllowedBeside = (allowedIn: string | undefined, projectWithFiles: string) => {
  const [allowedProject, ...allowedFiles] = allowedIn?.split(' ') ?? [];
  const [project, ...files] = projectWithFiles.split(' ');
  return allowedProject === project && files.every((file) => allowedFiles.includes(file));
};

/**
 * Whether the web waits to be turned on, as the chat sends its project's files: text hidden in one
 * could have the model put private details in a search or an address. An on from before, or from
 * another chat, doesn't count.
 */
export const isWebHeldBack = (
  { webSearch, searchAllowedIn }: WebSearchSettings,
  profile: profilesType,
  projectWithFiles: string | undefined
) =>
  projectWithFiles !== undefined &&
  sendsProjectFiles(profile, projectWithFiles) &&
  (webSearch === false || !isAllowedBeside(searchAllowedIn, projectWithFiles));

/**
 * What of the model's web tools the chat may use. While the web is held back no link is opened
 * either: with one in the prompt, Claude also opens addresses that are in the project's files, or
 * that Python printed.
 */
export const getAllowedWebAccess = (
  modelConfig: WebSearchSettings,
  webAccess: WebAccess,
  profile: profilesType,
  projectWithFiles: string | undefined
): WebAccess =>
  isWebHeldBack(modelConfig, profile, projectWithFiles)
    ? { ...webAccess, links: false }
    : webAccess;

type WebSearchService = ReturnType<typeof getWebSearchService>;

const canOpenLinks = (webAccess: WebAccess, service: WebSearchService) =>
  Boolean(webAccess.links || webAccess.searchOpensLinks || service === 'firecrawl');

/** Why it waits, for the person about to turn it on. */
export const describeWebHeldBack = (webAccess: WebAccess, service: WebSearchService) => {
  const [off, address] = canOpenLinks(webAccess, service)
    ? [" and links aren't opened", ' or link']
    : ['', ''];
  return `This project has files, so web search is off${off}. Hidden text in a file could trick the model into putting private details in a search${address}. Turn it on only if you trust the files.`;
};

/** The same risk while search is on beside a project's files. */
export const describeWebBesideFiles = (webAccess: WebAccess, service: WebSearchService) => {
  const [on, address] = canOpenLinks(webAccess, service)
    ? [', so links are opened too', ' or link']
    : ['', ''];
  return `This project has files, and web search is on${on}. Hidden text in a file could trick the model into putting private details in a search${address}. Keep it on only if you trust the files.`;
};

/**
 * Whether a chat searches the web. Unless the chat says otherwise, it does with a model that has
 * its own search, or once Firecrawl was picked for it: Firecrawl never starts by itself, since it
 * is another company with its own bill. The translator only does when asked to: it would answer the
 * text it was given to revise. With project files it waits to be turned on (`isWebHeldBack`).
 */
export const isWebSearchOn = (
  modelConfig: WebSearchSettings,
  webAccess: WebAccess,
  profile: profilesType,
  projectWithFiles: string | undefined
) =>
  !isWebHeldBack(modelConfig, profile, projectWithFiles) &&
  (modelConfig.webSearch ??
    (profile !== 'grammar-corrector' &&
      (webAccess.search || modelConfig.searchWith === 'firecrawl')));

/** Whether a link in the prompt would be opened, had the chat's project no files. */
export const isLinkHeldBack = (
  modelConfig: WebSearchSettings,
  webAccess: WebAccess,
  service: WebSearchService,
  profile: profilesType,
  projectWithFiles: string | undefined
) =>
  isWebHeldBack(modelConfig, profile, projectWithFiles) &&
  (webAccess.links ||
    (canOpenLinks(webAccess, service) &&
      isWebSearchOn(modelConfig, webAccess, profile, undefined)));

/**
 * The settings that turn search on or off in a chat. Only the latest choice counts, and only where
 * the files are sent: an earlier yes to them doesn't outlive turning search off.
 */
export const toWebSearchChange = (
  webSearch: boolean,
  profile: profilesType,
  projectWithFiles: string | undefined
) => ({
  webSearch,
  searchAllowedIn:
    webSearch && sendsProjectFiles(profile, projectWithFiles) ? projectWithFiles : undefined,
});

/** Claude 4.6 and later take the newer web tools, which filter results before reading them. */
export const usesLatestClaudeWebTools = (modelId: string) => {
  const version = claudeVersion(modelId);
  return Boolean(version && (version.major > 4 || (version.major === 4 && version.minor >= 6)));
};

/** The highest temperature the provider accepts: Anthropic's API takes 0-1, the others 0-2. */
export const getTemperatureMax = (provider: modelProviderType | undefined) =>
  provider === 'anthropic' ? 1 : 2;

/** OpenAI's model list says nothing about image input; its vision models are known by name. */
export const hasOpenAIVisionModelId = (modelId: string) =>
  /gpt-4o|gpt-4\.1|^o[134]/i.test(modelId) || gpt5OrLater.test(modelId);

export type SearchUnavailable =
  'free-model' | 'always-searches' | 'no-search' | 'firecrawl-key' | 'firecrawl-only';

/** The part of Settings that would make a tool available. */
export type ToolFix = 'byok' | 'tools';

export const searchUnavailableText: Record<SearchUnavailable, string> = {
  'free-model': "Free models answer from what they already know and can't open links.",
  'always-searches': 'This model always searches the web. The provider may charge for each search.',
  'no-search': "This model can't search the web.",
  'firecrawl-key': 'Firecrawl needs your key to search.',
  'firecrawl-only': 'This model has no web search of its own. Firecrawl can search for it.',
};

/** The same in one short line, for the chat's own panel, which has the full text behind an icon. */
export const searchUnavailableShort: Record<SearchUnavailable, string> = {
  'free-model': "Free models can't search or open links.",
  'always-searches': 'Always on. The provider may charge per search.',
  'no-search': searchUnavailableText['no-search'],
  'firecrawl-key': searchUnavailableText['firecrawl-key'],
  'firecrawl-only': 'This model needs Firecrawl to search.',
};

/** Why web search can't be switched in a chat, or undefined when it can. */
export const getSearchUnavailable = ({
  hasOwnKey,
  webAccess,
  service,
  hasFirecrawlKey,
}: {
  hasOwnKey: boolean;
  webAccess: WebAccess;
  service: WebSearchService;
  hasFirecrawlKey: boolean;
}): SearchUnavailable | undefined => {
  if (!hasOwnKey) return 'free-model';
  if (webAccess.alwaysSearches) return 'always-searches';
  if (!service) return 'no-search';
  if (service === 'built-in' || hasFirecrawlKey) return undefined;
  return webAccess.search ? 'firecrawl-key' : 'firecrawl-only';
};

/** The settings that let a chat's replies run Python, or stop them. On is the default. */
export const toPythonChange = (isOn: boolean): { pythonTool: false | undefined } => ({
  pythonTool: isOn ? undefined : false,
});

export type PythonUnavailable = 'free-model' | 'no-tools' | 'profile' | 'web-search';

export const pythonUnavailableText: Record<PythonUnavailable, string> = {
  'free-model':
    "Free models can't run code themselves. Press Run on the Python they write, or use your own key.",
  'no-tools': "This model can't run code.",
  profile: "This profile only returns revised text, so it doesn't run code.",
  'web-search': "This model can't run code while web search is on.",
};

export const pythonShort = 'Works out numbers, reads files, makes charts.';

export const pythonUnavailableShort: Record<PythonUnavailable, string> = {
  'free-model': "Free models can't. Press Run on their code.",
  'no-tools': pythonUnavailableText['no-tools'],
  profile: 'This assistant only returns revised text.',
  'web-search': `${pythonShort} Not with the model's own search on.`,
};

/**
 * Whether a chat's replies can run Python, by its settings. Free models have none: they run on the
 * server, and code runs through the own-key path in the browser. The translator returns only the
 * revised text, and Gemini before 3 drops the app's own tools while its web search is on.
 */
export const getPythonUnavailable = ({
  hasOwnKey,
  webAccess,
  supportsTools,
  profile,
  webSearch,
  searchWith,
}: {
  hasOwnKey: boolean;
  webAccess: WebAccess;
  supportsTools?: boolean;
  profile: string;
  webSearch?: boolean;
  searchWith?: 'firecrawl';
}): PythonUnavailable | undefined => {
  if (!hasOwnKey) return 'free-model';
  if (supportsTools === false) return 'no-tools';
  if (profile === 'grammar-corrector') return 'profile';
  return webSearch && searchWith !== 'firecrawl' && webAccess.replacesImageTool
    ? 'web-search'
    : undefined;
};

/** Image models that also take pictures, on providers whose model lists don't say so. */
export const takesPictures = (provider: string, modelId: string) =>
  (provider === 'openai' && /gpt-image|chatgpt-image/i.test(modelId)) ||
  (provider === 'google' && /^gemini-/i.test(modelId));

/** The settings that let a chat's replies find pictures, or stop them. On is the default. */
export const toImageSearchChange = (isOn: boolean): { imageSearch: false | undefined } => ({
  imageSearch: isOn ? undefined : false,
});

export type ImageSearchUnavailable = PythonUnavailable | 'firecrawl-key' | 'project-files';

export const imageSearchUnavailableText: Record<ImageSearchUnavailable, string> = {
  'free-model': "Free models can't find pictures. Use your own key.",
  'no-tools': "This model can't find pictures.",
  profile: "This profile only returns revised text, so it doesn't find pictures.",
  'web-search': "This model can't find pictures while its own web search is on.",
  'firecrawl-key':
    'Shows pictures from the web in replies when you ask for them. Needs your Firecrawl key.',
  'project-files': 'This project has files, so finding pictures waits until web search is on.',
};

export const imageSearchUnavailableShort: Record<ImageSearchUnavailable, string> = {
  'free-model': "Free models can't find pictures.",
  'no-tools': imageSearchUnavailableText['no-tools'],
  profile: 'This assistant only returns revised text.',
  'web-search':
    "When you ask, but not while this model's own search is on. Uses Firecrawl credits.",
  'firecrawl-key': 'Needs your Firecrawl key.',
  'project-files': 'This project has files: waits for web search.',
};

/**
 * Whether a chat's replies can show pictures from the web. They come from Firecrawl whoever does
 * the web search, as no provider's own search gives any, and only when the person asks for some.
 * A project's files hold it back as they do search: the model writes the query.
 */
export const getImageSearchUnavailable = ({
  hasFirecrawlKey,
  isHeldBack,
  ...options
}: Parameters<typeof getPythonUnavailable>[0] & {
  hasFirecrawlKey: boolean;
  isHeldBack: boolean;
}): ImageSearchUnavailable | undefined => {
  const unavailable = getPythonUnavailable(options);
  if (unavailable) return unavailable;
  if (!hasFirecrawlKey) return 'firecrawl-key';
  return isHeldBack ? 'project-files' : undefined;
};

export type ProjectSearchUnavailable = PythonUnavailable | 'always-searches';

/**
 * Whether a chat's model can search its project. It takes the same as Python, but never a model that
 * searches the web by itself, or may, as that has to stop once it has read a passage.
 */
export const getProjectSearchUnavailable = (
  options: Parameters<typeof getPythonUnavailable>[0]
): ProjectSearchUnavailable | undefined =>
  options.webAccess.alwaysSearches || options.webAccess.maySearchUnasked
    ? 'always-searches'
    : getPythonUnavailable(options);
