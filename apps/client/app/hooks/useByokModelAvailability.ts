import { useCallback, useEffect, useMemo, useState } from 'react';
import { useUser } from '@clerk/react-router';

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
import { getAnonymousWorkspaceAccount } from '@/utils/lforage';

export type ModelOption = Omit<SupportedModel, 'name' | 'disabled'> & {
  name: string;
  disabled: boolean;
  isDiscovered?: boolean;
  imageCapabilities?: ImageModelCapabilities;
  videoCapabilities?: VideoModelCapabilities;
};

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

const hasReasoningModelId = (provider: modelProviderType, modelId: string) => {
  if (provider === 'openai') return /^(?:gpt-5|o\d)/i.test(modelId) && !/chat/i.test(modelId);
  if (provider === 'google') return /gemini-(?:2\.5|3)/i.test(modelId);
  // Claude 3.7 and every model named after it (claude-sonnet-4-5, claude-opus-5-5, ...).
  if (provider === 'anthropic') {
    return /claude-(?:3-7|[4-9]|opus|sonnet|haiku|fable)/i.test(modelId);
  }
  if (provider === 'deepseek') return /reasoner|reasoning|deepseek-v4/i.test(modelId);
  return /reasoner|reasoning/i.test(modelId);
};

const hasReasoningParameter = (entry: Record<string, unknown>) => {
  const supportedParameters = entry.supported_parameters;
  if (Array.isArray(supportedParameters)) {
    return supportedParameters.some((parameter) => /reason|think/i.test(String(parameter)));
  }
  if (supportedParameters && typeof supportedParameters === 'object') {
    return Object.keys(supportedParameters).some((parameter) => /reason|think/i.test(parameter));
  }
  return Object.keys(entry).some((key) => /reason|think/i.test(key));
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
    const videoCapabilities = {
      durations: getNumberArray(entry.supported_durations),
      resolutions: getStringArray(entry.supported_resolutions),
      aspectRatios: getStringArray(entry.supported_aspect_ratios),
      ...(typeof entry.generate_audio === 'boolean' ? { generateAudio: entry.generate_audio } : {}),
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
      (provider === 'openai' && /(gpt-4o|gpt-4\.1|gpt-5|^o[134])/i.test(rawId));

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
        ...(isImage ? { supportsImageReferences: hasImageInput(entry) } : {}),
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

      return toModelOption(
        'ollama',
        name,
        name,
        undefined,
        capabilities?.includes('vision') ?? false,
        capabilities?.includes('thinking') ?? false
      );
    })
  );
  return options.filter((option): option is ModelOption => option !== null);
};

const fetchProviderModels = async (provider: ByokProvider, apiKey: string, signal: AbortSignal) => {
  if (provider === 'ollama') return fetchOllamaModels(apiKey, signal);

  const headers: Record<string, string> = { Accept: 'application/json' };
  let endpoint = providerEndpoints[provider];

  if (provider === 'google') {
    headers['x-goog-api-key'] = apiKey;
    endpoint += '?pageSize=1000';
  } else if (provider === 'anthropic') {
    headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
  } else {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  // Only OpenRouter reads app attribution; other providers would reject the extra headers.
  if (provider === 'openrouter') Object.assign(headers, OPENROUTER_APP_HEADERS);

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

const catalogOptions = supportedModels.map((model) => ({ ...model })) as ModelOption[];
const imageModelNames = new Set(
  catalogOptions.filter(({ type }) => type === 'image').map(({ name }) => name)
);

export const useByokModelAvailability = () => {
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const [vaultVersion, setVaultVersion] = useState(0);
  const [discoveredModels, setDiscoveredModels] = useState<ModelOption[]>([]);

  useEffect(() => subscribeVault(() => setVaultVersion((version) => version + 1)), []);

  useEffect(() => {
    const controller = new AbortController();
    const providers = getVaultSnapshot(accountId).providers as ByokProvider[];

    setDiscoveredModels([]);
    void Promise.all(
      providers.flatMap((provider) => {
        const apiKey = getProviderKey(accountId, provider);
        return apiKey
          ? fetchProviderModels(provider, apiKey, controller.signal).catch(() => [])
          : [];
      })
    ).then((results) => {
      if (!controller.signal.aborted) setDiscoveredModels(results.flat());
    });

    return () => controller.abort();
  }, [accountId, vaultVersion]);

  const models = useMemo(() => {
    const catalogNames = new Set(catalogOptions.map(({ name }) => name));
    const discoveredByName = new Map<string, ModelOption>();
    for (const model of discoveredModels) {
      const existing = discoveredByName.get(model.name);
      if (!existing || model.imageCapabilities) discoveredByName.set(model.name, model);
    }

    return [
      ...catalogOptions,
      ...Array.from(discoveredByName.values()).filter(({ name }) => !catalogNames.has(name)),
    ].map((model) => ({
      ...model,
      // Catalog entries marked disabled are locked hints for BYOK providers;
      // they unlock once the user stores a key for that provider.
      disabled:
        (model.disabled && !(model.type === 'text' && getProviderKey(accountId, model.provider))) ||
        ((model.type === 'image' || model.type === 'video') &&
          !getProviderKey(accountId, model.provider)),
    }));
  }, [accountId, discoveredModels, vaultVersion]);

  const isModelAvailable = useCallback(
    (model: ModelOption) =>
      !model.disabled &&
      (Boolean(getProviderKey(accountId, model.provider)) ||
        (!model.isDiscovered && !imageModelNames.has(model.name))),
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
    isModelAvailable,
    isProviderAvailable,
  };
};
