import { useCallback, useEffect, useMemo, useState } from 'react';
import { useUser } from '@/hooks/useAccount';

import {
  OPENROUTER_APP_HEADERS,
  supportedModels,
  type ImageModelCapabilities,
  type VideoModelCapabilities,
  type SupportedModel,
  type modelProviderType,
} from 'utils';

import {
  getProviderKey,
  getVaultSnapshot,
  subscribeVault,
  type ByokProvider,
} from '@/utils/byok-vault';
import { getAnonymousWorkspaceAccount } from '@/utils/storage';
import { isMockKey } from '@/utils/mock-key';
import {
  hasOpenAIVisionModelId,
  hasReasoningModelId,
  takesPictures,
} from '@/utils/model-capabilities';

export type ModelOption = Omit<SupportedModel, 'name' | 'disabled'> & {
  name: string;
  disabled: boolean;
  isDiscovered?: boolean;
  /** A short line shown beside the name, such as a price. */
  note?: string;
  /** Why the model can't be picked here. Shown in place of what it can do. */
  disabledReason?: string;
  imageCapabilities?: ImageModelCapabilities;
  videoCapabilities?: VideoModelCapabilities;
  /** False only when the provider's model list says the model cannot call tools. */
  supportsTools?: boolean;
  /** OpenRouter's list of the request parameters the model accepts. */
  supportedParameters?: string[];
  /** The most tokens a reply can have, when the provider's model list says. */
  maxOutputTokens?: number;
};

const positiveNumber = (value: unknown) =>
  typeof value === 'number' && value > 0 ? value : undefined;

interface VideoModelResponse {
  data?: Array<Record<string, unknown>>;
}

interface ProviderModelResponse {
  data?: Array<Record<string, unknown>>;
  models?: Array<Record<string, unknown>>;
  nextPageToken?: string;
}

const hasImageOutput = (entry: Record<string, unknown>) => {
  const architecture = entry.architecture;
  if (architecture && typeof architecture === 'object') {
    const outputModalities = (architecture as { output_modalities?: unknown }).output_modalities;
    if (Array.isArray(outputModalities) && outputModalities.some((value) => value === 'image')) {
      return true;
    }
  }

  const supportedActions = entry.supportedActions;
  return (
    Array.isArray(supportedActions) &&
    supportedActions.some((value) => /image/i.test(String(value)))
  );
};

const hasImageInput = (entry: Record<string, unknown>) => {
  const architecture = entry.architecture;
  if (architecture && typeof architecture === 'object') {
    const inputModalities = (architecture as { input_modalities?: unknown }).input_modalities;
    if (Array.isArray(inputModalities) && inputModalities.some((value) => value === 'image')) {
      return true;
    }
  }

  const inputModalities = entry.input_modalities;
  return Array.isArray(inputModalities) && inputModalities.some((value) => value === 'image');
};

const hasInputModality = (entry: Record<string, unknown>, modality: string) => {
  const architecture = entry.architecture;
  const architectureModalities =
    architecture && typeof architecture === 'object'
      ? (architecture as { input_modalities?: unknown }).input_modalities
      : undefined;
  const modalities = Array.isArray(architectureModalities)
    ? architectureModalities
    : entry.input_modalities;
  return Array.isArray(modalities) && modalities.some((value) => value === modality);
};

// Ollama has no fixed endpoint: its server URL is the stored credential.
const providerEndpoints: Record<Exclude<ByokProvider, 'ollama'>, string> = {
  google: 'https://generativelanguage.googleapis.com/v1beta/models',
  openai: 'https://api.openai.com/v1/models',
  anthropic: 'https://api.anthropic.com/v1/models',
  mistral: 'https://api.mistral.ai/v1/models',
  deepseek: 'https://api.deepseek.com/models',
  openrouter: 'https://openrouter.ai/api/v1/models',
};

const getString = (value: unknown) => (typeof value === 'string' ? value : undefined);

const displayName = (modelId: string) =>
  modelId
    .replace(/^models\//, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (character) => character.toUpperCase());

const hasReasoningParameter = (entry: Record<string, unknown>) => {
  const supportedParameters = entry.supported_parameters;
  if (Array.isArray(supportedParameters)) {
    return supportedParameters.some((parameter) => /reason|think/i.test(String(parameter)));
  }
  if (supportedParameters && typeof supportedParameters === 'object') {
    return Object.keys(supportedParameters).some((parameter) => /reason|think/i.test(parameter));
  }
  // Gemini lists `thinking: true | false`: only a true value counts.
  return Object.entries(entry).some(
    ([key, value]) => /reason|think/i.test(key) && value !== false && value != null
  );
};

const toModelOption = (
  provider: modelProviderType,
  modelId: string,
  label?: string,
  imageCapabilities?: ImageModelCapabilities,
  supportsVision = false,
  supportsReasoning = false
): ModelOption => ({
  name: modelId,
  text: label || displayName(modelId),
  type: 'text',
  disabled: false,
  provider,
  isDiscovered: true,
  imageCapabilities,
  supportsVision,
  supportsReasoning,
  supportsFiles: provider === 'google' || provider === 'openai' || provider === 'anthropic',
});

const parseOpenRouterImageModels = (response: ProviderModelResponse): ModelOption[] => {
  const entries = response.data || response.models || [];

  return entries.flatMap((entry) => {
    const modelId = getString(entry.id) || getString(entry.name);
    if (!modelId) return [];

    const supportedParameters = entry.supported_parameters;
    if (!supportedParameters || typeof supportedParameters !== 'object') return [];

    const parameters = supportedParameters as Record<string, unknown>;
    const getEnumValues = (name: string) => {
      const descriptor = parameters[name];
      if (!descriptor || typeof descriptor !== 'object') return undefined;
      const values = (descriptor as { values?: unknown }).values;
      return Array.isArray(values) && values.every((value) => typeof value === 'string')
        ? values
        : undefined;
    };

    const sizes = getEnumValues('size');
    const resolutions = getEnumValues('resolution');
    const aspectRatios = getEnumValues('aspect_ratio');
    const imageCapabilities =
      sizes || resolutions || aspectRatios ? { sizes, resolutions, aspectRatios } : undefined;

    return [
      {
        ...toModelOption(
          'openrouter',
          modelId,
          getString(entry.name),
          imageCapabilities,
          hasImageInput(entry)
        ),
        type: 'image' as const,
        supportsImageReferences: hasImageInput(entry),
      },
    ];
  });
};

const parseOpenRouterVideoModels = (response: VideoModelResponse): ModelOption[] =>
  (response.data || []).flatMap((entry) => {
    const modelId = getString(entry.id);
    if (!modelId) return [];
    const getNumberArray = (value: unknown) =>
      Array.isArray(value) && value.every((item) => typeof item === 'number') ? value : undefined;
    const getStringArray = (value: unknown) =>
      Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : undefined;
    const pricing = entry.pricing_skus;
    const pricingSkus =
      pricing && typeof pricing === 'object' && !Array.isArray(pricing)
        ? Object.fromEntries(
            Object.entries(pricing).filter(
              (sku): sku is [string, string] => typeof sku[1] === 'string'
            )
          )
        : undefined;
    const videoCapabilities = {
      // Some models list -1 for "let the model decide", which is no length to offer or send.
      durations: getNumberArray(entry.supported_durations)?.filter((seconds) => seconds >= 1),
      resolutions: getStringArray(entry.supported_resolutions),
      aspectRatios: getStringArray(entry.supported_aspect_ratios),
      ...(typeof entry.generate_audio === 'boolean' ? { generateAudio: entry.generate_audio } : {}),
      ...(pricingSkus && Object.keys(pricingSkus).length ? { pricingSkus } : {}),
      ...(getStringArray(entry.supported_frame_images)
        ? { frameImages: getStringArray(entry.supported_frame_images) }
        : {}),
    } satisfies VideoModelCapabilities;
    return [
      {
        ...toModelOption('openrouter', modelId, getString(entry.name)),
        type: 'video' as const,
        supportsImageReferences: true,
        supportsVideoReferences: hasInputModality(entry, 'video'),
        videoCapabilities,
      },
    ];
  });

const isOpenAITextModel = (modelId: string) =>
  !/(embedding|moderation|tts|whisper|transcri|realtime|audio|dall-e|gpt-image|image|search)/i.test(
    modelId
  );

const isOpenAIImageModel = (modelId: string) => /(dall-e|gpt-image|chatgpt-image)/i.test(modelId);

const isImageModelId = (modelId: string) =>
  /(dall-e|gpt-image|chatgpt-image|imagen|image|nano-banana|flux|stable-diffusion|recraft|ideogram)/i.test(
    modelId
  );

/** What OpenRouter's model list says a model accepts and how long its replies can be. */
const openRouterLimits = (entry: Record<string, unknown>) => {
  const parameters = entry.supported_parameters;
  const topProvider = entry.top_provider as { max_completion_tokens?: unknown } | undefined;
  const maxOutputTokens = positiveNumber(topProvider?.max_completion_tokens);
  return {
    ...(Array.isArray(parameters) && { supportedParameters: parameters.map(String) }),
    ...(maxOutputTokens && { maxOutputTokens }),
  };
};

const parseModels = (provider: ByokProvider, response: ProviderModelResponse): ModelOption[] => {
  const entries = response.data || response.models || [];

  return entries.flatMap((entry) => {
    const rawId = getString(entry.id) || getString(entry.name);
    if (!rawId) return [];

    if (provider === 'google') {
      const modelId = rawId.replace(/^models\//, '');
      const actions = Array.isArray(entry.supportedGenerationMethods)
        ? entry.supportedGenerationMethods
        : Array.isArray(entry.supportedActions)
          ? entry.supportedActions
          : [];
      const isImage =
        actions.some((action) => /generateImages?|image/i.test(String(action))) ||
        isImageModelId(modelId);
      if (actions.length && !actions.includes('generateContent') && !isImage) return [];
      return [
        {
          ...toModelOption(
            provider,
            modelId,
            getString(entry.displayName),
            undefined,
            hasImageInput(entry) || /gemini/i.test(modelId),
            hasReasoningModelId(provider, modelId) || hasReasoningParameter(entry)
          ),
          type: isImage ? 'image' : 'text',
          ...(isImage && { supportsImageReferences: takesPictures(provider, modelId) }),
          ...(positiveNumber(entry.outputTokenLimit) && {
            maxOutputTokens: positiveNumber(entry.outputTokenLimit),
          }),
        },
      ];
    }

    const isImage =
      (provider === 'openai' && isOpenAIImageModel(rawId)) ||
      (provider !== 'openai' && (hasImageOutput(entry) || isImageModelId(rawId)));

    if (provider === 'openai' && !isOpenAITextModel(rawId) && !isImage) return [];
    const capabilities =
      entry.capabilities && typeof entry.capabilities === 'object'
        ? (entry.capabilities as Record<string, unknown>)
        : undefined;
    if (
      provider === 'mistral' &&
      capabilities &&
      'completion_chat' in capabilities &&
      capabilities.completion_chat !== true
    ) {
      return [];
    }

    // Model lists rarely state image input: every Claude model reads images, Mistral says so in
    // its capabilities, and OpenAI's vision models are known by name.
    const supportsVision =
      hasImageInput(entry) ||
      provider === 'anthropic' ||
      (provider === 'mistral' && capabilities?.vision === true) ||
      (provider === 'openai' && hasOpenAIVisionModelId(rawId));

    return [
      {
        ...toModelOption(
          provider,
          rawId,
          getString(entry.display_name) || getString(entry.name),
          undefined,
          supportsVision,
          hasReasoningModelId(provider, rawId) || hasReasoningParameter(entry)
        ),
        type: isImage ? 'image' : 'text',
        ...(isImage
          ? { supportsImageReferences: hasImageInput(entry) || takesPictures(provider, rawId) }
          : {}),
        ...(provider === 'openrouter' && openRouterLimits(entry)),
        // OpenRouter rejects a request with tools when no endpoint for the model supports them.
        ...(provider === 'openrouter' &&
        Array.isArray(entry.supported_parameters) &&
        !entry.supported_parameters.includes('tools')
          ? { supportsTools: false }
          : {}),
      },
    ];
  });
};

/**
 * Lists the chat models pulled into an Ollama server. /api/tags names them; /api/show adds
 * capabilities, so embedding-only models drop out and vision and thinking models are marked.
 */
const fetchOllamaModels = async (baseUrl: string, signal: AbortSignal) => {
  const response = await fetch(`${baseUrl}/api/tags`, { signal });
  if (!response.ok) throw new Error('Could not list Ollama models');
  const { models = [] } = (await response.json()) as ProviderModelResponse;
  const names = models.flatMap((entry) => {
    const name = getString(entry.model) || getString(entry.name);
    return name ? [name] : [];
  });

  const options = await Promise.all(
    names.map(async (name): Promise<ModelOption | null> => {
      const capabilities = await fetch(`${baseUrl}/api/show`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: name }),
        signal,
      })
        .then((show) => (show.ok ? show.json() : {}))
        .then((details: { capabilities?: unknown }) =>
          Array.isArray(details.capabilities) ? details.capabilities.map(String) : undefined
        )
        .catch(() => undefined);
      if (capabilities && !capabilities.includes('completion')) return null;

      return {
        ...toModelOption(
          'ollama',
          name,
          name,
          undefined,
          capabilities?.includes('vision') ?? false,
          capabilities?.includes('thinking') ?? false
        ),
        ...(capabilities && !capabilities.includes('tools') ? { supportsTools: false } : {}),
      };
    })
  );
  return options.filter((option): option is ModelOption => option !== null);
};

/** The headers that carry a provider's key, the way that provider expects it. */
const providerHeaders = (provider: Exclude<ByokProvider, 'ollama'>, apiKey: string) => {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (provider === 'google') {
    headers['x-goog-api-key'] = apiKey;
  } else if (provider === 'anthropic') {
    headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
  } else {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  // Only OpenRouter reads app attribution; other providers would reject the extra headers.
  if (provider === 'openrouter') Object.assign(headers, OPENROUTER_APP_HEADERS);
  return headers;
};

/**
 * True when the provider turns a key down. Anything else, such as no connection, is not proof
 * the key is wrong, so it counts as accepted. OpenRouter lists models without a key, so its own
 * key endpoint is asked instead.
 */
export const isProviderKeyRejected = async (provider: ByokProvider, apiKey: string) => {
  if (provider === 'ollama') return false;
  if (import.meta.env.DEV && isMockKey(provider, apiKey)) return false;
  const endpoint =
    provider === 'openrouter' ? 'https://openrouter.ai/api/v1/key' : providerEndpoints[provider];
  try {
    const response = await fetch(endpoint, {
      headers: providerHeaders(provider, apiKey),
      signal: AbortSignal.timeout(10_000),
    });
    // Google answers a bad key with 400; the others with 401 or 403.
    return [400, 401, 403].includes(response.status);
  } catch {
    return false;
  }
};

/** Whether an Ollama server has any chat model pulled, or undefined when it can't be asked. */
export const hasOllamaModels = (baseUrl: string) =>
  fetchOllamaModels(baseUrl, AbortSignal.timeout(5_000)).then(
    (models) => models.length > 0,
    () => undefined
  );

export const fetchProviderModels = async (
  provider: ByokProvider,
  apiKey: string,
  signal: AbortSignal
) => {
  if (provider === 'ollama') return fetchOllamaModels(apiKey, signal);
  if (import.meta.env.DEV && isMockKey(provider, apiKey)) {
    const { getMockModelId, mockScenarios } = await import('utils/src/mock-model');
    return Object.entries(mockScenarios).map(([scenario, label]) =>
      toModelOption(
        provider,
        getMockModelId(provider, scenario as keyof typeof mockScenarios),
        `Mock: ${label}`,
        undefined,
        false,
        scenario === 'thinking'
      )
    );
  }

  const headers = providerHeaders(provider, apiKey);
  const endpoint =
    provider === 'google'
      ? `${providerEndpoints.google}?pageSize=1000`
      : providerEndpoints[provider];

  const models: ModelOption[] = [];
  let pageToken: string | undefined;

  do {
    const pageEndpoint = pageToken
      ? `${endpoint}&pageToken=${encodeURIComponent(pageToken)}`
      : endpoint;
    const response = await fetch(pageEndpoint, { headers, signal });
    if (!response.ok) throw new Error(`Could not list ${provider} models`);
    const page = (await response.json()) as ProviderModelResponse;
    models.push(...parseModels(provider, page));
    pageToken = provider === 'google' ? page.nextPageToken : undefined;
  } while (pageToken);

  if (provider === 'openrouter') {
    const imageResponse = await fetch('https://openrouter.ai/api/v1/images/models', {
      headers,
      signal,
    });
    if (imageResponse.ok) {
      const imagePage = (await imageResponse.json()) as ProviderModelResponse;
      models.push(...parseOpenRouterImageModels(imagePage));
    }
    const videoResponse = await fetch('https://openrouter.ai/api/v1/videos/models', {
      headers,
      signal,
    });
    if (videoResponse.ok) {
      models.push(
        ...parseOpenRouterVideoModels((await videoResponse.json()) as VideoModelResponse)
      );
    }
  }

  return models;
};

// The hosted models, served without a key. Everything else is discovered from a provider's own
// model list once the user adds that provider's key.
const catalogOptions: ModelOption[] = supportedModels.map((model) => ({
  ...model,
  disabled: false,
}));

/** A provider that hasn't answered by then no longer holds up what waits for the list. */
const LISTING_WAIT_MS = 8000;

/**
 * Each provider's last list, so that a composer that opens again names its model at once. Every
 * change of key or account starts anew, and a request from before it writes to the old map.
 */
let lastLists = new Map<ByokProvider, ModelOption[]>();
subscribeVault(() => {
  lastLists = new Map();
});

const getLastModels = (accountId: string) =>
  getVaultSnapshot(accountId).providers.flatMap((provider) => lastLists.get(provider) ?? []);

export const useByokModelAvailability = () => {
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const [vaultVersion, setVaultVersion] = useState(0);
  const [discoveredModels, setDiscoveredModels] = useState(() => getLastModels(accountId));
  const [listAttempt, setListAttempt] = useState(0);
  const listKey = `${accountId}:${vaultVersion}:${listAttempt}`;
  /** The last listing that ended. Compared as it renders, so no render takes a new one for done. */
  const [settled, setSettled] = useState<{ listKey: string; isIncomplete: boolean }>();
  const isSettled = settled?.listKey === listKey;
  const isListing =
    !isSettled &&
    getVaultSnapshot(accountId).providers.some((provider) => getProviderKey(accountId, provider));
  const isListIncomplete = isSettled && settled.isIncomplete;

  useEffect(() => subscribeVault(() => setVaultVersion((version) => version + 1)), []);

  useEffect(() => {
    if (!isListIncomplete) return;
    const listAgain = () => setListAttempt((attempt) => attempt + 1);
    window.addEventListener('online', listAgain);
    return () => window.removeEventListener('online', listAgain);
  }, [isListIncomplete]);

  useEffect(() => {
    const controller = new AbortController();
    const lists = lastLists;
    const providers = getVaultSnapshot(accountId).providers;

    const keys = providers.flatMap((provider) => {
      const apiKey = getProviderKey(accountId, provider);
      return apiKey ? [{ provider, apiKey }] : [];
    });

    // Each as it arrives, in the providers' order: one that hangs must not hide the others.
    const found = keys.map(({ provider }) => lists.get(provider) ?? []);
    setDiscoveredModels(found.flat());
    const giveUp = () => setSettled({ listKey, isIncomplete: true });
    const timer = setTimeout(giveUp, LISTING_WAIT_MS);
    if (!keys.length) clearTimeout(timer);

    void Promise.all(
      keys.map(async ({ provider, apiKey }, index) => {
        try {
          found[index] = await fetchProviderModels(provider, apiKey, controller.signal);
        } catch {
          return false;
        }
        // Ollama's list still arrives when aborted, without what its models can do.
        if (controller.signal.aborted) return false;
        lists.set(provider, found[index]);
        setDiscoveredModels(found.flat());
        return true;
      })
    ).then((arrived) => {
      if (controller.signal.aborted) return;
      clearTimeout(timer);
      setSettled({ listKey, isIncomplete: arrived.includes(false) });
    });

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [accountId, listKey]);

  const models = useMemo(() => {
    const catalogNames = new Set(catalogOptions.map(({ name }) => name));
    const discoveredByName = new Map<string, ModelOption>();
    for (const model of discoveredModels) {
      const existing = discoveredByName.get(model.name);
      // One listed as a text model too is offered for the pictures or videos it makes.
      if (!existing || model.imageCapabilities || model.videoCapabilities) {
        discoveredByName.set(model.name, model);
      }
    }

    return [
      ...catalogOptions,
      ...Array.from(discoveredByName.values()).filter(({ name }) => !catalogNames.has(name)),
    ].map((model) => ({
      ...model,
      // A key removed since discovery locks its models until the list refreshes.
      disabled: Boolean(model.isDiscovered) && !getProviderKey(accountId, model.provider),
    }));
  }, [accountId, discoveredModels, vaultVersion]);

  const isModelAvailable = useCallback(
    (model: ModelOption) =>
      !model.disabled &&
      (!model.isDiscovered || Boolean(getProviderKey(accountId, model.provider))),
    [accountId, vaultVersion]
  );

  const isProviderAvailable = useCallback(
    (provider: modelProviderType) => Boolean(getProviderKey(accountId, provider)),
    [accountId, vaultVersion]
  );

  const findModel = useCallback(
    (modelName: string) => models.find(({ name }) => name === modelName),
    [models]
  );

  return {
    models,
    textModels: models.filter(({ type }) => type === 'text'),
    imageModels: models.filter(({ type }) => type === 'image'),
    videoModels: models.filter(({ type }) => type === 'video'),
    findModel,
    /** The models of the person's own keys are still on their way. */
    isListing,
    /** A provider's list failed, or is taking too long. */
    isListIncomplete,
    isModelAvailable,
    isProviderAvailable,
  };
};
